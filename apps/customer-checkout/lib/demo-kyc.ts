/**
 * Demo-only identity details for the customer dashboard (BVN, date of birth, optional utility bill).
 *
 * Kept in this browser only, per account. The full BVN is never stored: only its last 4 digits, so the
 * Profile page can show it masked. The BVN is never put in a URL or a log. The utility bill file is kept in
 * IndexedDB (too large for localStorage). Nothing here is sent to the Pay with ARAF API or treated as a
 * verified identity — the real KYC journey stays in the financing checkout.
 */

export interface DemoKyc {
  bvnLast4: string;
  dob: string; // YYYY-MM-DD
  bill: { name: string; type: string; size: number; uploadedAt: string } | null;
  savedAt: string;
}

const PREFIX = 'araf-checkout-demo-kyc-v1:';
const LATER_PREFIX = 'araf-checkout-demo-kyc-later-v1:';
const DB_NAME = 'araf-checkout-demo-kyc';
const STORE = 'bills';

export const BILL_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export const BILL_MAX_BYTES = 2 * 1024 * 1024;

export const maskBvn = (last4: string) => `•••••••${last4}`;

export function validateBvn(v: string): string | null {
  if (!v) return 'Enter your 11-digit BVN.';
  if (!/^\d{11}$/.test(v)) return 'BVN must be exactly 11 digits.';
  return null;
}

/** Latest date of birth allowed for someone who is 18 today, as YYYY-MM-DD. */
export function maxDob(today = new Date()): string {
  const d = new Date(today.getFullYear() - 18, today.getMonth(), today.getDate());
  return toIso(d);
}

export function validateDob(v: string, today = new Date()): string | null {
  if (!v) return 'Enter your date of birth.';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return 'Enter a valid date.';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime()) || toIso(d) !== v) return 'Enter a valid date.';
  if (v > maxDob(today)) return 'You must be at least 18 years old.';
  if (Number(m[1]) < today.getFullYear() - 120) return 'Enter a valid date of birth.';
  return null;
}

export function validateBill(f: File | null): string | null {
  if (!f) return null; // optional
  if (!(BILL_TYPES as readonly string[]).includes(f.type)) return 'Upload a PDF, JPG or PNG file.';
  if (f.size > BILL_MAX_BYTES) return 'The file must be 2 MB or smaller.';
  if (f.size === 0) return 'This file is empty.';
  return null;
}

function toIso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function readKyc(account: string): DemoKyc | null {
  try {
    const raw = localStorage.getItem(PREFIX + account);
    if (!raw) return null;
    const v = JSON.parse(raw) as DemoKyc;
    return /^\d{4}$/.test(v.bvnLast4) && typeof v.dob === 'string' ? v : null;
  } catch {
    return null;
  }
}

export async function saveKyc(account: string, input: { bvn: string; dob: string; bill: File | null; keepBill: boolean }): Promise<DemoKyc> {
  const prev = readKyc(account);
  let bill = input.keepBill ? prev?.bill ?? null : null;
  if (input.bill) {
    await putBill(account, input.bill);
    bill = { name: input.bill.name, type: input.bill.type, size: input.bill.size, uploadedAt: new Date().toISOString() };
  } else if (!input.keepBill && prev?.bill) {
    await deleteBill(account).catch(() => undefined);
  }
  const record: DemoKyc = { bvnLast4: input.bvn.slice(-4), dob: input.dob, bill, savedAt: new Date().toISOString() };
  localStorage.setItem(PREFIX + account, JSON.stringify(record));
  return record;
}

export function laterThisSession(account: string): boolean {
  try { return sessionStorage.getItem(LATER_PREFIX + account) === '1'; } catch { return false; }
}

export function markLater(account: string): void {
  try { sessionStorage.setItem(LATER_PREFIX + account, '1'); } catch { /* storage unavailable */ }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

const putBill = (account: string, file: File) => tx('readwrite', (s) => s.put(file, account));
const deleteBill = (account: string) => tx('readwrite', (s) => s.delete(account));
export const readBill = (account: string) => tx<Blob | undefined>('readonly', (s) => s.get(account) as IDBRequest<Blob | undefined>);
