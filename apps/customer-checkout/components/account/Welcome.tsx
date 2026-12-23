'use client';

import { Button, formatNaira } from '@araf/ui';
import type { ReactNode } from 'react';

/**
 * Pay with ARAF welcome page, shown to signed-out visitors of /account before the sign-in card
 * ("Continue with Dear & Daily"). Presentation only: it changes no sign-in protocol.
 */
const BENEFITS: Array<[string, string, string]> = [
  ['🛍️', 'Shop now, pay monthly', 'Spread the cost of what you buy at Dear & Daily over easy monthly payments.'],
  ['🤝', 'No interest — ever', 'Non-interest (Murabaha) financing. One fixed profit, shown before you accept.'],
  ['⚡', 'Decision in minutes', 'Apply right at checkout and track every step from your dashboard.'],
  ['🔒', 'Safe by design', 'We never ask for your card PIN or banking password.'],
];

const STEPS: Array<[string, string]> = [
  ['Pick Pay with ARAF', 'At the payment step on Dear & Daily.'],
  ['Get your offer', 'See the exact price and monthly amount before you agree.'],
  ['Receive, then repay', 'The Bank pays the store, you get your order and repay monthly.'],
];

/** A real order, shown in place of the example card when the shopper arrives from a store's checkout. */
export interface WelcomeOrder { store: string; reference: string; amount: number; items: Array<{ name: string; quantity: number }> }

export function Welcome({ onStart, order, ctaLabel = 'Get started →', footnote }: { onStart: () => void; order?: WelcomeOrder; ctaLabel?: string; footnote?: ReactNode }) {
  return (
    <div className="space-y-8 pb-6">
      <section className="relative overflow-hidden rounded-xl bg-sidebar px-6 py-10 text-white sm:px-10 sm:py-14">
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-gold/30 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 left-1/4 h-72 w-72 rounded-full bg-gold/10 blur-3xl" />
        <div className="relative grid items-center gap-8 md:grid-cols-[1.3fr_1fr]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-gold">The Alternative Bank · Pay with ARAF</p>
            <h1 className="mt-3 text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
              Buy what you love.<br /><span className="text-gold">Pay small-small.</span>
            </h1>
            <p className="mt-4 max-w-md text-base leading-relaxed text-sidebar-fg/85">
              Halal Buy Now Pay Later at your favourite stores. Track your orders, offers and repayments in one place.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Button size="lg" variant="gold" onClick={onStart}>{ctaLabel}</Button>
              <a href="#how-araf-works" className="inline-flex h-12 items-center rounded-md border border-white/20 px-4 text-sm font-medium text-white transition hover:bg-white/10">How it works</a>
            </div>
            <p className="mt-4 text-xs text-sidebar-fg/70">{footnote ?? <>Shopping at Dear &amp; Daily? Use the same account — no new password.</>}</p>
          </div>
          {order ? (
            <div className="relative mx-auto w-full max-w-xs">
              <div className="rounded-xl border border-gold/40 bg-white/10 p-5 shadow-2xl backdrop-blur">
                <p className="text-xs uppercase tracking-wide text-gold">Your {order.store} order</p>
                <p className="mt-1 font-mono text-sm text-sidebar-fg/80">{order.reference}</p>
                <p className="mt-3 text-3xl font-semibold">{formatNaira(order.amount, { noKobo: true })}</p>
                <ul className="mt-3 space-y-1 text-sm text-sidebar-fg/90">
                  {order.items.slice(0, 3).map((it, i) => <li key={`${it.name}-${i}`} className="flex items-start justify-between gap-3"><span className="min-w-0">{it.name}</span><span className="shrink-0 whitespace-nowrap text-sidebar-fg/70">× {it.quantity}</span></li>)}
                  {order.items.length > 3 && <li className="text-xs text-sidebar-fg/70">+{order.items.length - 3} more</li>}
                </ul>
                <p className="mt-4 flex items-center gap-2 text-xs text-gold"><span aria-hidden="true">●</span>Ready for Pay with ARAF</p>
              </div>
            </div>
          ) : (
          <div aria-hidden="true" className="relative mx-auto w-full max-w-xs">
            <div className="rotate-[-3deg] rounded-xl border border-white/10 bg-white/10 p-5 shadow-2xl backdrop-blur transition duration-500 hover:rotate-0">
              <p className="text-xs uppercase tracking-wide text-sidebar-fg/70">Dear &amp; Daily · Family Breakfast Bundle</p>
              <p className="mt-2 text-3xl font-semibold">₦30,000</p>
              <div className="mt-4 space-y-2">
                {['Application submitted', 'Offer ready', 'Approved'].map((s, i) => (
                  <div key={s} className="flex items-center gap-2 text-sm">
                    <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${i < 2 ? 'bg-gold text-ink' : 'border border-white/30 text-white/60'}`}>{i < 2 ? '✓' : i + 1}</span>
                    <span className={i < 2 ? 'text-white' : 'text-white/60'}>{s}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full w-2/3 rounded-full bg-gold" /></div>
              <p className="mt-2 text-[11px] text-sidebar-fg/60">Example only</p>
            </div>
          </div>
          )}
        </div>
      </section>

      <section aria-label="Why Pay with ARAF" className="grid gap-3 sm:grid-cols-2">
        {BENEFITS.map(([emoji, title, text]) => (
          <div key={title} className="group rounded-lg border border-border bg-surface p-5 transition duration-200 hover:-translate-y-0.5 hover:border-gold/60 hover:shadow-md">
            <span aria-hidden="true" className="inline-block text-2xl transition group-hover:scale-110">{emoji}</span>
            <p className="mt-2 font-semibold text-fg">{title}</p>
            <p className="mt-1 text-sm leading-relaxed text-muted">{text}</p>
          </div>
        ))}
      </section>

      <section id="how-araf-works" className="rounded-lg border border-border bg-surface p-6">
        <h2 className="text-lg font-semibold text-fg">How it works</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-3">
          {STEPS.map(([t, d], i) => (
            <li key={t} className="flex gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gold-soft text-sm font-semibold text-gold-strong">{i + 1}</span>
              <span><span className="block font-medium text-fg">{t}</span><span className="text-sm text-muted">{d}</span></span>
            </li>
          ))}
        </ol>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <p className="text-sm text-muted">{order ? 'Ready to continue with your order?' : 'Ready to see your orders and offers?'}</p>
          <Button onClick={onStart}>{order ? ctaLabel.replace(/\s*→$/, '') : 'Continue to sign in'}</Button>
        </div>
      </section>

      <p className="text-center text-xs text-muted">Financing is provided by The Alternative Bank and is subject to approval.</p>
    </div>
  );
}
