import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { AppError } from '../common/errors';
import { PrismaService } from '../common/prisma.service';
import { Public } from '../auth/auth.guard';

type Claims = { iss: string; aud: string; merchant_id: string; customer_ref: string; order_reference: string; amount_kobo: number; currency: 'NGN'; transaction_id: string; iat: number; exp: number };

function verifySignature(token: string): Claims {
  const parts = token.split('.');
  if (parts.length < 2 || parts.length > 3) throw new AppError('VALIDATION_FAILED', undefined, 'Invalid handoff token format');
  const payloadB64 = parts.length === 3 ? parts[1] : parts[0];
  const sigB64 = parts.length === 3 ? parts[2] : parts[1];
  const signedData = parts.length === 3 ? (parts[0] + '.' + parts[1]) : parts[0];
  if (parts.length === 3) {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: string; typ?: string };
    if (header.alg !== 'EdDSA' || header.typ !== 'DD-ARAF-PURCHASE') throw new AppError('VALIDATION_FAILED', undefined, 'Invalid handoff token header');
  }
  const pub = process.env.DD_ARAF_HANDOFF_PUBLIC_KEY;
  if (!pub) throw new AppError('INTERNAL_ERROR', undefined, 'DD handoff public key is not configured');
  const key = createPublicKey({ key: Buffer.from(pub, 'base64'), format: 'der', type: 'spki' });
  const ok = verify(null, Buffer.from(signedData), key, Buffer.from(sigB64, 'base64url'));
  if (!ok) throw new AppError('VALIDATION_FAILED', undefined, 'Invalid handoff signature');
  const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Claims;
  const now = Math.floor(Date.now() / 1000);
  if (claims.exp < now) throw new AppError('VALIDATION_FAILED', undefined, 'Handoff token expired');
  if (claims.iat > now + 60) throw new AppError('VALIDATION_FAILED', undefined, 'Handoff token issued in the future');
  if (claims.currency !== 'NGN' || !Number.isInteger(claims.amount_kobo) || claims.amount_kobo <= 0) throw new AppError('VALIDATION_FAILED', undefined, 'Invalid handoff amount/currency');
  const aud = process.env.DD_ARAF_HANDOFF_AUDIENCE ?? 'pay-with-araf';
  const iss = process.env.DD_ARAF_HANDOFF_ISSUER ?? 'dear-daily';
  if (claims.aud !== aud || claims.iss !== iss) throw new AppError('VALIDATION_FAILED', undefined, 'Handoff issuer/audience mismatch');
  if (!claims.customer_ref) throw new AppError('VALIDATION_FAILED', undefined, 'Handoff customer reference missing');
  return claims;
}

function requireSecret(secret: string | undefined) {
  const expected = process.env.DD_ARAF_HANDOFF_SECRET;
  if (!expected || !secret || secret !== expected) throw new AppError('FORBIDDEN', undefined, 'Invalid handoff secret');
}

@Controller('internal/dd-handoff')
export class DdHandoffController {
  constructor(private readonly prisma: PrismaService) {}

  @Post('purchase/verify')
  @Public()
  @HttpCode(200)
  async verifyPurchase(@Body() body: any, @Headers('x-araf-handoff-secret') secret?: string) {
    const token = typeof body?.token === 'string' ? body.token : '';
    const consume = !!body?.consume;
    const orderReference = typeof body?.order_reference === 'string' ? body.order_reference : '';
    const merchantId = typeof body?.merchant_id === 'string' ? body.merchant_id : '';
    const amountKobo = typeof body?.amount_kobo === 'number' ? body.amount_kobo : undefined;

    // Secret required for server-to-server verification/consumption.
    requireSecret(secret);
    if (!token) throw new AppError('VALIDATION_FAILED', undefined, 'token is required');

    const claims = verifySignature(token);
    if (merchantId && claims.merchant_id !== merchantId) throw new AppError('VALIDATION_FAILED', undefined, 'Merchant mismatch');
    if (orderReference && claims.order_reference !== orderReference) throw new AppError('VALIDATION_FAILED', undefined, 'Order reference mismatch');
    if (amountKobo !== undefined && claims.amount_kobo !== amountKobo) throw new AppError('VALIDATION_FAILED', undefined, 'Amount mismatch');

    const tokenHash = createHash('sha256').update(token).digest('hex');
    const now = new Date();
    const expiresAt = new Date(claims.exp * 1000);

    // Atomic replay protection.
    const inserted = await this.prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "dd_purchase_handoff_tokens" ("id","transactionId","orderReference","merchantId","amountKobo","currency","tokenHash","expiresAt","consumedAt","createdAt")
      VALUES (${'ddht_' + tokenHash.slice(0, 24)}, ${claims.transaction_id}, ${claims.order_reference}, ${claims.merchant_id}, ${claims.amount_kobo}, ${claims.currency}, ${tokenHash}, ${expiresAt}, ${consume ? now : null}, ${now})
      ON CONFLICT ("tokenHash") DO NOTHING
      RETURNING "id"
    `;
    const existing = await this.prisma.$queryRaw<Array<{ id: string; consumedAt: Date | null; amountKobo: number; orderReference: string; merchantId: string }>>`
      SELECT "id","consumedAt","amountKobo","orderReference","merchantId" FROM "dd_purchase_handoff_tokens" WHERE "tokenHash" = ${tokenHash} LIMIT 1
    `;
    const row = existing[0];
    if (!row) throw new AppError('INTERNAL_ERROR', undefined, 'Failed to record handoff token');
    if (row.orderReference !== claims.order_reference || row.merchantId !== claims.merchant_id || row.amountKobo !== claims.amount_kobo) {
      throw new AppError('VALIDATION_FAILED', undefined, 'Stored handoff claims mismatch');
    }
    if (consume) {
      if (inserted.length === 0 && row.consumedAt) {
        throw new AppError('CONFLICT', undefined, 'Handoff token already consumed');
      }
      if (inserted.length === 0 && !row.consumedAt) {
        const updated = await this.prisma.$queryRaw<Array<{ id: string }>>`
          UPDATE "dd_purchase_handoff_tokens" SET "consumedAt" = ${now}
          WHERE "tokenHash" = ${tokenHash} AND "consumedAt" IS NULL
          RETURNING "id"
        `;
        if (updated.length === 0) throw new AppError('CONFLICT', undefined, 'Handoff token already consumed');
      }
    } else {
      if (row.consumedAt) throw new AppError('CONFLICT', undefined, 'Handoff token already consumed');
    }

    return { ok: true, ...claims, token_hash: tokenHash, consumed: consume, stored: true };
  }
}
