'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { Alert, Button, Field, Input, OtpInput, TotpQr, cn } from '@araf/ui';
import {
  DEMO_ISSUER,
  type DemoAccount,
  type DemoSession,
  newSecret,
  normaliseEmail,
  otpauthUri,
  readAccounts,
  saveAccount,
  startDemoSession,
  verifyCode,
} from '@/lib/demo-authenticator';

type Mode = 'signin' | 'register';
type Notice = { tone: 'danger' | 'success' | 'info'; body: ReactNode } | null;

/**
 * Email + Google Authenticator sign-in for the demo, shown under "Continue with Dear & Daily".
 * Browser-only: accounts live in this browser, and a demo session sees sample data only.
 */
export function DemoAuthenticator({ onSignedIn }: { onSignedIn: (s: DemoSession) => void }) {
  const [mode, setMode] = useState<Mode>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<DemoAccount | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const switchMode = (m: Mode) => { setMode(m); setNotice(null); setCode(''); setPending(null); };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setNotice(null);
    setBusy(true);
    try {
      const key = normaliseEmail(email);
      const all = readAccounts();
      if (mode === 'register') {
        if (!name.trim()) return setNotice({ tone: 'danger', body: 'Enter your name.' });
        if (all[key]) return setNotice({ tone: 'danger', body: <>This email already has a demo account in this browser. <button type="button" className="font-semibold underline" onClick={() => switchMode('signin')}>Sign in instead</button>.</> });
        setPending({ name: name.trim(), email: key, secret: newSecret() });
        setCode('');
        return;
      }
      const account = all[key];
      if (!account) return setNotice({ tone: 'danger', body: <>No demo account for <strong>{key}</strong> in this browser. Demo accounts stay on the device where they were made. <button type="button" className="font-semibold underline" onClick={() => switchMode('register')}>Create one</button>.</> });
      if (!(await verifyCode(account.secret, code))) return setNotice({ tone: 'danger', body: <>That code isn’t right. Enter the current 6-digit code for <strong>{DEMO_ISSUER}</strong> in Google Authenticator — it changes every 30 seconds.</> });
      startDemoSession({ name: account.name, email: account.email });
      onSignedIn({ name: account.name, email: account.email });
    } catch {
      setNotice({ tone: 'danger', body: 'This browser blocked site storage, so the demo sign-in can’t work here.' });
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pending) return;
    setNotice(null);
    setBusy(true);
    try {
      if (!(await verifyCode(pending.secret, code))) {
        setNotice({ tone: 'danger', body: <>That code doesn’t match yet. Open <strong>{DEMO_ISSUER}</strong> in Google Authenticator and enter the current code. If it keeps failing, set your phone’s date and time to automatic.</> });
        return;
      }
      saveAccount(pending);
      startDemoSession({ name: pending.name, email: pending.email });
      onSignedIn({ name: pending.name, email: pending.email });
    } catch {
      setNotice({ tone: 'danger', body: 'This browser blocked site storage, so the demo account couldn’t be saved.' });
    } finally {
      setBusy(false);
    }
  }

  const noticeBox = notice && <Alert tone={notice.tone}>{notice.body}</Alert>;

  if (pending) {
    return (
      <form onSubmit={confirmSetup} className="space-y-4">
        <p className="text-2xs font-semibold uppercase tracking-[0.14em] text-gold-strong">Step 2 of 2 · Google Authenticator</p>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>In Google Authenticator tap <strong className="text-fg">+</strong> → <strong className="text-fg">Scan a QR code</strong>.</li>
          <li>Scan this code, then type the 6-digit code it shows.</li>
        </ol>
        <TotpQr uri={otpauthUri(pending)} />
        <details className="text-sm">
          <summary className="cursor-pointer font-medium text-gold-strong">Can’t scan? Enter the key by hand</summary>
          <p className="mt-2 text-xs text-muted">Tap + → Enter a setup key. Account: <span className="text-fg">{pending.email}</span>, Time-based.</p>
          <p className="mt-2 break-all rounded-md bg-surface-2 p-3 font-mono text-sm font-semibold tracking-widest text-fg">{pending.secret}</p>
        </details>
        <OtpInput value={code} onChange={setCode} label="6-digit code from Google Authenticator" />
        {noticeBox}
        <Button type="submit" size="lg" block loading={busy} disabled={busy || code.length !== 6}>Confirm and open my dashboard</Button>
        <button type="button" onClick={() => switchMode('register')} className="w-full text-center text-sm font-medium text-muted hover:text-fg">Start over</button>
      </form>
    );
  }

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Email sign-in" className="grid grid-cols-2 rounded-md border border-border bg-surface-2 p-1 text-sm">
        {(['signin', 'register'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={mode === m}
            onClick={() => switchMode(m)}
            className={cn('min-h-[40px] rounded font-medium transition-colors', mode === m ? 'bg-surface text-fg shadow-sm' : 'text-muted hover:text-fg')}
          >
            {m === 'signin' ? 'Sign in' : 'Create account'}
          </button>
        ))}
      </div>
      <form onSubmit={submit} className="space-y-4">
        {mode === 'register' && (
          <Field label="Full name" required>
            {({ id }) => <Input id={id} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mr A" />}
          </Field>
        )}
        <Field label="Email address" required>
          {({ id }) => <Input id={id} type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />}
        </Field>
        {mode === 'signin' && <OtpInput value={code} onChange={setCode} label="6-digit code from Google Authenticator" />}
        {noticeBox}
        <Button type="submit" variant="secondary" size="lg" block loading={busy} disabled={busy || (mode === 'signin' && code.length !== 6)}>
          {mode === 'signin' ? 'Verify and sign in' : 'Continue to Google Authenticator'}
        </Button>
      </form>
      <p className="text-center text-xs text-muted">Demo only — saved in this browser, shows sample data. Don’t enter real passwords, BVN or bank details.</p>
    </div>
  );
}
