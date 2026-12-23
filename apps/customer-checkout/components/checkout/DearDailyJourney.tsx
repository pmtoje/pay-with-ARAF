'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Button, Dialog, Logo, ThemeToggle, cn, formatNaira } from '@araf/ui';
import { safeHref } from '@/lib/api';
import { closeEmbed, isEmbedded } from '@/lib/embed';
import { laterThisSession, markLater, readKyc } from '@/lib/demo-kyc';
import { IDLE_TIMEOUT_MS, broadcastSignOut, idleExpired, useIdleSignOut } from '@/lib/idle-timeout';
import type { Summary } from '@/lib/types';
import { KycForm } from '../account/KycForm';
import { TermsConsent, portalCsrf } from '../TermsConsent';
import { ApprovalTracker } from './ApprovalTracker';

/**
 * Dear & Daily demo journey (financing switched off: no credit check, nothing paid or approved here), shown inside
 * Dear & Daily's own page in the embedded panel opened by /v1/araf.js:
 *
 *   1 Continue with Dear & Daily → 2 Terms and conditions (first visit only) → 3 BVN, date of birth, utility bill
 *   (until saved) → 4 Your Dear & Daily order (submitted, with its stages) → 5 Order received → panel closes and the
 *   shopper is back on Dear & Daily's order page.
 *
 * "Continue with Dear & Daily" adds no new sign-in: the shopper reached this checkout through Dear & Daily's signed
 * purchase handoff. Identity details are the browser-only demo record from lib/demo-kyc.ts. Opened on its own
 * (redirect fallback) the same steps run as a normal page, and the last step links back to Dear & Daily.
 */

type Step = 'continue' | 'terms' | 'details' | 'order' | 'received';
const STEPS: Array<{ id: Step; label: string }> = [
  { id: 'continue', label: 'Continue' },
  { id: 'terms', label: 'Terms' },
  { id: 'details', label: 'Your details' },
  { id: 'order', label: 'Your order' },
  { id: 'received', label: 'Received' },
];
const AUTO_RETURN_SECONDS = 8;

const STEP_PREFIX = 'araf-dd-journey-v2:';
const readStep = (id: string): Step | null => {
  try { const v = sessionStorage.getItem(STEP_PREFIX + id); return STEPS.some((s) => s.id === v) ? (v as Step) : null; } catch { return null; }
};
const writeStep = (id: string, step: Step | null) => {
  try { if (step && step !== 'continue') sessionStorage.setItem(STEP_PREFIX + id, step); else sessionStorage.removeItem(STEP_PREFIX + id); } catch { /* storage unavailable */ }
};

/** The merchant's order number: from the summary, or from Dear & Daily's own return link (e.g. ?order=DD-1035). */
function orderNumber(summary: Summary): string {
  if (summary.merchant_order_reference) return summary.merchant_order_reference;
  for (const u of [summary.return_url, summary.cancel_url]) {
    try { const v = u ? new URL(u).searchParams.get('order') : null; if (v && /^[A-Za-z0-9_-]{1,40}$/.test(v)) return v; } catch { /* not a URL */ }
  }
  return '';
}

export function DearDailyJourney({ summary }: { summary: Summary }) {
  const sessionId = summary.session_id;
  const store = summary.partner.name;
  const ref = orderNumber(summary);
  const returnUrl = safeHref(summary.return_url) ?? safeHref(summary.cancel_url);
  // Details are remembered per checkout, never per store: a browser shared by several shoppers (or testers) must
  // still ask each new checkout for its own details.
  const kycAccount = `dd:${store.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${sessionId}`;
  const embedded = useMemo(() => isEmbedded(), []);

  const [step, setStepState] = useState<Step>('continue');
  const [ready, setReady] = useState(false);
  const [termsDone, setTermsDone] = useState(!summary.portal_terms?.required);
  const [timedOut, setTimedOut] = useState(false);

  const setStep = (s: Step) => { writeStep(sessionId, s); setStepState(s); window.scrollTo({ top: 0 }); };
  const detailsNeeded = () => !readKyc(kycAccount) && !laterThisSession(kycAccount);
  /** The next step after `from`, skipping steps that don't apply to this shopper. */
  const next = (from: Step, termsAccepted = termsDone): Step => {
    if (from === 'continue' && !termsAccepted) return 'terms';
    if ((from === 'continue' || from === 'terms') && detailsNeeded()) return 'details';
    if (from === 'continue' || from === 'terms' || from === 'details') return 'order';
    return 'received';
  };

  // Coming back to this checkout in the same tab carries on where the shopper was, unless the 4-minute sign-out has passed.
  useEffect(() => {
    const saved = readStep(sessionId);
    if (saved) {
      if (idleExpired()) { writeStep(sessionId, null); broadcastSignOut(); setTimedOut(true); }
      else setStepState(saved === 'terms' && termsDone ? next('terms') : saved);
    }
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Unchanged: once the terms are accepted, record the checkout as submitted (idempotent).
  const submitted = useRef(Boolean(summary.submitted_at));
  useEffect(() => {
    if (!termsDone || !summary.portal_terms || submitted.current) return;
    submitted.current = true;
    void fetch(`/api/checkout/sessions/${encodeURIComponent(sessionId)}/submit`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-csrf-token': portalCsrf() ?? '' },
      body: '{}',
    }).catch(() => { /* network failure: the next visit tries again */ });
  }, [termsDone, summary.portal_terms, sessionId]);

  /** Back to Dear & Daily: inside the panel this closes it (Dear & Daily then shows its order page). */
  const backToStore = () => {
    writeStep(sessionId, null);
    if (embedded) closeEmbed('complete');
    else if (returnUrl) window.location.assign(returnUrl);
  };
  const leave = (why: 'timeout' | 'remote') => {
    writeStep(sessionId, null);
    if (why === 'timeout') broadcastSignOut();
    setTimedOut(why === 'timeout');
    setStepState('continue');
    window.scrollTo({ top: 0 });
  };
  const idle = useIdleSignOut({ enabled: step !== 'continue' && step !== 'received', onTimeout: () => leave('timeout'), onRemoteSignOut: () => leave('remote') });

  if (!ready) return null;

  const current = STEPS.findIndex((s) => s.id === step);
  const orderCard = (
    <div className="rounded-md border border-border bg-surface-2 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-subtle">Your {store} order</p>
          <p className="mt-0.5 font-mono text-sm text-fg">{ref || summary.application_reference}</p>
        </div>
        <p className="shrink-0 text-xl font-semibold tabular-nums text-fg">{formatNaira(summary.amount, { noKobo: true })}</p>
      </div>
      <ul className="mt-3 space-y-1 text-sm text-muted">
        {summary.items.map((it, i) => <li key={`${it.name}-${i}`} className="flex items-start justify-between gap-3"><span className="min-w-0">{it.name}</span><span className="shrink-0 whitespace-nowrap">× {it.quantity}</span></li>)}
      </ul>
    </div>
  );

  return (
    <div className="min-h-screen bg-bg">
      <header className="border-b border-border bg-surface">
        <div className={cn('mx-auto flex h-16 max-w-3xl items-center justify-between px-4 sm:px-6', embedded && 'pr-14')}><Logo />{!embedded && <ThemeToggle />}</div>
      </header>
      <main id="main" className="mx-auto max-w-3xl space-y-4 px-4 py-5 sm:px-6 sm:py-7">
        <Stepper current={current} />

        {step === 'continue' && (
          <>
            {timedOut && (
              <Alert tone="info" title="You were signed out">For your safety, we sign you out after {IDLE_TIMEOUT_MS / 60_000} minutes without activity. Continue with {store} to carry on.</Alert>
            )}
            <Card eyebrow="Pay with ARAF" title={`Continue with ${store}`}>
              {orderCard}
              <p className="mt-3 flex items-center gap-2 text-xs text-muted"><span aria-hidden="true" className="text-gold">●</span>You’re signed in through {store} — no new password.</p>
              <div className="mt-5"><Button onClick={() => { setTimedOut(false); setStep(next('continue')); }}>Continue with {store}</Button></div>
            </Card>
          </>
        )}

        {step === 'terms' && summary.portal_terms && (
          <TermsConsent terms={summary.portal_terms} onAccepted={() => { setTermsDone(true); setStep(next('terms', true)); }} />
        )}

        {step === 'details' && (
          <Card eyebrow="Your details" title="Add your BVN and date of birth" intro="The Bank uses these to check your identity when you apply. A recent utility bill is optional.">
            <KycForm account={kycAccount} onSaved={() => setStep('order')} onSkip={() => { markLater(kycAccount); setStep('order'); }} />
          </Card>
        )}

        {step === 'order' && (
          <>
            <Card eyebrow={`${store} · Order ${ref || '—'}`} title="Your order has been submitted" intro={`We received your cart from ${store}. Your application is not yet approved; this shows where it is.`}>
              <ApprovalTracker current={summary.tracker_stage ?? 'SUBMITTED'} />
            </Card>
            <Card eyebrow="Your cart" title={`Your ${store} order`}>
              <ul className="divide-y divide-border text-sm">
                {summary.items.map((item, i) => (
                  <li key={`${item.name}-${i}`} className="flex justify-between gap-4 py-3">
                    <span className="text-fg">{item.name} <span className="text-muted">× {item.quantity}</span></span>
                    <span className="tabular-nums text-fg">{formatNaira(item.line_amount)}</span>
                  </li>
                ))}
              </ul>
              <dl className="mt-2 space-y-2 border-t border-border pt-3 text-sm">
                <div className="flex justify-between gap-4"><dt className="text-muted">Order number</dt><dd className="font-mono text-fg">{ref || '—'}</dd></div>
                <div className="flex justify-between gap-4"><dt className="text-muted">Pay with ARAF reference</dt><dd className="font-mono text-fg">{summary.application_reference}</dd></div>
                <div className="flex justify-between gap-4 text-base font-semibold"><dt className="text-fg">Total</dt><dd className="tabular-nums text-fg">{formatNaira(summary.amount)}</dd></div>
              </dl>
              <div className="mt-6"><Button onClick={() => setStep('received')}>Continue</Button></div>
            </Card>
          </>
        )}

        {step === 'received' && (
          <Received store={store} orderRef={ref} reference={summary.application_reference} onBack={backToStore} canGoBack={embedded || Boolean(returnUrl)} />
        )}

        <p className="text-center text-xs text-muted">Financing is provided by The Alternative Bank and is subject to approval.</p>
      </main>

      <Dialog open={idle.secondsLeft !== null} onClose={idle.stay} size="sm" title="Still there?"
        footer={<><Button variant="ghost" onClick={() => leave('timeout')}>Sign out now</Button><Button onClick={idle.stay}>Stay signed in</Button></>}>
        <p className="text-sm text-muted" aria-live="polite">
          For your safety, you’ll be signed out in <span className="font-semibold tabular-nums text-fg">{idle.secondsLeft ?? 0} seconds</span> because there has been no activity for {Math.round((IDLE_TIMEOUT_MS - 60_000) / 60_000)} minutes.
        </p>
      </Dialog>
    </div>
  );
}

function Stepper({ current }: { current: number }) {
  return (
    <ol aria-label="Steps" className="flex items-start gap-1.5 sm:gap-2">
      {STEPS.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <li key={s.id} aria-current={active ? 'step' : undefined} className="flex min-w-0 flex-1 flex-col items-center gap-1 text-center">
            <span className={cn('flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold transition',
              done ? 'bg-gold text-ink' : active ? 'bg-ink text-ink-contrast ring-2 ring-gold ring-offset-2 ring-offset-bg' : 'border border-border-strong text-muted')}>
              {done ? '✓' : i + 1}
            </span>
            <span className={cn('w-full truncate text-[11px] leading-tight', active ? 'font-semibold text-fg' : 'text-muted')}>{s.label}</span>
          </li>
        );
      })}
    </ol>
  );
}

function Card({ eyebrow, title, intro, children }: { eyebrow: string; title: string; intro?: string; children?: ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-surface p-5 sm:p-7">
      <p className="text-sm font-medium text-gold-strong">{eyebrow}</p>
      <h2 className="mt-2 text-xl font-semibold text-fg">{title}</h2>
      {intro && <p className="mt-2 text-sm leading-6 text-muted">{intro}</p>}
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

function Received({ store, orderRef, reference, onBack, canGoBack }: { store: string; orderRef: string; reference: string; onBack: () => void; canGoBack: boolean }) {
  const [left, setLeft] = useState(AUTO_RETURN_SECONDS);
  const [paused, setPaused] = useState(false);
  const fired = useRef(false);
  useEffect(() => {
    if (!canGoBack || paused) return;
    if (left <= 0) { if (!fired.current) { fired.current = true; onBack(); } return; }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left, paused, canGoBack, onBack]);
  return (
    <section className="rounded-lg border border-border bg-surface p-6 text-center sm:p-8" aria-labelledby="received-heading">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-success-soft text-2xl text-success" aria-hidden="true">✓</div>
      <h2 id="received-heading" className="mt-4 text-2xl font-semibold text-fg">Order received</h2>
      <p className="mt-2 text-sm leading-6 text-muted">
        Pay with ARAF has your {store} order <span className="font-mono text-fg">{orderRef || '—'}</span> (reference <span className="font-mono text-fg">{reference}</span>).
        {' '}{store} will show its status on your order page.
      </p>
      {canGoBack && (
        <div className="mt-6 space-y-3">
          <Button onClick={() => { fired.current = true; onBack(); }}>Back to {store}</Button>
          <p className="text-xs text-muted" aria-live="polite">
            {paused ? <>Staying here. </> : <>Taking you back to {store} in {left}s. </>}
            <button type="button" className="font-medium underline" onClick={() => setPaused((p) => !p)}>{paused ? 'Continue' : 'Stay here'}</button>
          </p>
        </div>
      )}
    </section>
  );
}
