import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { DD_PROVIDER, maskEmail, maskPhone, randomBase62, randomToken, sha256Hex } from '@araf/security';
import type { Environment, FinancingApplication } from '@araf/database';
import { CONFIG, type AppConfig } from '../config';
import { AppError } from '../common/errors';
import { CryptoService } from '../common/crypto.service';
import { PrismaService, type Tx } from '../common/prisma.service';
import { AuditService, RateLimitService, ReferenceService, canonicalJson, type Actor } from '../common/core.services';
import { ProvidersService } from '../common/providers.service';
import { NotificationsService } from '../notifications/notifications.service';
import { customerStatus, n } from '../applications/presenters';

export const CUSTOMER_PORTAL_COOKIE = 'araf_customer_session';
export const PORTAL_IDLE_MS = 15 * 60_000;
export const PORTAL_ABSOLUTE_MS = 12 * 3600_000;
export { DOCUMENTS, type DocumentType } from './documents';
import { DOCUMENTS, portalTermsStatus, type DocumentType } from './documents';

const APPROVED_STATES = ['FINANCING_APPROVED', 'DOCUMENTATION_PENDING', 'MANDATE_PENDING', 'BOOKING_PENDING', 'FINANCING_BOOKED', 'VENDOR_PAYMENT_PENDING', 'VENDOR_PAYMENT_CONFIRMED', 'RELEASE_AUTHORIZED', 'GOODS_DISPATCHED', 'GOODS_DELIVERED', 'COMPLETED'] as const;
const BOOKED_STATES = ['FINANCING_BOOKED', 'VENDOR_PAYMENT_PENDING', 'VENDOR_PAYMENT_CONFIRMED', 'RELEASE_AUTHORIZED', 'GOODS_DISPATCHED', 'GOODS_DELIVERED', 'COMPLETED'] as const;

export interface PortalContext {
  sessionId: string;
  customerId: string;
  environment: Environment;
  authMethod: string;
}

type Db = Tx | PrismaService;

@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly rateLimit: RateLimitService,
    private readonly refs: ReferenceService,
    private readonly providers: ProvidersService,
    private readonly notificationsSvc: NotificationsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  // ------------------------------------------------------------------------------------------------
  // Documents & immutable acceptance evidence
  // ------------------------------------------------------------------------------------------------

  /** Return (creating on first use) the immutable stored version of a document. */
  async documentVersion(db: Db, type: DocumentType) {
    const d = DOCUMENTS[type];
    const hash = sha256Hex(d.text);
    const existing = await db.documentVersion.findUnique({ where: { docType_version: { docType: type, version: d.version } } });
    if (existing) {
      // Published text can never be silently replaced: a different body under the same version is refused.
      if (existing.contentHash !== hash) throw new AppError('INTERNAL_ERROR', { reason: 'DOCUMENT_VERSION_CONTENT_CHANGED', doc: type });
      return existing;
    }
    return db.documentVersion.upsert({
      where: { docType_version: { docType: type, version: d.version } },
      create: { docType: type, version: d.version, content: d.text, contentHash: hash },
      update: {},
    });
  }

  recordHashOf(r: {
    reference: string; customerId: string; applicationId: string | null; acceptanceType: string; documentType: string; documentVersion: string;
    documentHash: string; snapshot: string; authMethod: string; otpReference: string | null; sessionRef: string | null; policyVersion: string | null; acceptedAt: Date;
  }): string {
    return sha256Hex(
      canonicalJson({
        reference: r.reference, customerId: r.customerId, applicationId: r.applicationId, acceptanceType: r.acceptanceType, documentType: r.documentType,
        documentVersion: r.documentVersion, documentHash: r.documentHash, snapshotHash: sha256Hex(r.snapshot), authMethod: r.authMethod,
        otpReference: r.otpReference, sessionRef: r.sessionRef, policyVersion: r.policyVersion, acceptedAt: r.acceptedAt.toISOString(),
      }),
    );
  }

  async recordAcceptance(
    tx: Tx,
    input: {
      environment: Environment; customerId: string; applicationId?: string | null; checkoutSessionId?: string | null;
      acceptanceType: 'REGISTRATION' | 'APPLICATION_SIGNOFF'; documentType: DocumentType;
      /** Defaults to the document text; sign-off passes the exact application summary the customer reviewed. */
      snapshot?: string; authMethod: string; sessionRef?: string | null; policyVersion?: string | null; ip?: string; userAgent?: string;
    },
  ) {
    const doc = await this.documentVersion(tx, input.documentType);
    const reference = await this.refs.next('ACC', { yearly: true, pad: 6, tx });
    const acceptedAt = new Date();
    const snapshot = input.snapshot ?? doc.content;
    const otp = input.applicationId
      ? await tx.otpChallenge.findFirst({ where: { applicationId: input.applicationId, purpose: { in: ['IDENTITY', 'RESUME'] }, consumedAt: { not: null } }, orderBy: { consumedAt: 'desc' }, select: { id: true } })
      : null;
    const base = {
      reference, customerId: input.customerId, applicationId: input.applicationId ?? null, acceptanceType: input.acceptanceType, documentType: input.documentType,
      documentVersion: doc.version, documentHash: sha256Hex(snapshot), snapshot, authMethod: input.authMethod, otpReference: otp?.id ?? null,
      sessionRef: input.sessionRef ?? null, policyVersion: input.policyVersion ?? null, acceptedAt,
    };
    return tx.acceptanceRecord.create({
      data: {
        ...base,
        environment: input.environment,
        checkoutSessionId: input.checkoutSessionId ?? null,
        status: 'ACCEPTED',
        ipAddress: input.ip ?? null,
        userAgent: input.userAgent?.slice(0, 300) ?? null,
        recordHash: this.recordHashOf(base),
      },
    });
  }

  verifyAcceptanceRecord(r: Parameters<AccountService['recordHashOf']>[0] & { recordHash: string }): boolean {
    return this.recordHashOf(r) === r.recordHash;
  }

  // ------------------------------------------------------------------------------------------------
  // Account provisioning (idempotent)
  // ------------------------------------------------------------------------------------------------

  /** True when this BVN already has a registered ARAF account (used only after the BVN-phone OTP has proved ownership). */
  async isRegistered(environment: Environment, bvnHash: string): Promise<boolean> {
    const c = await this.prisma.customer.findUnique({ where: { environment_bvnHash: { environment, bvnHash } }, select: { registeredAt: true } });
    return !!c?.registeredAt;
  }

  /**
   * Make a verified customer a complete ARAF customer. Safe to call any number of times (refresh, retry, return from
   * an interrupted journey): the first caller to flip `registeredAt` from NULL wins and performs the one-time work;
   * everyone else only refreshes the merchant relationship. Never creates a second customer — uniqueness is enforced
   * by the (environment, bvnHash) unique index and by the conditional update below.
   */
  async provision(
    tx: Tx,
    app: Pick<FinancingApplication, 'id' | 'partnerId' | 'environment' | 'checkoutSessionId' | 'reference'>,
    customer: { id: string; firstName: string; email: string | null; registeredAt: Date | null },
    phone: string | null,
    ctx: { actor: Actor; authMethod: string; sessionRef?: string; portalToken?: string; ip?: string; userAgent?: string },
  ): Promise<{ created: boolean }> {
    if (phone) {
      await tx.customer.update({ where: { id: customer.id }, data: { phoneEncrypted: this.crypto.encrypt(phone, `customer-phone:${customer.id}`) } });
    }
    // Compare-and-set: exactly one concurrent request observes count === 1 and performs the one-time work.
    const won = await tx.customer.updateMany({ where: { id: customer.id, registeredAt: null }, data: { registeredAt: new Date() } });
    const created = won.count === 1;
    // Legacy rows backfilled by the migration already carry a code; only fill it when absent.
    await tx.customer.updateMany({ where: { id: customer.id, customerCode: null }, data: { customerCode: `ARAF-C-${randomBase62(10).toUpperCase()}` } });
    if (created) {
      await tx.customerAuthProfile.upsert({ where: { customerId: customer.id }, create: { customerId: customer.id }, update: {} });
      await tx.customerAcquisition.create({
        data: { customerId: customer.id, environment: app.environment, partnerId: app.partnerId, originCheckoutSessionId: app.checkoutSessionId, channel: 'MERCHANT_CHECKOUT', firstApplicationId: app.id },
      });
      await this.recordAcceptance(tx, {
        environment: app.environment, customerId: customer.id, applicationId: app.id, checkoutSessionId: app.checkoutSessionId, acceptanceType: 'REGISTRATION',
        documentType: 'REGISTRATION_TERMS', authMethod: ctx.authMethod, sessionRef: ctx.sessionRef, ip: ctx.ip, userAgent: ctx.userAgent,
      });
      await this.audit.record(ctx.actor, { action: 'customer.account_created', resourceType: 'CUSTOMER', resourceId: customer.id, partnerId: app.partnerId, after: { origin_partner: app.partnerId, application: app.reference } }, tx);
      const session = await tx.checkoutSession.findUniqueOrThrow({ where: { id: app.checkoutSessionId }, include: { order: true } });
      const email = session.order.customerEmail ?? customer.email;
      if (email) {
        await this.notificationsSvc.enqueue(tx, {
          environment: app.environment, audience: 'CUSTOMER', channel: 'EMAIL', templateCode: 'CUSTOMER_WELCOME', destination: email, applicationId: app.id, applicationReference: app.reference,
          vars: { first_name: customer.firstName, dashboard_url: `${this.config.CHECKOUT_BASE_URL.replace(/\/$/, '')}/account` },
        });
      }
    }
    // Every purchase links the customer to the merchant; the original acquisition source is never overwritten.
    await tx.customerMerchantRelationship.upsert({
      where: { customerId_partnerId_environment: { customerId: customer.id, partnerId: app.partnerId, environment: app.environment } },
      create: { customerId: customer.id, partnerId: app.partnerId, environment: app.environment, firstApplicationId: app.id },
      update: { lastSeenAt: new Date() },
    });
    if (ctx.portalToken) await this.linkPortalAccount(tx, customer.id, app.environment, ctx.portalToken, ctx.actor);
    return { created };
  }

  /** Link a separately authenticated portal account only inside a BVN/OTP-verified financing journey. */
  private async linkPortalAccount(tx: Tx, customerId: string, environment: Environment, portalToken: string, actor: Actor) {
    const session = await tx.customerPortalSession.findUnique({ where: { tokenHash: this.crypto.tokenHash(portalToken) } });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt.getTime() < Date.now() ||
      Date.now() - session.lastActivityAt.getTime() > PORTAL_IDLE_MS ||
      !session.loginAccountId
    ) return;
    const account = await tx.customerPortalAccount.findUnique({ where: { id: session.loginAccountId } });
    if (!account || account.environment !== environment || account.status !== 'ACTIVE' || !account.emailVerifiedAt) return;
    if (account.customerId && account.customerId !== customerId) {
      await this.audit.record(actor, {
        action: 'customer.portal_account_link_conflict',
        resourceType: 'CUSTOMER_PORTAL_ACCOUNT',
        resourceId: account.id,
        outcome: 'DENIED',
      }, tx);
      return;
    }
    await tx.customerPortalAccount.update({ where: { id: account.id }, data: { customerId } });
    await tx.customerPortalSession.update({ where: { id: session.id }, data: { customerId } });
  }

  // ------------------------------------------------------------------------------------------------
  // Portal sessions & passwordless account authentication
  // ------------------------------------------------------------------------------------------------

  async createPortalAccountSession(accountId: string, authMethod: string, res: Response): Promise<{ csrf_token: string }> {
    const token = randomToken('', 48);
    const csrf = randomToken('', 32);
    const account = await this.prisma.customerPortalAccount.findUniqueOrThrow({ where: { id: accountId } });
    if (account.status !== 'ACTIVE' || !account.emailVerifiedAt || account.environment !== this.config.PLATFORM_ENVIRONMENT) {
      throw new AppError('UNAUTHENTICATED', undefined, 'Customer authentication failed.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.customerPortalSession.updateMany({ where: { loginAccountId: accountId, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.customerPortalSession.create({
        data: {
          loginAccountId: accountId,
          customerId: account.customerId,
          tokenHash: this.crypto.tokenHash(token),
          csrfTokenHash: this.crypto.tokenHash(csrf),
          authMethod,
          expiresAt: new Date(Date.now() + PORTAL_ABSOLUTE_MS),
        },
      });
      if (account.customerId) {
        await tx.customerAuthProfile.upsert({
          where: { customerId: account.customerId },
          create: { customerId: account.customerId, lastLoginAt: new Date() },
          update: { lastLoginAt: new Date(), failedAttempts: 0 },
        });
      }
    });
    res.cookie(CUSTOMER_PORTAL_COOKIE, token, { httpOnly: true, secure: this.config.COOKIE_SECURE, sameSite: 'lax', path: '/', maxAge: PORTAL_ABSOLUTE_MS });
    return { csrf_token: csrf };
  }

  async revokePortalSession(sessionId: string, res: Response) {
    await this.prisma.customerPortalSession.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
    res.clearCookie(CUSTOMER_PORTAL_COOKIE, { path: '/' });
  }

  // ------------------------------------------------------------------------------------------------
  // Application sign-off summary
  // ------------------------------------------------------------------------------------------------

  /**
   * Everything the customer must review before submitting. `summary_hash` binds the customer's confirmation to this exact
   * content: if anything material changes (amount, tenor, schedule, account, vendor) the hash changes and the earlier
   * confirmation is rejected (SIGNOFF_STALE).
   */
  async signoffSummary(db: Db, applicationId: string, offerId?: string) {
    const app = await db.financingApplication.findUniqueOrThrow({ where: { id: applicationId } });
    const offer = await db.financingOffer.findFirst({
      where: { applicationId, ...(offerId ? { id: offerId } : { status: 'PRESENTED' }) },
      include: { instalments: { orderBy: { number: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    if (!offer) throw new AppError('NOT_FOUND');
    const [customer, partner, items, account, vendor] = await Promise.all([
      app.customerId ? db.customer.findUnique({ where: { id: app.customerId } }) : null,
      db.partner.findUniqueOrThrow({ where: { id: app.partnerId }, select: { tradingName: true } }),
      db.orderItem.findMany({ where: { orderId: app.orderId }, orderBy: { sku: 'asc' } }),
      app.selectedAccountId ? db.customerAccount.findUnique({ where: { id: app.selectedAccountId } }) : null,
      db.vendor.findUnique({ where: { id: app.vendorId }, select: { name: true } }),
    ]);
    const order = await db.merchantOrder.findUniqueOrThrow({ where: { id: app.orderId }, select: { merchantOrderReference: true } });
    const doc = DOCUMENTS.APPLICATION_DECLARATION;
    const summary = {
      application_reference: app.reference,
      customer: customer ? { name: `${customer.firstName} ${customer.lastName}`, bvn: `•••••••${customer.bvnLast4}` } : null,
      merchant: partner.tradingName,
      vendor: vendor?.name ?? null,
      merchant_order_reference: order.merchantOrderReference,
      items: items.map((i) => ({ sku: i.sku, name: i.name, quantity: i.quantity, line_amount: n(i.lineAmountKobo) })),
      purchase_amount: n(offer.purchaseAmountKobo),
      customer_contribution: n(offer.contributionKobo),
      financing_amount: n(offer.financingAmountKobo),
      tenor_months: offer.tenorMonths,
      annual_profit_rate_percent: offer.annualProfitRateBps / 100,
      profit: n(offer.profitKobo),
      total_deferred_sale_price: n(offer.deferredSalePriceKobo),
      monthly_repayment: n(offer.monthlyRepaymentKobo),
      fees: n(offer.feesKobo),
      schedule: offer.instalments.map((i) => ({ number: i.number, due_date: i.dueDate, amount: n(i.amountKobo) })),
      repayment_account: account ? { account_number: account.accountNumberMasked, account_name: account.accountName, product: account.productName } : null,
      offer: { id: offer.id, reference: offer.reference, terms_version: offer.termsVersion },
      declaration: { version: doc.version, text: doc.text },
      disclaimer: 'This is an indicative offer. Financing remains subject to the Bank’s final approval and the execution of the final financing agreement.',
    };
    return { summary, summaryHash: sha256Hex(canonicalJson(summary)), offer, app };
  }

  // ------------------------------------------------------------------------------------------------
  // Dashboard queries — every query is scoped by the authenticated customerId from the session, never from input
  // ------------------------------------------------------------------------------------------------

  async profile(customerId: string) {
    const c = await this.prisma.customer.findUniqueOrThrow({ where: { id: customerId }, include: { accounts: true } });
    const phone = c.phoneEncrypted ? maskPhone(this.crypto.decrypt(c.phoneEncrypted, `customer-phone:${c.id}`)) : c.phoneMasked;
    const applications = await this.prisma.financingApplication.findMany({ where: { customerId }, select: { id: true, incomeProfile: true }, orderBy: { createdAt: 'desc' } });
    const applicationIds = applications.map((a) => a.id);
    const verification = applicationIds.length
      ? await this.prisma.identityVerification.findFirst({ where: { applicationId: { in: applicationIds } }, orderBy: { createdAt: 'desc' } })
      : null;
    const checklist = [
      { key: 'personal_details', complete: !!(c.firstName && c.lastName && c.email) },
      { key: 'identity_verification', complete: verification?.status === 'VERIFIED' },
      { key: 'address_verification', complete: false },
      { key: 'proof_of_address', complete: false },
      { key: 'financial_information', complete: applications.some((a) => a.incomeProfile !== null) },
    ];
    return {
      customer_id: c.customerCode,
      first_name: c.firstName,
      last_name: c.lastName,
      bvn: `•••••••${c.bvnLast4}`,
      phone,
      email: c.email ? maskEmail(c.email) : null,
      status: c.accountStatus,
      registered_at: c.registeredAt,
      altbank_accounts: c.accounts.map((a) => ({ account_number: a.accountNumberMasked, account_name: a.accountName, product: a.productName, status: a.status })),
      verification: verification
        ? {
            status: verification.status,
            verified_at: verification.verifiedAt,
            provider_reference: verification.providerReference,
            last_updated_at: verification.createdAt,
          }
        : { status: 'NOT_STARTED', verified_at: null, provider_reference: null, last_updated_at: null },
      profile_checklist: checklist,
      profile_completion_percent: Math.round((checklist.filter((i) => i.complete).length / checklist.length) * 100),
    };
  }

  /** The current Terms and Privacy Notice, and whether this account still has to accept them. */
  async portalTerms(loginAccountId: string) {
    const account = await this.prisma.customerPortalAccount.findUniqueOrThrow({ where: { id: loginAccountId } });
    return portalTermsStatus(account);
  }

  /**
   * Record that the customer agreed to the exact versions they were shown. A version that is no longer current is
   * refused, so an acceptance is always tied to the words on screen; the texts are stored immutably.
   */
  async acceptPortalTerms(loginAccountId: string, input: { termsVersion: string; privacyVersion: string }, actor: Actor) {
    if (input.termsVersion !== DOCUMENTS.REGISTRATION_TERMS.version || input.privacyVersion !== DOCUMENTS.PRIVACY_NOTICE.version) {
      throw new AppError('TERMS_CHANGED');
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      const terms = await this.documentVersion(tx, 'REGISTRATION_TERMS');
      const privacy = await this.documentVersion(tx, 'PRIVACY_NOTICE');
      await tx.customerPortalAccount.update({
        where: { id: loginAccountId },
        data: { termsAcceptedAt: now, termsVersion: terms.version, privacyAcceptedAt: now, privacyVersion: privacy.version },
      });
      await this.audit.record({ ...actor, type: 'CUSTOMER', id: loginAccountId }, {
        action: 'customer.portal_terms_accepted',
        resourceType: 'CUSTOMER_PORTAL_ACCOUNT',
        resourceId: loginAccountId,
        after: { terms_version: terms.version, terms_hash: terms.contentHash, privacy_version: privacy.version, privacy_hash: privacy.contentHash },
      }, tx);
    });
    return { accepted: true as const, terms_version: DOCUMENTS.REGISTRATION_TERMS.version, privacy_version: DOCUMENTS.PRIVACY_NOTICE.version };
  }

  async portalProfile(loginAccountId: string | null, customerId: string | null) {
    if (!loginAccountId) throw new AppError('UNAUTHENTICATED');
    const account = await this.prisma.customerPortalAccount.findUniqueOrThrow({ where: { id: loginAccountId } });
    if (customerId) {
      const profile = await this.profile(customerId);
      return { ...profile, email: profile.email ?? maskEmail(account.email) };
    }
    const [firstName, ...lastParts] = account.fullName.trim().split(/\s+/);
    const phone = account.phoneEncrypted ? maskPhone(this.crypto.decrypt(account.phoneEncrypted, `customer-portal-phone:${account.id}`)) : null;
    return {
      customer_id: null,
      first_name: firstName ?? '',
      last_name: lastParts.join(' '),
      bvn: null,
      phone,
      email: maskEmail(account.email),
      status: account.status,
      registered_at: account.createdAt,
      altbank_accounts: [],
      verification: { status: 'NOT_STARTED', verified_at: null, provider_reference: null, last_updated_at: null },
      profile_checklist: [
        { key: 'personal_details', complete: !!account.fullName && !!account.email },
        { key: 'identity_verification', complete: false },
        { key: 'address_verification', complete: false },
        { key: 'proof_of_address', complete: false },
        { key: 'financial_information', complete: false },
      ],
      profile_completion_percent: Math.round(([!!account.emailVerifiedAt, !!phone].filter(Boolean).length / 2) * 100),
      financing_identity_pending: true,
    };
  }

  async applications(customerId: string) {
    const apps = await this.prisma.financingApplication.findMany({ where: { customerId }, orderBy: { createdAt: 'desc' }, take: 100 });
    if (!apps.length) return { applications: [] };
    const appIds = apps.map((a) => a.id);
    const [partners, items, history, assessments] = await Promise.all([
      this.prisma.partner.findMany({ where: { id: { in: [...new Set(apps.map((a) => a.partnerId))] } }, select: { id: true, tradingName: true } }),
      this.prisma.orderItem.findMany({ where: { orderId: { in: apps.map((a) => a.orderId) } }, select: { orderId: true, name: true } }),
      this.prisma.stateTransition.findMany({ where: { applicationId: { in: appIds }, machine: 'APPLICATION' }, orderBy: { createdAt: 'asc' } }),
      this.prisma.creditAssessment.findMany({ where: { applicationId: { in: appIds } }, orderBy: { createdAt: 'asc' } }),
    ]);
    return {
      applications: apps.map((a) => {
        // Only the customer-facing outcome is returned. No score, obligations or underwriting detail is exposed here.
        const assessment = assessments.filter((x) => x.applicationId === a.id).at(-1);
        return {
          reference: a.reference,
          checkout_session_id: a.checkoutSessionId,
          merchant: partners.find((p) => p.id === a.partnerId)?.tradingName ?? null,
          product: items.filter((i) => i.orderId === a.orderId).map((i) => i.name).join(', ') || null,
          requested_amount: n(a.financingAmountKobo ?? a.purchaseAmountKobo),
          purchase_amount: n(a.purchaseAmountKobo),
          applied_at: a.createdAt,
          status: customerStatus(a.status),
          // Customer-safe timeline: only the customer-facing status at each step, never internal reasons.
          timeline: history.filter((h) => h.applicationId === a.id).map((h) => ({ status: customerStatus(h.toState), at: h.createdAt })),
          resumable: ['CREATED', 'IDENTITY_PENDING', 'IDENTITY_VERIFIED'].includes(a.status) && a.expiresAt.getTime() > Date.now(),
          assessment: assessment
            ? {
                status: assessment.status,
                outcome: assessment.outcome,
                band: assessment.band,
                assessed_at: assessment.assessedAt,
                valid_until: assessment.validUntil,
              }
            : null,
        };
      }),
    };
  }

  async financing(customerId: string) {
    const bookings = await this.prisma.financingApplication.findMany({ where: { customerId, status: { notIn: ['CREATED', 'IDENTITY_PENDING', 'DECLINED', 'CANCELLED', 'EXPIRED'] } }, orderBy: { createdAt: 'desc' } });
    const out = [];
    for (const a of bookings) {
      const offer = await this.prisma.financingOffer.findFirst({ where: { applicationId: a.id, status: 'ACCEPTED' }, include: { instalments: { orderBy: { number: 'asc' } } } });
      if (!offer) continue;
      const booking = await this.prisma.bookingRecord.findUnique({ where: { applicationId: a.id } });
      const docs = await this.prisma.financingDocument.findMany({ where: { applicationId: a.id, status: { not: 'VOID' } }, select: { id: true, docType: true, signedAt: true } });
      out.push({
        application_reference: a.reference,
        financing_amount: n(offer.financingAmountKobo),
        agreed_profit: n(offer.profitKobo),
        total_deferred_sale_price: n(offer.deferredSalePriceKobo),
        tenor_months: offer.tenorMonths,
        monthly_repayment: n(offer.monthlyRepaymentKobo),
        schedule: offer.instalments.map((i) => ({ number: i.number, due_date: i.dueDate, amount: n(i.amountKobo) })),
        // Only booked facilities are "approved and booked". Repaid / outstanding balances come from core banking, which
        // is not connected in this build, so they are reported as unavailable rather than estimated.
        facility_status: booking?.status === 'BOOKED' ? 'BOOKED' : customerStatus(a.status),
        amount_repaid: null,
        outstanding_amount: null,
        balances_source: 'CORE_BANKING_NOT_CONNECTED',
        documents: docs.map((d) => ({ id: d.id, type: d.docType, signed_at: d.signedAt })),
      });
    }
    return { financing: out };
  }

  async purchases(customerId: string) {
    const apps = await this.prisma.financingApplication.findMany({ where: { customerId, status: { notIn: ['CREATED', 'IDENTITY_PENDING'] } }, orderBy: { createdAt: 'desc' }, take: 100 });
    const rows = [];
    for (const a of apps) {
      const [partner, order, items, payment, release, fulfil] = await Promise.all([
        this.prisma.partner.findUnique({ where: { id: a.partnerId }, select: { tradingName: true } }),
        this.prisma.merchantOrder.findUnique({ where: { id: a.orderId }, select: { merchantOrderReference: true } }),
        this.prisma.orderItem.findMany({ where: { orderId: a.orderId }, select: { name: true, quantity: true } }),
        this.prisma.vendorPaymentInstruction.findFirst({ where: { applicationId: a.id }, orderBy: { createdAt: 'desc' }, select: { status: true } }),
        this.prisma.releaseAuthorization.findUnique({ where: { applicationId: a.id }, select: { status: true } }),
        this.prisma.fulfilmentRecord.findMany({ where: { applicationId: a.id }, orderBy: { createdAt: 'desc' }, select: { status: true } }),
      ]);
      rows.push({
        merchant: partner?.tradingName ?? null,
        order_reference: order?.merchantOrderReference ?? null,
        application_reference: a.reference,
        product: items.map((i) => `${i.quantity} × ${i.name}`).join(', '),
        purchase_amount: n(a.purchaseAmountKobo),
        vendor_payment_status: payment?.status ?? null,
        goods_release_status: release?.status ?? null,
        dispatch_status: fulfil.find((f) => f.status === 'DISPATCHED')?.status ?? null,
        delivery_status: fulfil.find((f) => f.status === 'DELIVERED')?.status ?? null,
      });
    }
    return { purchases: rows };
  }

  async documents(customerId: string) {
    const apps = await this.prisma.financingApplication.findMany({ where: { customerId }, select: { id: true, reference: true } });
    const ids = apps.map((a) => a.id);
    const [acceptances, docs, offers] = await Promise.all([
      this.prisma.acceptanceRecord.findMany({ where: { customerId }, orderBy: { acceptedAt: 'desc' }, select: { reference: true, acceptanceType: true, documentVersion: true, acceptedAt: true, applicationId: true } }),
      this.prisma.financingDocument.findMany({ where: { applicationId: { in: ids }, status: { not: 'VOID' } }, select: { id: true, docType: true, applicationId: true, signedAt: true } }),
      this.prisma.financingOffer.findMany({ where: { applicationId: { in: ids }, status: 'ACCEPTED' }, select: { id: true, reference: true, applicationId: true } }),
    ]);
    const refOf = (id: string | null) => apps.find((a) => a.id === id)?.reference ?? null;
    return {
      acknowledgements: acceptances.map((a) => ({ acceptance_reference: a.reference, type: a.acceptanceType, version: a.documentVersion, accepted_at: a.acceptedAt, application_reference: refOf(a.applicationId) })),
      accepted_offers: offers.map((o) => ({ offer_id: o.id, reference: o.reference, application_reference: refOf(o.applicationId) })),
      financing_documents: docs.map((d) => ({ id: d.id, type: d.docType, signed_at: d.signedAt, application_reference: refOf(d.applicationId) })),
    };
  }

  /** Delivery history stores a masked destination, so derive the exact stored refs from the authenticated account. */
  private async notificationRecipientRefs(loginAccountId: string, customerId: string): Promise<string[]> {
    const account = await this.prisma.customerPortalAccount.findUnique({ where: { id: loginAccountId }, select: { email: true, phoneEncrypted: true } });
    const customer = customerId
      ? await this.prisma.customer.findUnique({ where: { id: customerId }, select: { email: true, phoneMasked: true, phoneEncrypted: true } })
      : null;
    const refs = new Set<string>([`CUSTOMER:${customerId}`, `LOGIN:${loginAccountId}`]);
    for (const email of [account?.email, customer?.email].filter((v): v is string => !!v)) refs.add(maskEmail(email));
    for (const phone of [customer?.phoneMasked].filter((v): v is string => !!v)) refs.add(phone);
    if (account?.phoneEncrypted) refs.add(maskPhone(this.crypto.decrypt(account.phoneEncrypted, `customer-portal-phone:${loginAccountId}`)));
    if (customer?.phoneEncrypted) refs.add(maskPhone(this.crypto.decrypt(customer.phoneEncrypted, `customer-phone:${customerId}`)));
    return [...refs];
  }

  /** Notifications addressed to this signed-in customer only. Never accepts a recipient from the browser. */
  async notifications(loginAccountId: string, customerId: string) {
    const refs = await this.notificationRecipientRefs(loginAccountId, customerId);
    const rows = await this.prisma.notification.findMany({
      where: { audience: 'CUSTOMER', recipientRef: { in: refs } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, subject: true, body: true, templateCode: true, channel: true, status: true, readAt: true, createdAt: true, applicationId: true },
    });
    const appRefs = rows.length
      ? await this.prisma.financingApplication.findMany({
          where: { id: { in: rows.map((r) => r.applicationId).filter((id): id is string => !!id) }, customerId },
          select: { id: true, reference: true },
        })
      : [];
    const refOf = (id: string | null) => appRefs.find((a) => a.id === id)?.reference ?? null;
    return {
      notifications: rows.map((r) => ({
        id: r.id,
        subject: r.subject,
        body: r.body,
        template_code: r.templateCode,
        channel: r.channel,
        status: r.status,
        read_at: r.readAt,
        created_at: r.createdAt,
        application_reference: refOf(r.applicationId),
      })),
    };
  }

  async markNotificationsRead(loginAccountId: string, customerId: string, ids?: string[]) {
    const refs = await this.notificationRecipientRefs(loginAccountId, customerId);
    const r = await this.prisma.notification.updateMany({
      where: { audience: 'CUSTOMER', recipientRef: { in: refs }, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
      data: { readAt: new Date() },
    });
    return { marked: r.count };
  }

  /** Ownership-checked application lookup for any customer-scoped route (prevents IDOR by reference). */
  async ownedApplication(customerId: string, reference: string) {
    const app = await this.prisma.financingApplication.findFirst({ where: { reference, customerId } });
    if (!app) throw new AppError('NOT_FOUND'); // same response for "does not exist" and "belongs to someone else"
    return app;
  }

  db(): PrismaService {
    return this.prisma;
  }

  async customerIdOfApplication(applicationId: string): Promise<string | null> {
    return (await this.prisma.financingApplication.findUnique({ where: { id: applicationId }, select: { customerId: true } }))?.customerId ?? null;
  }

  async acceptedOfferId(applicationId: string): Promise<string | null> {
    return (await this.prisma.financingOffer.findFirst({ where: { applicationId, status: 'ACCEPTED' }, select: { id: true } }))?.id ?? null;
  }

  async acceptanceRecords(customerId: string, reference: string) {
    const app = await this.ownedApplication(customerId, reference);
    const rows = await this.prisma.acceptanceRecord.findMany({ where: { applicationId: app.id, customerId }, orderBy: { acceptedAt: 'asc' } });
    return {
      acceptance_records: rows.map((r) => ({
        reference: r.reference, type: r.acceptanceType, document_type: r.documentType, document_version: r.documentVersion, document_hash: r.documentHash,
        accepted_at: r.acceptedAt, auth_method: r.authMethod, status: r.status, integrity_verified: this.verifyAcceptanceRecord(r), snapshot: r.snapshot,
      })),
    };
  }

  // ------------------------------------------------------------------------------------------------
  // Reporting (database-backed; each metric counts distinct customers or applications once)
  // ------------------------------------------------------------------------------------------------

  /** Bank-wide acquisition metrics. Aggregates only — no customer-level fields. */
  async adminMetrics(filter: { from?: Date; to?: Date; partnerId?: string }) {
    const env = this.config.PLATFORM_ENVIRONMENT;
    const range = { ...(filter.from ? { gte: filter.from } : {}), ...(filter.to ? { lte: filter.to } : {}) };
    const hasRange = !!(filter.from || filter.to);
    const acqWhere = { environment: env, ...(filter.partnerId ? { partnerId: filter.partnerId } : {}), ...(hasRange ? { registeredAt: range } : {}) };
    const appWhere = { environment: env, ...(filter.partnerId ? { partnerId: filter.partnerId } : {}), ...(hasRange ? { createdAt: range } : {}) };
    const [totalCustomers, registrations, byPartner, incomplete, submitted, approved, booked, repeat, returning, accountsOpened, registeredWhoApplied] = await Promise.all([
      this.prisma.customer.count({ where: { environment: env, registeredAt: { not: null } } }),
      this.prisma.customerAcquisition.count({ where: acqWhere }),
      this.prisma.customerAcquisition.groupBy({ by: ['partnerId'], where: acqWhere, _count: { _all: true } }),
      this.prisma.financingApplication.count({ where: { ...appWhere, customerId: null, status: { in: ['CREATED', 'IDENTITY_PENDING'] } } }),
      this.prisma.financingApplication.count({ where: { ...appWhere, submittedAt: { not: null } } }),
      this.prisma.financingApplication.count({ where: { ...appWhere, status: { in: [...APPROVED_STATES] } } }),
      this.prisma.financingApplication.count({ where: { ...appWhere, status: { in: [...BOOKED_STATES] } } }),
      this.prisma.$queryRawUnsafe<Array<{ c: bigint }>>(
        `SELECT COUNT(*)::bigint AS c FROM (SELECT "customerId" FROM financing_applications WHERE environment = $1::"Environment" AND "customerId" IS NOT NULL AND "submittedAt" IS NOT NULL GROUP BY "customerId" HAVING COUNT(*) > 1) t`,
        env,
      ),
      // A "returning cross-merchant" customer is counted once per merchant they use that is not where they registered.
      this.prisma.$queryRawUnsafe<Array<{ c: bigint }>>(
        `SELECT COUNT(*)::bigint AS c FROM customer_merchant_relationships r JOIN customer_acquisitions a ON a."customerId" = r."customerId"
         WHERE r.environment = $1::"Environment" AND r."partnerId" <> a."partnerId" AND ($2::text IS NULL OR r."partnerId" = $2)`,
        env, filter.partnerId ?? null,
      ),
      this.prisma.customerAccount.count({ where: { source: 'NEWLY_OPENED', customer: { is: { environment: env, acquisition: { isNot: null } } } } }),
      this.prisma.$queryRawUnsafe<Array<{ c: bigint }>>(
        `SELECT COUNT(DISTINCT a."customerId")::bigint AS c FROM customer_acquisitions a
         WHERE a.environment = $1::"Environment" AND ($2::text IS NULL OR a."partnerId" = $2)
           AND EXISTS (SELECT 1 FROM financing_applications f WHERE f."customerId" = a."customerId" AND f."submittedAt" IS NOT NULL)`,
        env, filter.partnerId ?? null,
      ),
    ]);
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
    return {
      definitions: {
        total_registered_customers: 'Distinct customers with a registeredAt timestamp.',
        new_registrations: 'Customer acquisitions created in the period (one row per customer, ever).',
        verified_registrations: 'Same as new registrations: an account is only created after BVN identity and OTP verification.',
        incomplete_registrations: 'Applications in the period that have not yet produced a verified customer.',
        returning_cross_merchant_customers: 'Merchant relationships where the merchant differs from the customer’s acquisition merchant (one per customer per merchant).',
        repeat_financing_customers: 'Distinct customers with more than one submitted application.',
        registration_to_application_conversion_percent: 'Registered customers (acquired in scope) who have submitted at least one application ÷ registrations.',
        application_to_approval_conversion_percent: 'Applications at or past approval ÷ submitted applications.',
        application_to_booking_conversion_percent: 'Applications at or past booking ÷ submitted applications.',
      },
      total_registered_customers: totalCustomers,
      new_registrations: registrations,
      verified_registrations: registrations,
      incomplete_registrations: incomplete,
      registrations_by_partner: byPartner.map((r) => ({ partner_id: r.partnerId, registrations: r._count._all })),
      returning_cross_merchant_customers: Number(returning[0]?.c ?? 0),
      repeat_financing_customers: Number(repeat[0]?.c ?? 0),
      newly_opened_altbank_accounts: accountsOpened,
      registration_to_application_conversion_percent: pct(Number(registeredWhoApplied[0]?.c ?? 0), registrations),
      application_to_approval_conversion_percent: pct(approved, submitted),
      application_to_booking_conversion_percent: pct(booked, submitted),
    };
  }

  /** Merchant-scoped aggregates. Filters on partnerId from the credential/session only; never returns customer rows. */
  async partnerMetrics(partnerId: string, environment: Environment) {
    const where = { partnerId, environment };
    const [initiated, registrations, returning, submitted, approved, paid, completed] = await Promise.all([
      this.prisma.checkoutSession.count({ where: { ...where, status: { not: 'CREATED' } } }),
      this.prisma.customerAcquisition.count({ where }),
      this.prisma.$queryRawUnsafe<Array<{ c: bigint }>>(
        `SELECT COUNT(*)::bigint AS c FROM customer_merchant_relationships r JOIN customer_acquisitions a ON a."customerId" = r."customerId"
         WHERE r."partnerId" = $1 AND r.environment = $2::"Environment" AND a."partnerId" <> $1`,
        partnerId, environment,
      ),
      this.prisma.financingApplication.count({ where: { ...where, submittedAt: { not: null } } }),
      this.prisma.financingApplication.count({ where: { ...where, status: { in: [...APPROVED_STATES] } } }),
      this.prisma.vendorPaymentInstruction.count({ where: { ...where, status: 'CONFIRMED' } }),
      this.prisma.financingApplication.count({ where: { ...where, status: 'COMPLETED' } }),
    ]);
    return {
      customers_initiating_checkout: initiated,
      new_araf_registrations: registrations,
      returning_araf_customers: Number(returning[0]?.c ?? 0),
      completed_financing_applications: submitted,
      approved_financing_applications: approved,
      confirmed_vendor_payments: paid,
      completed_purchases: completed,
      checkout_conversion_rate_percent: initiated ? Math.round((submitted / initiated) * 1000) / 10 : null,
    };
  }

  /**
   * Dear & Daily federated handoff (server-validated). No passwords/tokens from browser; D&D exchange response is trusted.
   * Mapping key is immutable D&D subject (provider+subject). Never auto-merge by email alone.
   */
  async exchangeDearDailyIdentity(input: { code: string; state: string; nonce: string; redirectUri: string; clientId: string }, res: Response, req: { actor: Actor; ip?: string; userAgent?: string }) {
    const exchangeUrl = process.env.ARAF_DD_HANDOFF_EXCHANGE_URL;
    const secret = process.env.ARAF_DD_HANDOFF_SECRET;
    const expectedClientId = process.env.ARAF_DD_HANDOFF_CLIENT_ID;
    const expectedRedirect = process.env.ARAF_DD_HANDOFF_CALLBACK_URL;
    if (!exchangeUrl || !secret || !expectedClientId || !expectedRedirect) throw new AppError('INTEGRATION_NOT_CONFIGURED', undefined, 'Dear & Daily sign-in is not configured.');
    if (input.clientId !== expectedClientId || input.redirectUri !== expectedRedirect) throw new AppError('UNAUTHENTICATED', undefined, 'Customer authentication failed.');

    let identity: { issuer?: string; subject?: string; email?: string | null; email_verified?: boolean; full_name?: string | null; phone?: string | null; return_to?: string | null };
    try {
      const r = await fetch(exchangeUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
        body: JSON.stringify({ code: input.code, state: input.state, nonce: input.nonce, redirect_uri: input.redirectUri, client_id: input.clientId }),
        signal: AbortSignal.timeout(10000),
      });
      identity = (await r.json().catch(() => ({}))) as typeof identity;
      if (!r.ok) throw new AppError('UNAUTHENTICATED', undefined, 'Customer authentication failed.');
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError('UNAUTHENTICATED', undefined, 'Customer authentication failed.');
    }

    // The provider name is fixed: identities are matched on ('dear-daily', subject), never on what the response claims.
    const provider = DD_PROVIDER;
    const subject = typeof identity.subject === 'string' ? identity.subject : '';
    const email = typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : '';
    const emailVerified = identity.email_verified === true;
    if (!subject || !email || !emailVerified) throw new AppError('UNAUTHENTICATED', undefined, 'Customer authentication failed.');

    const now = new Date();
    const result = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRawUnsafe<Array<{ id: string; portalAccountId: string | null; customerId: string | null }>>(
        'SELECT "id","portalAccountId","customerId" FROM "customer_external_identities" WHERE "provider"=$1 AND "subject"=$2 LIMIT 1',
        provider, subject,
      );
      const mapping = rows[0];
      if (mapping?.portalAccountId) {
        const account = await tx.customerPortalAccount.findUnique({ where: { id: mapping.portalAccountId } });
        if (!account || account.status !== 'ACTIVE') throw new AppError('UNAUTHENTICATED', undefined, 'Customer authentication failed.');
        return { accountId: account.id, email: account.email };
      }

      const environment = this.config.PLATFORM_ENVIRONMENT;
      const existing = await tx.customerPortalAccount.findUnique({ where: { environment_emailNormalized: { environment, emailNormalized: email } } });
      if (existing) {
        // Existing ARAF account with same email but no trusted DD mapping: require explicit verified linking.
        throw new AppError('CONFLICT', undefined, 'An existing ARAF account uses this email but is not linked to your Dear & Daily account yet. Sign in with your existing ARAF method, then contact support to link accounts.');
      }

      const fullName = (typeof identity.full_name === 'string' && identity.full_name.trim()) || email.split('@')[0] || 'Dear & Daily Customer';
      const id = randomUUID();
      const syntheticSupabaseUserId = `dd:${provider}:${subject}`;
      const account = await tx.customerPortalAccount.create({
        data: {
          id,
          environment,
          email,
          emailNormalized: email,
          emailVerifiedAt: now,
          supabaseUserId: syntheticSupabaseUserId,
          fullName,
          status: 'ACTIVE',
          // Terms and Privacy Notice are NOT accepted here: the customer has not seen them yet. Pay with ARAF shows
          // them on the first visit and records the acceptance only when the customer agrees (acceptPortalTerms).
          termsAcceptedAt: null,
          termsVersion: null,
          privacyAcceptedAt: null,
          privacyVersion: null,
        },
      });
      const mapId = randomUUID();
      await tx.$executeRawUnsafe(
        'INSERT INTO "customer_external_identities" ("id","provider","subject","portalAccountId","email","createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$6) ON CONFLICT ("provider","subject") DO NOTHING',
        mapId, provider, subject, account.id, email, now,
      );
      const mapped = await tx.$queryRawUnsafe<Array<{ portalAccountId: string | null }>>(
        'SELECT "portalAccountId" FROM "customer_external_identities" WHERE "provider"=$1 AND "subject"=$2 LIMIT 1',
        provider, subject,
      );
      const portalAccountId = mapped[0]?.portalAccountId ?? account.id;
      if (portalAccountId !== account.id) {
        // Race: another transaction mapped this identity first; use the mapped account.
        return { accountId: portalAccountId, email: (await tx.customerPortalAccount.findUnique({ where: { id: portalAccountId } }))?.email ?? email };
      }
      return { accountId: account.id, email: account.email };
    });

    const session = await this.createPortalAccountSession(result.accountId, 'DD_SSO', res);

    await this.audit.record({ ...req.actor, type: 'CUSTOMER', id: result.accountId, label: maskEmail(result.email) }, {
      action: 'customer.sso.dear_daily',
      resourceType: 'CUSTOMER_PORTAL_ACCOUNT',
      resourceId: result.accountId,
      after: { provider, subject_hash: sha256Hex(subject) },
    });

    const returnTo = typeof identity.return_to === 'string' && identity.return_to.startsWith('/') && !identity.return_to.startsWith('//')
      ? identity.return_to
      : '/account';
    return { ok: true, csrf_token: session.csrf_token, return_to: returnTo };
  }
}
