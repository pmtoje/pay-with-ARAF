'use client';

import { useState, type ReactNode } from 'react';
import { Button } from '@araf/ui';
import type { PortalTerms } from '@/lib/types';

/** CSRF token of the Pay with ARAF portal session, left readable by the Dear & Daily sign-in callback. */
export function portalCsrf(): string | null {
  const match = document.cookie.match(/(?:^|;\s*)araf_customer_csrf=([^;]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/**
 * Pay with ARAF Terms and Privacy Notice, shown once to a customer who arrived through Dear & Daily sign-in. Nothing
 * is recorded until the customer ticks the box and agrees; the API records the exact versions shown here.
 */
export function TermsConsent({ terms, onAccepted, eyebrow = 'Before you continue', title = 'Pay with ARAF terms and privacy', intro = 'This is your first visit to Pay with ARAF. Please read and agree to the following.', buttonLabel = 'Agree and continue', children }: {
  terms: PortalTerms;
  onAccepted: () => void;
  eyebrow?: string;
  title?: string;
  intro?: ReactNode;
  buttonLabel?: string;
  /** Shown between the heading and the terms (e.g. the order being paid for). */
  children?: ReactNode;
}) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/customer/terms/accept', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-csrf-token': portalCsrf() ?? '' },
        body: JSON.stringify({ accept: true, terms_version: terms.terms.version, privacy_version: terms.privacy.version }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(body?.error?.message ?? 'We could not record your agreement. Please try again.');
      }
      onAccepted();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-border bg-surface p-5 sm:p-7" aria-labelledby="terms-heading">
      <p className="text-sm font-medium text-gold-strong">{eyebrow}</p>
      <h2 id="terms-heading" className="mt-2 text-xl font-semibold text-fg">{title}</h2>
      {children}
      <p className="mt-2 text-sm text-muted">{intro}</p>
      <div className="mt-4 space-y-3 text-sm leading-6 text-fg">
        <div className="rounded-md border border-border bg-surface-2 p-4">
          <h3 className="font-semibold">Terms and Conditions <span className="font-normal text-muted">(version {terms.terms.version})</span></h3>
          <p className="mt-1">{terms.terms.text}</p>
        </div>
        <div className="rounded-md border border-border bg-surface-2 p-4">
          <h3 className="font-semibold">Privacy Notice <span className="font-normal text-muted">(version {terms.privacy.version})</span></h3>
          <p className="mt-1">{terms.privacy.text}</p>
        </div>
      </div>
      <label className="mt-5 flex items-start gap-3 text-sm text-fg">
        <input type="checkbox" className="mt-1 h-4 w-4" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>I have read and agree to the Pay with ARAF Terms and Conditions, and I acknowledge the Privacy Notice.</span>
      </label>
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-5">
        <Button onClick={() => void accept()} disabled={!agreed || busy}>{busy ? 'Saving…' : buttonLabel}</Button>
      </div>
    </section>
  );
}
