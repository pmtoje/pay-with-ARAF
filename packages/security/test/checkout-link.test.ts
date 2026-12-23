import { describe, it, expect } from 'vitest';
import { decideLinkConsumption, decideOpen, linkTokenHash, summaryVisibility, type LinkState } from '../src/checkout-link';

const TOKEN = 'tok_' + 'a'.repeat(43);
const NOW = new Date('2026-12-16T10:00:00Z');
const later = (ms: number) => new Date(NOW.getTime() + ms);

const linked = (over: Partial<LinkState> = {}): LinkState => ({
  id: 'cs_1',
  partnerId: 'partner_dd',
  environment: 'SANDBOX',
  customerReference: 'c'.repeat(64),
  linkTokenHash: linkTokenHash(TOKEN),
  linkTokenExpiresAt: later(10 * 60_000),
  linkConsumedAt: null,
  ...over,
});

const attempt = (over: Partial<Parameters<typeof decideLinkConsumption>[1]> = {}) => ({
  sessionId: 'cs_1',
  partnerId: 'partner_dd',
  environment: 'SANDBOX',
  token: TOKEN,
  accountAuthenticated: true,
  now: NOW,
  ...over,
});

describe('checkout link tokens', () => {
  it('stores only a hash, never the raw token', () => {
    expect(linkTokenHash(TOKEN)).toMatch(/^[a-f0-9]{64}$/);
    expect(linkTokenHash(TOKEN)).not.toContain('tok_');
  });

  it('accepts the correct token for the exact session, partner and environment', () => {
    expect(decideLinkConsumption(linked(), attempt())).toEqual({ ok: true });
  });

  it('requires an authenticated account before anything else', () => {
    expect(decideLinkConsumption(linked(), attempt({ accountAuthenticated: false, token: null }))).toEqual({ ok: false, reason: 'SIGN_IN_REQUIRED' });
  });

  it('rejects a substituted session (a token for session A used on session B)', () => {
    expect(decideLinkConsumption(linked(), attempt({ sessionId: 'cs_other' }))).toEqual({ ok: false, reason: 'WRONG_SESSION' });
    expect(decideLinkConsumption(linked({ id: 'cs_2' }), attempt({ sessionId: 'cs_1' }))).toEqual({ ok: false, reason: 'WRONG_SESSION' });
  });

  it('rejects a token used with another partner or the other environment', () => {
    expect(decideLinkConsumption(linked(), attempt({ partnerId: 'partner_other' }))).toEqual({ ok: false, reason: 'WRONG_SESSION' });
    expect(decideLinkConsumption(linked(), attempt({ environment: 'PRODUCTION' }))).toEqual({ ok: false, reason: 'WRONG_SESSION' });
  });

  it('rejects a wrong or missing token', () => {
    expect(decideLinkConsumption(linked(), attempt({ token: 'tok_' + 'b'.repeat(43) }))).toEqual({ ok: false, reason: 'LINK_TOKEN_INVALID' });
    expect(decideLinkConsumption(linked(), attempt({ token: null }))).toEqual({ ok: false, reason: 'LINK_TOKEN_INVALID' });
  });

  it('rejects an unlinked session (no customer reference or token hash)', () => {
    expect(decideLinkConsumption(linked({ customerReference: null }), attempt())).toEqual({ ok: false, reason: 'LINK_TOKEN_INVALID' });
    expect(decideLinkConsumption(linked({ linkTokenHash: null }), attempt())).toEqual({ ok: false, reason: 'LINK_TOKEN_INVALID' });
  });

  it('rejects a replayed token', () => {
    expect(decideLinkConsumption(linked({ linkConsumedAt: NOW }), attempt())).toEqual({ ok: false, reason: 'LINK_TOKEN_USED' });
  });

  it('rejects an expired token, including exactly at expiry', () => {
    expect(decideLinkConsumption(linked({ linkTokenExpiresAt: NOW }), attempt())).toEqual({ ok: false, reason: 'LINK_TOKEN_EXPIRED' });
    expect(decideLinkConsumption(linked({ linkTokenExpiresAt: later(-1) }), attempt())).toEqual({ ok: false, reason: 'LINK_TOKEN_EXPIRED' });
  });
});

describe('opening a checkout', () => {
  it('a linked session without the matching browser session requires sign-in', () => {
    expect(decideOpen({ linked: true, cookieMatchesSession: false })).toBe('sign_in_required');
  });

  it('the holder of the browser session may re-open it', () => {
    expect(decideOpen({ linked: false, cookieMatchesSession: true })).toBe('allow');
    expect(decideOpen({ linked: true, cookieMatchesSession: true })).toBe('allow');
  });

  it('a returning customer in a new browser may open an unlinked checkout (a new, unverified session)', () => {
    expect(decideOpen({ linked: false, cookieMatchesSession: false })).toBe('allow');
  });
});

describe('summary visibility', () => {
  it('shows linked sessions generically to unlinked visitors', () => {
    expect(summaryVisibility({ linked: true, cookieMatchesSession: false })).toBe('generic');
    expect(summaryVisibility({ linked: true, cookieMatchesSession: true })).toBe('full');
    expect(summaryVisibility({ linked: false, cookieMatchesSession: false })).toBe('full');
  });
});
