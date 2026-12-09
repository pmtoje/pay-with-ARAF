'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { cn } from './primitives';

export const BRAND_LOGO = {
  onLight: '/brand/alternative-bank-logo-light.png',
  onDark: '/brand/alternative-bank-logo-dark.png',
} as const;

/**
 * The Alternative Bank logo with the Pay with ARAF product label. Each app serves the two logo
 * files from `public/brand/`. `tone="onDark"` always uses the light-on-dark artwork (for the
 * staff portals' black navigation rail); the default follows the page theme.
 */
export function Logo({
  product,
  compact,
  tone = 'auto',
  className,
}: {
  product?: string;
  compact?: boolean;
  tone?: 'auto' | 'onDark';
  className?: string;
}) {
  const onDark = tone === 'onDark';
  const img = (src: string, cls?: string) => (
    // eslint-disable-next-line @next/next/no-img-element -- static brand asset, served by every app
    <img src={src} alt="The Alternative Bank" width={236} height={112} decoding="async" className={cn(compact ? 'h-9' : 'h-11', 'w-auto shrink-0', cls)} />
  );
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      {onDark ? img(BRAND_LOGO.onDark) : (
        <>
          {img(BRAND_LOGO.onLight, 'dark:hidden')}
          {img(BRAND_LOGO.onDark, 'hidden dark:block')}
        </>
      )}
      {!compact && (
        <span className={cn('flex min-w-0 flex-col border-l pl-2.5 leading-none', onDark ? 'border-white/15' : 'border-border')}>
          <span className={cn('truncate text-[14px] font-semibold tracking-tight', onDark ? 'text-white' : 'text-fg')}>Pay with ARAF</span>
          {product && (
            <span className={cn('mt-1 truncate text-[10px] font-semibold uppercase tracking-[0.14em]', onDark ? 'text-sidebar-fg/80' : 'text-gold-strong')}>{product}</span>
          )}
        </span>
      )}
    </span>
  );
}

/** The logo's diagonal stripes as a thin accent rule (decorative). */
export function BrandStripe({ className, segments = 3 }: { className?: string; segments?: number }) {
  return (
    <span className={cn('flex h-[3px] gap-[3px]', className)} aria-hidden="true">
      {Array.from({ length: segments }, (_, i) => <span key={i} className="flex-1 rounded-[1px] bg-gold" />)}
    </span>
  );
}

const THEME_KEY = 'araf-theme';

/** Inline script (render in <head>) that applies the saved/system theme before paint. */
export const themeInitScript = `(function(){try{var t=localStorage.getItem('${THEME_KEY}');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;

export function ThemeToggle({ className }: { className?: string }) {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.classList.contains('dark')), []);
  return (
    <button
      type="button"
      onClick={() => {
        const next = !dark;
        document.documentElement.classList.toggle('dark', next);
        try {
          localStorage.setItem(THEME_KEY, next ? 'dark' : 'light');
        } catch {
          /* storage unavailable */
        }
        setDark(next);
      }}
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={cn('inline-flex h-9 w-9 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus', className)}
    >
      {dark ? (
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" strokeLinejoin="round" />
        </svg>
      )}
    </button>
  );
}

export interface NavItem {
  href: string;
  label: string;
  icon?: ReactNode;
  badge?: ReactNode;
  section?: string;
}

/**
 * Enterprise application shell: persistent sidebar on desktop, drawer on mobile.
 * `renderLink` lets the host app supply its router-aware link component.
 */
export function AppShell({
  product,
  nav,
  activeHref,
  renderLink,
  topRight,
  banner,
  children,
}: {
  product: string;
  nav: NavItem[];
  activeHref: string;
  renderLink: (item: NavItem, className: string, children: ReactNode, onClick?: () => void) => ReactNode;
  topRight?: ReactNode;
  banner?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const sections = [...new Set(nav.map((n) => n.section ?? ''))];
  const isActive = (href: string) => activeHref === href || (href !== '/' && activeHref.startsWith(`${href}/`));
  const navList = (
    <nav aria-label="Main" className="space-y-5 px-3 py-4">
      {sections.map((s) => (
        <div key={s || 'main'}>
          {s && <p className="mb-1 px-3 text-2xs font-semibold uppercase tracking-[0.14em] text-gold">{s}</p>}
          <ul className="space-y-0.5">
            {nav
              .filter((n) => (n.section ?? '') === s)
              .map((n) => (
                <li key={n.href}>
                  {renderLink(
                    n,
                    cn(
                      'relative flex min-h-[40px] items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold',
                      isActive(n.href)
                        ? 'bg-sidebar-active font-semibold text-white before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-full before:bg-gold'
                        : 'text-sidebar-fg/85 hover:bg-sidebar-active hover:text-white',
                    ),
                    <>
                      {n.icon && <span className="h-4 w-4 shrink-0 opacity-80" aria-hidden="true">{n.icon}</span>}
                      <span className="flex-1 truncate">{n.label}</span>
                      {n.badge}
                    </>,
                    () => setOpen(false),
                  )}
                </li>
              ))}
          </ul>
        </div>
      ))}
    </nav>
  );
  return (
    <div className="min-h-screen bg-bg">
      {banner}
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">
        Skip to content
      </a>
      <div className="flex">
        <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-sidebar lg:flex">
          <div className="flex flex-col gap-4 px-4 pb-2 pt-5">
            <Logo product={product} tone="onDark" />
            <BrandStripe />
          </div>
          <div className="flex-1 overflow-y-auto">{navList}</div>
        </aside>
        {open && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} aria-hidden="true" />
            <aside className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-sidebar">
              <div className="flex h-16 items-center justify-between border-b border-white/10 px-5">
                <Logo product={product} tone="onDark" />
                <button type="button" onClick={() => setOpen(false)} aria-label="Close navigation" className="flex h-11 w-11 items-center justify-center rounded-md text-sidebar-fg hover:bg-sidebar-active">
                  ✕
                </button>
              </div>
              {navList}
            </aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-border bg-surface/90 px-4 backdrop-blur sm:px-6">
            <button type="button" onClick={() => setOpen(true)} className="rounded-md p-2 text-muted hover:bg-surface-2 lg:hidden" aria-label="Open navigation">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
              </svg>
            </button>
            <div className="lg:hidden">
              <Logo compact />
            </div>
            <div className="ml-auto flex items-center gap-2">{topRight}</div>
          </header>
          <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
}
