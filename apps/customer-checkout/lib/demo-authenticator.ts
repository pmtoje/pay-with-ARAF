/**
 * Demo sign-in with an email address and Google Authenticator (TOTP), kept entirely in this browser — the same idea as
 * the standalone demo customer portal. It is a demonstration aid only: it creates no ARAF customer, calls no API and
 * unlocks no real data (a demo session sees clearly labelled sample data). Shown only when
 * NEXT_PUBLIC_DEMO_AUTHENTICATOR_LOGIN is 'true'; the real sign-in (Continue with Dear & Daily) is unchanged.
 */

export const DEMO_AUTHENTICATOR_LOGIN = process.env.NEXT_PUBLIC_DEMO_AUTHENTICATOR_LOGIN === 'true';
export const DEMO_ISSUER = 'Pay with ARAF (demo)';

export interface DemoAccount { name: string; email: string; secret: string }
export interface DemoSession { name: string; email: string }

const ACCOUNTS = 'araf-checkout-demo-accounts-v1';
const SESSION = 'araf-checkout-demo-session-v1';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encode32(bytes: Uint8Array): string {
  let bits = 0, value = 0, out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += BASE32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function decode32(text: string): Uint8Array<ArrayBuffer> {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const char of text.replace(/=|\s/g, '').toUpperCase()) {
    const n = BASE32.indexOf(char);
    if (n < 0) throw new Error('Invalid authenticator key');
    value = (value << 5) | n;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}

/** RFC 6238 code (SHA-1, 6 digits, 30 s — Google Authenticator's defaults). */
async function totp(secret: string, time: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', decode32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  let counter = Math.floor(time / 30000);
  const msg = new Uint8Array(8);
  for (let i = 7; i >= 0; i--) { msg[i] = counter & 255; counter = Math.floor(counter / 256); }
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const offset = mac[mac.length - 1] & 15;
  const binary = ((mac[offset] & 127) << 24) | ((mac[offset + 1] & 255) << 16) | ((mac[offset + 2] & 255) << 8) | (mac[offset + 3] & 255);
  return String(binary % 1000000).padStart(6, '0');
}

/** Accepts the current code and one step either side, for small clock differences. */
export async function verifyCode(secret: string, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false;
  const now = Date.now();
  for (const drift of [-1, 0, 1]) if ((await totp(secret, now + drift * 30000)) === code) return true;
  return false;
}

export function newSecret(): string {
  return encode32(crypto.getRandomValues(new Uint8Array(20)));
}

export function otpauthUri(account: Pick<DemoAccount, 'email' | 'secret'>): string {
  const issuer = encodeURIComponent(DEMO_ISSUER);
  return `otpauth://totp/${issuer}:${encodeURIComponent(account.email)}?secret=${account.secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function readAccounts(): Record<string, DemoAccount> {
  try { return JSON.parse(localStorage.getItem(ACCOUNTS) || '{}') as Record<string, DemoAccount>; } catch { return {}; }
}

export function saveAccount(account: DemoAccount): void {
  const all = readAccounts();
  all[account.email] = account;
  localStorage.setItem(ACCOUNTS, JSON.stringify(all));
}

export function readDemoSession(): DemoSession | null {
  if (!DEMO_AUTHENTICATOR_LOGIN) return null;
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION) || 'null') as DemoSession | null;
    return s && typeof s.email === 'string' && typeof s.name === 'string' ? s : null;
  } catch { return null; }
}

export function startDemoSession(s: DemoSession): void {
  sessionStorage.setItem(SESSION, JSON.stringify({ name: s.name, email: s.email }));
}

export function endDemoSession(): void {
  try { sessionStorage.removeItem(SESSION); } catch { /* nothing to clear */ }
}
