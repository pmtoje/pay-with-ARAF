import { Inject, Injectable, Logger } from '@nestjs/common';
import type { FinancingApplication } from '@araf/database';
import { CONFIG, type AppConfig } from '../config';
import { PrismaService } from '../common/prisma.service';
import type { Actor } from '../common/core.services';
import { ArafService } from '../araf/araf.service';
import { OperationsService } from '../operations/operations.service';
import { ApprovalsService } from '../approvals/approvals.service';

/**
 * SANDBOX DEMO ONLY (SANDBOX_DEMO_FINANCING=true). Stands in for the Bank staff so a demo checkout can run from the
 * customer's test BVN all the way to "goods release authorised" without the Bank connection:
 *
 *   ARAF review (officer recommends, a different approver approves) → invoice check and booking → vendor payment
 *   (officer raises it, the approver approves it; the sandbox payment simulator "pays", no money moves) → possession.
 *
 * Every step goes through the same services, state machine, maker-checker rules and release gate as the staff
 * screens. The two actors are labelled as simulated in every audit entry, history row and approval. The customer's
 * own steps (BVN, offer, signing, mandate, card, sale contract) are never done here: only the customer does those.
 */
const NOTE = 'Sandbox demo: simulated Bank step, no real review or money.';
const OFFICER: Actor = { type: 'SYSTEM', id: 'demo-officer', label: 'Demo officer (simulated)', permissions: ['araf.simulator.operate'] };
const APPROVER: Actor = { type: 'SYSTEM', id: 'demo-approver', label: 'Demo approver (simulated)', permissions: ['araf.simulator.approve', 'payment.approve'] };

const WAITING_ON_BANK = ['ARAF_SUBMITTED', 'ARAF_UNDER_REVIEW', 'BOOKING_PENDING', 'FINANCING_BOOKED', 'VENDOR_PAYMENT_PENDING', 'VENDOR_PAYMENT_CONFIRMED'] as const;
const NEXT_ARAF_ACTION: Record<string, { action: string; actor: Actor } | undefined> = {
  RECEIVED: { action: 'START_EVALUATION', actor: OFFICER },
  BUSINESS_EVALUATION: { action: 'COMPLETE_EVALUATION', actor: OFFICER },
  CREDIT_REVIEW: { action: 'RECOMMEND_APPROVAL', actor: OFFICER },
  APPROVAL: { action: 'APPROVE', actor: APPROVER },
};

@Injectable()
export class DemoOfficerService {
  private readonly logger = new Logger('DemoOfficer');

  constructor(
    private readonly prisma: PrismaService,
    private readonly araf: ArafService,
    private readonly ops: OperationsService,
    private readonly approvals: ApprovalsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  get enabled() {
    return this.config.SANDBOX_DEMO_FINANCING && this.config.isSandbox && this.config.ARAF_MODE === 'simulator' && !this.config.LIVE_OPERATIONS_ENABLED;
  }

  /** One pass over sandbox applications waiting on the Bank. Returns how many steps were taken. */
  async tick(): Promise<number> {
    if (!this.enabled) return 0;
    const due = new Date(Date.now() - this.config.SANDBOX_DEMO_STEP_DELAY_MS);
    const apps = await this.prisma.financingApplication.findMany({
      where: { environment: 'SANDBOX', status: { in: [...WAITING_ON_BANK] }, updatedAt: { lte: due } },
      orderBy: { updatedAt: 'asc' },
      take: 10,
    });
    let steps = 0;
    for (const app of apps) {
      try {
        if (await this.step(app)) steps++;
      } catch (e) {
        // A refused step (wrong state after a race, a blocker) is left for the next pass or for real staff.
        this.logger.warn(`${app.reference} at ${app.status}: ${(e as Error).message}`);
      }
    }
    return steps;
  }

  /** Take at most one staff step for this application. */
  async step(app: FinancingApplication): Promise<boolean> {
    if (app.environment !== 'SANDBOX') return false;
    switch (app.status) {
      case 'ARAF_SUBMITTED':
      case 'ARAF_UNDER_REVIEW': {
        const c = await this.prisma.simArafCase.findFirst({ where: { applicationRef: app.reference }, orderBy: { createdAt: 'desc' } });
        const next = c && NEXT_ARAF_ACTION[c.stage];
        if (!c || !next) return false; // information requested, rejected or already decided: left to people
        await this.araf.simAct(c.id, { action: next.action, note: NOTE }, next.actor);
        return true;
      }
      case 'BOOKING_PENDING': {
        const invoice = await this.prisma.financingDocument.findFirst({ where: { applicationId: app.id, docType: 'VENDOR_INVOICE', status: 'ISSUED' } });
        if (invoice) await this.ops.verifyInvoice(app.id, OFFICER);
        await this.ops.requestBooking(app.id, OFFICER);
        return true;
      }
      case 'FINANCING_BOOKED': {
        // Customer equity is confirmed by the merchant, never by the demo officer.
        if (app.contributionAmountKobo > 0n && !app.contributionVerified) return false;
        await this.ops.initiatePayment(app.id, OFFICER);
        return true;
      }
      case 'VENDOR_PAYMENT_PENDING': {
        const ins = await this.prisma.vendorPaymentInstruction.findFirst({ where: { applicationId: app.id, status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'desc' } });
        if (!ins || ins.initiatedById !== OFFICER.id) return false; // raised by real staff: real staff approve it
        const approval = await this.prisma.approvalRequest.findFirst({ where: { type: 'VENDOR_PAYMENT', resourceId: ins.id, status: 'PENDING' } });
        if (!approval) return false;
        // Approving runs the sandbox payment simulator; the worker then reconciles it and evaluates the release gate.
        await this.approvals.decide(approval.id, 'APPROVE', NOTE, APPROVER);
        return true;
      }
      case 'VENDOR_PAYMENT_CONFIRMED': {
        const conditions = await this.prisma.contractualCondition.findMany({ where: { applicationId: app.id } });
        const status = (code: string) => conditions.find((x) => x.code === code)?.status;
        if (status('ASSET_ACQUIRED') !== 'SATISFIED' || status('POSSESSION_EVIDENCED') === 'SATISFIED') return false;
        await this.ops.recordPossession(app.id, { evidence: `${NOTE} Constructive possession recorded for the demo only.` }, OFFICER);
        return true;
      }
      default:
        return false;
    }
  }
}
