'use client';

import { Suspense, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, ApiError, AppShell, Badge, Button, Dialog, Logo, Skeleton, ThemeToggle, cn, createApiClient, formatDate, formatDateTime, formatNaira, type NavItem } from '@araf/ui';
import { TermsConsent } from '@/components/TermsConsent';
import { DemoAuthenticator } from '@/components/account/DemoAuthenticator';
import { IdentityCard } from '@/components/account/IdentityCard';
import { KycDialog } from '@/components/account/KycDialog';
import { Welcome } from '@/components/account/Welcome';
import { DEMO_AUTHENTICATOR_LOGIN, endDemoSession, readDemoSession, type DemoSession } from '@/lib/demo-authenticator';
import { IDLE_TIMEOUT_MS, broadcastSignOut, idleExpired, useIdleSignOut } from '@/lib/idle-timeout';
import { laterThisSession, markLater, readKyc, type DemoKyc } from '@/lib/demo-kyc';
import type { PortalTerms } from '@/lib/types';

/**
 * ARAF customer dashboard: the permanent, customer-facing home of every registered ARAF customer, whichever merchant
 * brought them here. It only ever shows what the API returns for the signed-in customer; it never computes or estimates
 * balances. Portal sign-in uses verified Dear & Daily SSO. BVN is requested only in the financing KYC journey.
 *
 * Demo sign-in (email + Google Authenticator, browser-only) opens the same dashboard with clearly labelled sample data
 * and never calls the API — see lib/demo-authenticator.ts.
 */

type Tab = 'home' | 'applications' | 'financing' | 'purchases' | 'documents' | 'profile' | 'support';

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4"><path d={d} /></svg>
);
const NAV: Array<{ id: Tab; label: string; section: string; d: string }> = [
  { id: 'home', label: 'Home', section: 'My account', d: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z' },
  { id: 'applications', label: 'Applications', section: 'My account', d: 'M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6' },
  { id: 'financing', label: 'My Financing', section: 'My account', d: 'M3 7h18v10H3zM3 10h18M7 15h3' },
  { id: 'purchases', label: 'Purchases', section: 'My account', d: 'M6 7h12l-1 13H7zM9 7a3 3 0 0 1 6 0' },
  { id: 'documents', label: 'Documents', section: 'Records', d: 'M6 3h9l4 4v14H6zM9 12h7M9 16h7M9 8h3' },
  { id: 'profile', label: 'Profile', section: 'Settings', d: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0' },
  { id: 'support', label: 'Support', section: 'Settings', d: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01' },
];

interface Profile { customer_id: string | null; first_name: string; last_name: string; bvn: string | null; phone: string | null; email: string | null; status: string; registered_at: string | null; altbank_accounts: Array<{ account_number: string; account_name: string; product: string; status: string }>; profile_completion_percent: number; financing_identity_pending?: boolean }
interface Application { reference: string; merchant: string | null; product: string | null; requested_amount: number | null; applied_at: string; status: { label: string; description: string; tone: string }; timeline: Array<{ status: { label: string }; at: string }>; resumable: boolean }
interface Facility { application_reference: string; financing_amount: number | null; agreed_profit: number | null; total_deferred_sale_price: number | null; tenor_months: number; monthly_repayment: number | null; schedule: Array<{ number: number; due_date: string; amount: number | null }>; facility_status: string | { label: string }; amount_repaid: number | null; outstanding_amount: number | null; balances_source: string }
interface Purchase { merchant: string | null; order_reference: string | null; application_reference: string; product: string; purchase_amount: number | null; vendor_payment_status: string | null; goods_release_status: string | null; dispatch_status: string | null; delivery_status: string | null }
interface Documents { acknowledgements: Array<{ acceptance_reference: string; type: string; version: string; accepted_at: string; application_reference: string | null }>; accepted_offers: Array<{ offer_id: string; reference: string; application_reference: string | null }>; financing_documents: Array<{ id: string; type: string; signed_at: string | null; application_reference: string | null }> }

const TONE: Record<string, 'info' | 'gold' | 'success' | 'danger' | 'neutral'> = { progress: 'info', action: 'gold', success: 'success', negative: 'danger', neutral: 'neutral' };
const label = (v: string | { label: string }) => (typeof v === 'string' ? v.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : v.label);
type Group = 'all' | 'progress' | 'approved' | 'closed';
/** Customers see three statuses: Submitted, Approved or Failed. The detailed wording stays in each description. */
const APPROVED_LABELS = new Set(['Approved', 'Approved — documents required', 'Set up your repayments', 'Purchasing your item', 'Item purchased — sale agreement', 'Ready for dispatch', 'Dispatched', 'Delivered']);
const FAILED_LABELS = new Set(['Rejected', 'Not approved', 'Cancelled', 'Expired', 'Failed']);
function simpleStatus(s: { label: string; tone?: string }): 'Submitted' | 'Approved' | 'Failed' {
  if (s.tone === 'negative' || FAILED_LABELS.has(s.label)) return 'Failed';
  if (s.tone === 'success' || APPROVED_LABELS.has(s.label)) return 'Approved';
  return 'Submitted';
}
/** A timeline in the three statuses, without repeating the same one twice in a row. */
function simpleTimeline<T extends { status: { label: string }; at: string }>(timeline: T[]): Array<{ label: string; at: string }> {
  const out: Array<{ label: string; at: string }> = [];
  for (const t of timeline) {
    const label = simpleStatus(t.status);
    if (out[out.length - 1]?.label !== label) out.push({ label, at: t.at });
  }
  return out;
}
const groupOf = (a: Application): Exclude<Group, 'all'> => (a.status.tone === 'success' ? 'approved' : a.status.tone === 'negative' ? 'closed' : 'progress');
const GROUPS: Array<[Group, string]> = [['all', 'All'], ['progress', 'In progress'], ['approved', 'Approved'], ['closed', 'Closed']];

/**
 * Local management demo mode. The profile is real (read server-side from the signed-in Dear & Daily customer),
 * while the transactions and payment methods are clearly labelled samples. Never enabled by production config.
 */
const DD_DEMO = process.env.NEXT_PUBLIC_DD_DEMO_MODE === 'true';

/** True when the dashboard shows sample data (local DD demo mode, or a browser-only demo sign-in). */
const SampleMode = createContext(false);
const useSampleMode = () => useContext(SampleMode);

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const daysAhead = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

/** Sample data, dated relative to today so the demo always looks current. Every item says it is a sample. */
function sampleData() {
  const applications: Application[] = [
    {
      reference: 'SAMPLE-ARAF-0003', merchant: 'Dear & Daily (sample)', product: 'Family breakfast bundle', requested_amount: 4500000, applied_at: daysAgo(1),
      status: { label: 'Submitted', description: 'Sample: your application is with the Bank for a decision.', tone: 'progress' },
      timeline: [{ status: { label: 'Submitted' }, at: daysAgo(1) }], resumable: false,
    },
    {
      reference: 'SAMPLE-ARAF-0002', merchant: 'Dear & Daily (sample)', product: 'Weekly groceries', requested_amount: 3000000, applied_at: daysAgo(34),
      status: { label: 'Approved', description: 'Sample: financing approved and your goods were delivered.', tone: 'success' },
      timeline: [{ status: { label: 'Submitted' }, at: daysAgo(34) }, { status: { label: 'Approved' }, at: daysAgo(33) }], resumable: false,
    },
    {
      reference: 'SAMPLE-ARAF-0001', merchant: 'Dear & Daily (sample)', product: 'Kitchen essentials', requested_amount: 1500000, applied_at: daysAgo(75),
      status: { label: 'Failed', description: 'Sample: this application was not approved. No reasons are shared.', tone: 'negative' },
      timeline: [{ status: { label: 'Submitted' }, at: daysAgo(75) }, { status: { label: 'Failed' }, at: daysAgo(74) }], resumable: false,
    },
  ];
  const financing: Facility[] = [{
    application_reference: 'SAMPLE-ARAF-0002', financing_amount: 3000000, agreed_profit: 150000, total_deferred_sale_price: 3150000, tenor_months: 3, monthly_repayment: 1050000,
    schedule: [{ number: 1, due_date: daysAgo(4), amount: 1050000 }, { number: 2, due_date: daysAhead(26), amount: 1050000 }, { number: 3, due_date: daysAhead(56), amount: 1050000 }],
    facility_status: 'SAMPLE_ACTIVE', amount_repaid: 1050000, outstanding_amount: 2100000, balances_source: 'sample-data',
  }];
  const purchases: Purchase[] = [
    { merchant: 'Dear & Daily (sample)', order_reference: 'SAMPLE-DD-1002', application_reference: 'SAMPLE-ARAF-0003', product: 'Family breakfast bundle', purchase_amount: 4500000, vendor_payment_status: null, goods_release_status: null, dispatch_status: null, delivery_status: null },
    { merchant: 'Dear & Daily (sample)', order_reference: 'SAMPLE-DD-1001', application_reference: 'SAMPLE-ARAF-0002', product: 'Weekly groceries', purchase_amount: 3000000, vendor_payment_status: 'payment_confirmed', goods_release_status: 'release_authorized', dispatch_status: 'DISPATCHED', delivery_status: 'DELIVERED' },
  ];
  const documents: Documents = { acknowledgements: [], accepted_offers: [], financing_documents: [] };
  return { applications, financing, purchases, documents };
}
const SAMPLE_PAYMENT_METHODS = [
  { label: 'Visa ending 4242', detail: 'Sample card - not a real or usable card' },
  { label: 'Bank transfer', detail: 'Sample payment method - no real account linked' },
];

function DemoBanner() {
  return (
    <Alert tone="info" title="Management demo">
      Your name, email and phone are live from your Dear & Daily profile. Transactions and payment methods marked
      “sample” are illustrative only; no real payment or financing record is shown.
    </Alert>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-dashed border-border-strong px-4 py-8 text-center text-sm text-muted">{children}</div>;
}

function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-lg border border-border bg-surface p-4 sm:p-5', className)}>
      {(title || action) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-base font-semibold text-fg">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

function Heading({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: ReactNode }) {
  return (
    <div className="mb-5">
      {eyebrow && <p className="mb-1 text-xs font-semibold uppercase tracking-[0.14em] text-gold-strong">{eyebrow}</p>}
      <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
      {children && <p className="mt-1 max-w-3xl text-sm text-muted">{children}</p>}
    </div>
  );
}

/** Segmented control, the same pattern as the merchant overview's date range. */
function Segmented<T extends string>({ options, value, onChange, label: aria }: { options: Array<[T, string]>; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={aria} className="inline-flex flex-wrap rounded-md border border-border bg-surface p-1">
      {options.map(([id, text]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onChange(id)}
          className={cn('min-h-[36px] rounded px-3 text-sm font-medium transition-colors', value === id ? 'bg-ink text-ink-contrast' : 'text-muted hover:text-fg')}>
          {text}
        </button>
      ))}
    </div>
  );
}

function demoProfile(s: DemoSession): Profile {
  const parts = s.name.trim().split(/\s+/);
  let hash = 0;
  for (const ch of s.email) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return {
    customer_id: `DEMO-${hash.toString(36).toUpperCase().slice(0, 6)}`, first_name: parts[0] || 'Customer', last_name: parts.slice(1).join(' '),
    bvn: null, phone: null, email: s.email, status: 'DEMO', registered_at: new Date().toISOString(), altbank_accounts: [], profile_completion_percent: 60,
  };
}

function Account() {
  const csrf = useRef<string | null>(null);
  const api = useMemo(() => createApiClient({ csrfToken: () => csrf.current }), []);
  const [state, setState] = useState<'loading' | 'signin' | 'ready'>('loading');
  const [tab, setTab] = useState<Tab>('home');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [terms, setTerms] = useState<PortalTerms | null>(null);
  const [demo, setDemo] = useState<DemoSession | null>(null);
  const [showSignIn, setShowSignIn] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [kyc, setKyc] = useState<DemoKyc | null>(null);
  const [kycOpen, setKycOpen] = useState(false);
  const kycAccount = profile ? (demo ? `demo:${demo.email.toLowerCase()}` : `customer:${profile.customer_id ?? profile.email ?? 'me'}`) : null;

  // Identity details pop-up: shown on the dashboard until completed, unless "Later" was chosen this session.
  useEffect(() => {
    if (state !== 'ready' || terms || !kycAccount) { setKyc(null); setKycOpen(false); return; }
    const saved = readKyc(kycAccount);
    setKyc(saved);
    setKycOpen(!saved && !laterThisSession(kycAccount));
  }, [state, terms, kycAccount]);

  const closeKyc = useCallback(() => {
    setKycOpen(false);
    if (kycAccount && !readKyc(kycAccount)) markLater(kycAccount);
  }, [kycAccount]);
  const onKycSaved = useCallback((k: DemoKyc) => { setKyc(k); setKycOpen(false); }, []);

  // Skip the welcome page when coming back from a sign-in attempt or a direct #signin link.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('error') || window.location.hash === '#signin') setShowSignIn(true);
  }, []);

  const enterDemo = useCallback((s: DemoSession) => {
    setTimedOut(false); setDemo(s); setProfile(demoProfile(s)); setTerms(null); setError(null); setTab('home'); setState('ready');
  }, []);

  const load = useCallback(async () => {
    try {
      const demoSession = readDemoSession();
      if (demoSession && idleExpired()) { endDemoSession(); broadcastSignOut(); setTimedOut(true); setState('signin'); return; }
      if (demoSession) { enterDemo(demoSession); return; }
      if (DD_DEMO) {
        const res = await fetch('/api/customer/dd-demo', { credentials: 'same-origin', cache: 'no-store' });
        if (res.status === 401) { setError(new Error('DD_SESSION_REQUIRED')); setState('signin'); return; }
        if (!res.ok) throw new Error('Demo profile could not be loaded');
        const body = await res.json() as {
          authenticated: boolean;
          profile: { id: string; name: string; email: string; phone: string | null; created_at: string | null };
        };
        if (!body.authenticated) { setError(new Error('DD_SESSION_REQUIRED')); setState('signin'); return; }
        const parts = (body.profile.name ?? '').trim().split(/\s+/);
        setProfile({
          customer_id: body.profile.id, first_name: parts[0] ?? 'Customer', last_name: parts.slice(1).join(' '),
          bvn: null, phone: body.profile.phone, email: body.profile.email, status: 'ACTIVE',
          registered_at: body.profile.created_at, altbank_accounts: [], profile_completion_percent: 100,
          financing_identity_pending: true,
        });
        setState('ready');
        return;
      }
      setProfile(await api.get<Profile>('/api/customer/profile'));
      // First visit: the Pay with ARAF terms must be read and accepted before the dashboard.
      const t = await api.get<PortalTerms>('/api/customer/terms');
      setTerms(t.required ? t : null);
      setState('ready');
    } catch (e) {
      if (!DD_DEMO && e instanceof ApiError && (e.status === 401 || e.status === 404 || e.code === 'UNAUTHENTICATED' || e.code === 'SESSION_EXPIRED')) setState('signin');
      else { setError(e); setState('signin'); }
    }
  }, [api, enterDemo]);

  useEffect(() => {
    const match = document.cookie.match(/(?:^|;\s*)araf_customer_csrf=([^;]+)/);
    if (match?.[1]) csrf.current = decodeURIComponent(match[1]);
    void load();
  }, [load]);

  const signOut = async (opts: { remote?: boolean } = {}) => {
    if (!opts.remote) broadcastSignOut(); // sign out every other open tab too
    if (demo) { endDemoSession(); setDemo(null); setProfile(null); setError(null); setState('signin'); return; }
    try { await api.post('/api/customer/auth/logout', {}); } catch { /* session already gone */ }
    csrf.current = null;
    document.cookie = 'araf_customer_csrf=; Max-Age=0; Path=/; SameSite=Lax';
    setProfile(null); setState('signin');
  };

  // Sign out after 4 minutes without activity, with a 1-minute warning first.
  const idle = useIdleSignOut({
    enabled: state === 'ready' && !!profile && (!DD_DEMO || demo !== null),
    onTimeout: () => { setKycOpen(false); setTimedOut(true); setShowSignIn(false); void signOut(); },
    onRemoteSignOut: () => { setKycOpen(false); void signOut({ remote: true }); },
  });

  const sample = DD_DEMO || demo !== null;

  if (state === 'ready' && profile && !terms) {
    const shown: Profile = kyc ? { ...profile, profile_completion_percent: Math.max(profile.profile_completion_percent, kyc.bill ? 100 : 90) } : profile;
    const nav: NavItem[] = NAV.map((n) => ({ href: `#${n.id}`, label: n.label, section: n.section, icon: icon(n.d) }));
    const initials = `${profile.first_name[0] ?? ''}${profile.last_name[0] ?? ''}`.toUpperCase() || 'A';
    return (
      <SampleMode.Provider value={sample}>
        <AppShell
          product="Customer"
          nav={nav}
          activeHref={`#${tab}`}
          renderLink={(item, className, children, onClick) => (
            <button type="button" className={cn(className, 'w-full text-left')} aria-current={item.href === `#${tab}` ? 'page' : undefined}
              onClick={() => { setTab(item.href.slice(1) as Tab); onClick?.(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
              {children}
            </button>
          )}
          banner={demo ? (
            <div role="note" className="w-full border-b border-gold/30 bg-gold-soft px-4 py-1.5 text-center text-xs font-medium text-gold-strong">
              DEMO ACCOUNT — signed in with email + Google Authenticator in this browser · sample data only, nothing here is a real application or payment
            </div>
          ) : undefined}
          topRight={(
            <>
              <ThemeToggle />
              {DD_DEMO && !demo && <span className="hidden text-xs text-muted sm:inline">Signed in via Dear &amp; Daily</span>}
              <span className="hidden items-center gap-2 sm:flex">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-xs font-semibold text-ink-contrast" aria-hidden="true">{initials}</span>
                <span className="max-w-[10rem] truncate text-sm font-medium text-fg">{[profile.first_name, profile.last_name].filter(Boolean).join(' ')}</span>
              </span>
              {(!DD_DEMO || demo) && <Button size="sm" variant="ghost" onClick={() => void signOut()}>Sign out</Button>}
            </>
          )}
        >
          {DD_DEMO && !demo && <div className="mb-4"><DemoBanner /></div>}
          <div key={tab} className="animate-[fadeIn_.25s_ease-out]">
            {tab === 'home' && <Home api={api} profile={shown} go={setTab} kyc={kyc} openKyc={() => setKycOpen(true)} />}
            {tab === 'applications' && <Applications api={api} />}
            {tab === 'financing' && <Financing api={api} />}
            {tab === 'purchases' && <Purchases api={api} />}
            {tab === 'documents' && <DocumentsTab api={api} />}
            {tab === 'profile' && <ProfileTab profile={profile} demo={demo !== null} kyc={kyc} kycAccount={kycAccount} openKyc={() => setKycOpen(true)} />}
            {tab === 'support' && <Support />}
          </div>
          {kycAccount && <KycDialog open={kycOpen} account={kycAccount} existing={kyc} onClose={closeKyc} onSaved={onKycSaved} />}
          <Dialog
            open={idle.secondsLeft !== null}
            onClose={idle.stay}
            size="sm"
            title="Still there?"
            footer={(
              <>
                <Button variant="ghost" onClick={() => void signOut()}>Sign out now</Button>
                <Button onClick={idle.stay}>Stay signed in</Button>
              </>
            )}
          >
            <p className="text-sm text-muted" aria-live="polite">
              For your safety, you’ll be signed out in <span className="font-semibold tabular-nums text-fg">{idle.secondsLeft ?? 0} seconds</span> because there has been no activity for {Math.round((IDLE_TIMEOUT_MS - 60_000) / 60_000)} minutes.
            </p>
          </Dialog>
          <style>{'@keyframes fadeIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}'}</style>
        </AppShell>
      </SampleMode.Provider>
    );
  }

  return (
    <div className={cn('mx-auto min-h-screen px-4 pb-16', state === 'signin' && !DD_DEMO && !showSignIn ? 'max-w-5xl' : 'max-w-3xl')}>
      <header className="flex items-center justify-between py-4">
        <Logo />
        <ThemeToggle />
      </header>
      {state === 'loading' && <Skeleton className="h-48 w-full" />}
      {state === 'signin' && timedOut && (
        <Alert tone="info" title="You were signed out" className="mb-4">For your safety, we sign you out after {IDLE_TIMEOUT_MS / 60_000} minutes without activity. Please sign in again.</Alert>
      )}
      {state === 'signin' && (DD_DEMO
        ? <Card title="Sign in with your Dear & Daily account"><p className="text-sm text-muted">This demo uses your existing Dear &amp; Daily customer session. Sign in there first, then return to this dashboard.</p><a className="mt-3 inline-flex min-h-[44px] items-center font-medium text-gold-strong underline" href="http://localhost:3000/login">Go to Dear &amp; Daily sign in</a></Card>
        : showSignIn
          ? (
            <div id="signin" className="space-y-3">
              <button type="button" onClick={() => setShowSignIn(false)} className="text-sm font-medium text-muted hover:text-fg">← About Pay with ARAF</button>
              <SignIn initialError={error} onDemoSignedIn={enterDemo} />
            </div>
          )
          : <Welcome onStart={() => { setShowSignIn(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }} />)}
      {state === 'ready' && profile && terms && <TermsConsent terms={terms} onAccepted={() => setTerms(null)} />}
    </div>
  );
}

type Api = ReturnType<typeof createApiClient>;

function useData<T>(api: Api, path: string, sample?: T) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const demoSample = useSampleMode() && sample !== undefined;
  useEffect(() => {
    if (demoSample) return; // sample mode shows clearly labelled sample data, not an API call
    api.get<T>(path).then(setData).catch(setErr);
  }, [api, path, demoSample]);
  return demoSample ? { data: sample, err: null } : { data, err };
}

function useSample() {
  return useMemo(() => sampleData(), []);
}

function Loading({ data, err, children }: { data: unknown; err: unknown; children: ReactNode }) {
  if (err) return <Alert tone="danger" title="We could not load this">Please refresh and try again.</Alert>;
  if (!data) return <Skeleton className="h-32 w-full" />;
  return <>{children}</>;
}

function SignIn({ initialError, onDemoSignedIn }: { initialError: unknown; onDemoSignedIn: (s: DemoSession) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(initialError);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('error');
    if (code) {
      const message = code === 'dd_sso_not_configured'
        ? 'Dear & Daily sign-in is not configured for this environment.'
        : code === 'link_required'
          ? 'This email is already attached to an ARAF account. Account linking must be completed securely before sign-in.'
          : 'Dear & Daily sign-in could not be completed. Please try again.';
      setErr(new Error(message));
    }
  }, []);

  const continueWithDearDaily = () => {
    setBusy(true);
    setErr(null);
    window.location.assign('/api/customer/auth/dear-daily/start?return_to=%2Faccount');
  };

  return (
    <Card title="Sign in with Dear &amp; Daily">
      <div className="space-y-4">
        <p className="text-sm text-muted">
          Use the same email address and password you already use on Dear &amp; Daily. We’ll verify your account there
          and securely sign you in to Pay with ARAF.
        </p>
        {err ? <Alert tone="danger" title="Sign-in could not be completed">Please try again. If the problem continues, contact support.</Alert> : null}
        <Button type="button" size="lg" block loading={busy} disabled={busy} onClick={continueWithDearDaily}>
          Continue with Dear &amp; Daily
        </Button>
        <p className="text-center text-xs text-muted">
          Your Dear &amp; Daily password is never shared with or stored by Pay with ARAF.
        </p>
        {DEMO_AUTHENTICATOR_LOGIN && (
          <>
            <div className="flex items-center gap-3 pt-2 text-xs text-muted" aria-hidden="true">
              <span className="h-px flex-1 bg-border" />or use email + Google Authenticator (demo)<span className="h-px flex-1 bg-border" />
            </div>
            <DemoAuthenticator onSignedIn={onDemoSignedIn} />
          </>
        )}
      </div>
    </Card>
  );
}

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

function ProgressRing({ percent, size = 88 }: { percent: number; size?: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => { const t = setTimeout(() => setShown(Math.max(0, Math.min(100, percent))), 60); return () => clearTimeout(t); }, [percent]);
  const r = size / 2 - 7;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Profile ${percent}% complete`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="7" />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--color-gold))" strokeWidth="7" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - shown / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} style={{ transition: 'stroke-dashoffset 900ms ease-out' }} />
      <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="fill-current text-sm font-semibold">{percent}%</text>
    </svg>
  );
}

function StatTile({ label: name, value, hint, onClick, accent }: { label: string; value: ReactNode; hint?: ReactNode; onClick?: () => void; accent?: boolean }) {
  return (
    <button type="button" onClick={onClick}
      className="group rounded-lg border border-border bg-surface px-4 py-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-gold/60 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold">
      <p className="flex items-center justify-between text-xs font-medium uppercase tracking-wide text-subtle">
        {name}<span className="text-gold opacity-0 transition group-hover:opacity-100" aria-hidden="true">→</span>
      </p>
      <p className={cn('mt-2 text-2xl font-semibold tabular-nums tracking-tight', accent ? 'text-gold-strong' : 'text-fg')}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </button>
  );
}

function sumKobo(values: Array<number | null>): number {
  return values.reduce<number>((t, v) => t + (v ?? 0), 0);
}

function Home({ api, profile, go, kyc, openKyc }: { api: Api; profile: Profile; go: (t: Tab) => void; kyc: DemoKyc | null; openKyc: () => void }) {
  const sample = useSample();
  const sampleMode = useSampleMode();
  const apps = useData<{ applications: Application[] }>(api, '/api/customer/applications', { applications: sample.applications });
  const fin = useData<{ financing: Facility[] }>(api, '/api/customer/financing', { financing: sample.financing });
  const [range, setRange] = useState<'30' | '90' | 'all'>('all');
  const all = apps.data?.applications ?? [];
  const cutoff = range === 'all' ? 0 : Date.now() - Number(range) * 86_400_000;
  const inRange = all.filter((a) => new Date(a.applied_at).getTime() >= cutoff);
  const pending = all.filter((a) => a.status.tone === 'action' || a.resumable);
  const progress = inRange.filter((a) => groupOf(a) === 'progress');
  const approved = inRange.filter((a) => groupOf(a) === 'approved');
  const latest = [...all].sort((a, b) => b.applied_at.localeCompare(a.applied_at))[0];
  const next = fin.data?.financing.flatMap((f) => f.schedule.filter((s) => new Date(s.due_date) >= new Date()).slice(0, 1).map((s) => ({ ...s, ref: f.application_reference }))).sort((a, b) => a.due_date.localeCompare(b.due_date))[0];

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-lg bg-sidebar p-6 text-white sm:p-8">
        <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-gold/25 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-28 left-1/3 h-64 w-64 rounded-full bg-gold/10 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-6">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-gold">{greeting()}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">{[profile.first_name, profile.last_name].filter(Boolean).join(' ')} 👋</h1>
            <p className="mt-2 text-sm text-sidebar-fg/80">
              {DD_DEMO ? 'Dear & Daily customer ID' : 'Your ARAF ID'}: <span className="font-mono text-white">{profile.customer_id ?? '—'}</span>
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <button type="button" onClick={() => go('applications')} className="min-h-[40px] rounded-md bg-gold px-4 text-sm font-semibold text-ink transition hover:brightness-110">Track my applications</button>
              <button type="button" onClick={() => go('financing')} className="min-h-[40px] rounded-md border border-white/20 px-4 text-sm font-medium text-white transition hover:bg-white/10">Repayments</button>
              <button type="button" onClick={() => go('support')} className="min-h-[40px] rounded-md border border-white/20 px-4 text-sm font-medium text-white transition hover:bg-white/10">Get help</button>
            </div>
          </div>
          <button type="button" onClick={() => go('profile')} className="flex items-center gap-3 rounded-lg bg-white/5 p-3 text-left transition hover:bg-white/10">
            <ProgressRing percent={profile.profile_completion_percent} />
            <span className="text-sm"><span className="block font-semibold">Your profile</span><span className="text-sidebar-fg/80">{profile.profile_completion_percent >= 100 ? 'All set' : 'Tap to review'}</span></span>
          </button>
        </div>
      </section>

      {!kyc && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gold/50 bg-gold-soft/40 px-4 py-3">
          <p className="text-sm text-fg"><span className="font-semibold">Complete your profile</span> — add your BVN, date of birth and a utility bill to speed up your next application.</p>
          <Button size="sm" variant="gold" onClick={openKyc}>Add details</Button>
        </div>
      )}

      <Loading data={apps.data && fin.data} err={apps.err || fin.err}>
        {profile.financing_identity_pending && !sampleMode && (
          <Alert tone="info" title="Your ARAF account is ready">
            Your financing applications and purchases will appear here after you start an order and complete the separate identity checks. BVN is not used to sign in.
          </Alert>
        )}
        {pending.length > 0 && (
          <Alert tone="warning" title="Needs your attention" action={<Button size="sm" variant="secondary" onClick={() => go('applications')}>Open</Button>}>
            {pending.map((a) => `${a.reference} (${a.merchant ?? 'merchant'}): ${a.status.label}`).join(' · ')}
          </Alert>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-subtle">Your activity{sampleMode ? ' · sample' : ''}</p>
          <Segmented label="Date range" value={range} onChange={setRange} options={[['30', 'Last 30 days'], ['90', 'Last 90 days'], ['all', 'All time']]} />
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Applications" value={inRange.length} hint={`${formatNaira(sumKobo(inRange.map((a) => a.requested_amount)), { noKobo: true })} requested`} onClick={() => go('applications')} />
          <StatTile label="In progress" value={progress.length} hint="Waiting on you or the Bank" onClick={() => go('applications')} />
          <StatTile label="Approved" value={approved.length} hint="Financing approved by the Bank" accent onClick={() => go('financing')} />
          <StatTile label="Next repayment" value={next && next.amount !== null ? formatNaira(next.amount, { noKobo: true }) : '—'} hint={next ? `Due ${formatDate(next.due_date)}` : 'Nothing due'} onClick={() => go('financing')} />
        </div>

        <div className="grid gap-4 lg:grid-cols-5">
          <div className="lg:col-span-3"><ActivityChart applications={all} /></div>
          <div className="lg:col-span-2">
            <Card title="Latest application" action={latest && <Badge tone={TONE[latest.status.tone] ?? 'neutral'}>{simpleStatus(latest.status)}</Badge>}>
              {latest ? (
                <>
                  <p className="font-medium text-fg">{latest.merchant ?? 'Merchant'} · {latest.product ?? 'Purchase'}</p>
                  <p className="text-xs text-muted"><span className="font-mono">{latest.reference}</span> · {latest.requested_amount !== null ? formatNaira(latest.requested_amount) : '—'}</p>
                  <ol className="mt-4 space-y-0">
                    {simpleTimeline(latest.timeline).map((t, i, list) => {
                      const last = i === list.length - 1;
                      return (
                        <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
                          {!last && <span aria-hidden="true" className="absolute left-[7px] top-4 h-full w-px bg-border" />}
                          <span aria-hidden="true" className={cn('relative mt-1 h-[15px] w-[15px] shrink-0 rounded-full border-2', last ? 'border-gold bg-gold shadow-[0_0_0_4px_rgb(var(--color-gold)/0.2)]' : 'border-gold/60 bg-surface')} />
                          <span className="text-sm"><span className={cn('block', last ? 'font-semibold text-fg' : 'text-muted')}>{t.label}</span><span className="text-xs text-subtle">{formatDateTime(t.at)}</span></span>
                        </li>
                      );
                    })}
                  </ol>
                  <p className="mt-3 text-sm text-muted">{latest.status.description}</p>
                </>
              ) : <Empty>No applications yet. Choose Pay with ARAF at a participating store to start one.</Empty>}
            </Card>
          </div>
        </div>

        <RepaymentsCard facilities={fin.data?.financing ?? []} go={go} />
        <RecentApplications applications={all} go={go} />

        {sampleMode && (
          <Card title="Payment methods (sample)">
            <ul className="space-y-2 text-sm">
              {SAMPLE_PAYMENT_METHODS.map((m) => (
                <li key={m.label} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-fg">{m.label}</span>
                  <span className="text-xs text-muted">{m.detail}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </Loading>
    </div>
  );
}

/** Applications per month over the last six months; toggle count/value; hover or focus a bar for details. */
function ActivityChart({ applications }: { applications: Application[] }) {
  const [metric, setMetric] = useState<'count' | 'value'>('count');
  const [active, setActive] = useState<number | null>(null);
  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 6 }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 5 + i, 1);
      const inMonth = applications.filter((a) => { const t = new Date(a.applied_at); return t.getFullYear() === d.getFullYear() && t.getMonth() === d.getMonth(); });
      return { label: d.toLocaleDateString('en-NG', { month: 'short' }), full: d.toLocaleDateString('en-NG', { month: 'long', year: 'numeric' }), count: inMonth.length, value: sumKobo(inMonth.map((a) => a.requested_amount)) };
    });
  }, [applications]);
  const values = months.map((m) => (metric === 'count' ? m.count : m.value));
  const max = Math.max(1, ...values);
  const shown = active ?? months.length - 1;
  const describe = (i: number) => `${months[i].full}: ${months[i].count} application${months[i].count === 1 ? '' : 's'} · ${formatNaira(months[i].value, { noKobo: true })}`;
  return (
    <Card title="Your activity" action={<Segmented label="Chart metric" value={metric} onChange={setMetric} options={[['count', 'Applications'], ['value', 'Value']]} />}>
      <p className="-mt-2 mb-4 text-xs text-muted">Last 6 months</p>
      <div className="flex h-40 items-end gap-2 sm:gap-3" onMouseLeave={() => setActive(null)}>
        {months.map((m, i) => {
          const v = values[i];
          return (
            <button key={m.full} type="button" aria-label={describe(i)} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)}
              className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5 focus-visible:outline-none">
              <span className={cn('text-2xs tabular-nums transition-opacity', shown === i ? 'text-fg opacity-100' : 'opacity-0')}>
                {metric === 'count' ? v : formatNaira(v, { noKobo: true })}
              </span>
              <span className={cn('w-full rounded-t-md transition-all duration-500', v ? 'bg-gold' : 'bg-surface-2', shown === i ? 'opacity-100 ring-2 ring-gold/30' : 'opacity-70 group-hover:opacity-100')}
                style={{ height: `${Math.max(4, (v / max) * 100)}%` }} />
              <span className={cn('text-xs', shown === i ? 'font-semibold text-fg' : 'text-muted')}>{m.label}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-4 rounded-md bg-surface-2 px-3 py-2 text-sm text-fg" aria-live="polite">{describe(shown)}</p>
    </Card>
  );
}

function RepaymentsCard({ facilities, go }: { facilities: Facility[]; go: (t: Tab) => void }) {
  return (
    <Card title="Repayments" action={facilities.length > 0 && <Button size="sm" variant="ghost" onClick={() => go('financing')}>See schedule →</Button>}>
      {!facilities.length ? <Empty>No repayments due. Nothing is owed unless you have an approved, booked facility.</Empty> : (
        <ul className="space-y-4">
          {facilities.map((f) => {
            const total = f.total_deferred_sale_price;
            const pct = f.amount_repaid !== null && total ? Math.round((f.amount_repaid / total) * 100) : null;
            const nextDue = f.schedule.find((s) => new Date(s.due_date) >= new Date());
            return (
              <li key={f.application_reference}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <span className="font-mono text-xs text-muted">{f.application_reference}</span>
                  <span className="text-muted">{f.amount_repaid === null ? 'Repaid amount not yet available' : <><span className="font-semibold text-fg">{formatNaira(f.amount_repaid)}</span> of {formatNaira(total)}</>}</span>
                </div>
                {pct !== null && (
                  <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Repaid so far">
                    <div className="h-full rounded-full bg-gold transition-all duration-700" style={{ width: `${pct}%` }} />
                  </div>
                )}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {f.schedule.map((s) => (
                    <span key={s.number} title={`${formatDate(s.due_date)} · ${s.amount !== null ? formatNaira(s.amount) : '—'}`}
                      className={cn('rounded-sm px-2 py-0.5 text-2xs font-medium', nextDue?.number === s.number ? 'bg-gold text-ink' : new Date(s.due_date) < new Date() ? 'bg-surface-2 text-subtle' : 'border border-border text-muted')}>
                      #{s.number} · {formatDate(s.due_date)}
                    </span>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function ApplicationRow({ a }: { a: Application }) {
  return (
    <details className="group rounded-lg border border-border bg-surface transition hover:border-gold/50 open:border-gold/60 open:shadow-sm">
      <summary className="flex min-h-[56px] cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3">
        <span className="min-w-0">
          <span className="block font-medium text-fg">{a.merchant ?? 'Merchant'} · {a.product ?? 'Purchase'}</span>
          <span className="text-xs text-muted"><span className="font-mono">{a.reference}</span> · {formatDate(a.applied_at)} · {a.requested_amount !== null ? formatNaira(a.requested_amount) : '—'}</span>
        </span>
        <span className="flex items-center gap-2">
          <Badge tone={TONE[a.status.tone] ?? 'neutral'}>{simpleStatus(a.status)}</Badge>
          <span aria-hidden="true" className="text-muted transition group-open:rotate-180">⌄</span>
        </span>
      </summary>
      <div className="border-t border-border px-4 py-3">
        <p className="text-sm text-muted">{a.status.description}</p>
        <ol className="mt-3 space-y-1 border-l-2 border-gold/40 pl-3 text-sm">{simpleTimeline(a.timeline).map((t, i) => <li key={i} className="text-muted"><span className="text-fg">{t.label}</span> · {formatDateTime(t.at)}</li>)}</ol>
      </div>
    </details>
  );
}

function FilterChips({ value, onChange, applications }: { value: Group; onChange: (g: Group) => void; applications: Application[] }) {
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Filter applications">
      {GROUPS.map(([id, text]) => {
        const count = id === 'all' ? applications.length : applications.filter((a) => groupOf(a) === id).length;
        return (
          <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => onChange(id)}
            className={cn('min-h-[36px] rounded-full border px-3 text-sm transition', value === id ? 'border-gold bg-gold-soft font-semibold text-fg' : 'border-border text-muted hover:border-gold/50 hover:text-fg')}>
            {text} <span className="ml-1 tabular-nums text-subtle">{count}</span>
          </button>
        );
      })}
    </div>
  );
}

function RecentApplications({ applications, go }: { applications: Application[]; go: (t: Tab) => void }) {
  const [group, setGroup] = useState<Group>('all');
  const list = applications.filter((a) => group === 'all' || groupOf(a) === group).slice(0, 4);
  return (
    <Card title="Recent applications" action={<Button size="sm" variant="ghost" onClick={() => go('applications')}>View all →</Button>}>
      <div className="mb-3"><FilterChips value={group} onChange={setGroup} applications={applications} /></div>
      {list.length ? <div className="space-y-2">{list.map((a) => <ApplicationRow key={a.reference} a={a} />)}</div> : <Empty>Nothing here yet.</Empty>}
    </Card>
  );
}

function Applications({ api }: { api: Api }) {
  const sample = useSample();
  const { data, err } = useData<{ applications: Application[] }>(api, '/api/customer/applications', { applications: sample.applications });
  const [group, setGroup] = useState<Group>('all');
  const [q, setQ] = useState('');
  const all = data?.applications ?? [];
  const needle = q.trim().toLowerCase();
  const list = all.filter((a) => (group === 'all' || groupOf(a) === group) && (!needle || [a.reference, a.merchant, a.product].some((s) => s?.toLowerCase().includes(needle))));
  return (
    <>
      <Heading eyebrow="My account" title="Applications">Every Pay with ARAF application you’ve started, at any store. Tap one to see its timeline.</Heading>
      <Loading data={data} err={err}>
        {!all.length ? <Empty>You haven’t made any applications yet.</Empty> : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <FilterChips value={group} onChange={setGroup} applications={all} />
              <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search reference, store or item" aria-label="Search applications"
                className="h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm sm:w-72 focus:outline-none focus:ring-2 focus:ring-focus" />
            </div>
            {list.length ? <div className="space-y-2">{list.map((a) => <ApplicationRow key={a.reference} a={a} />)}</div> : <Empty>No applications match.</Empty>}
          </div>
        )}
      </Loading>
    </>
  );
}

function Financing({ api }: { api: Api }) {
  const sample = useSample();
  const { data, err } = useData<{ financing: Facility[] }>(api, '/api/customer/financing', { financing: sample.financing });
  return (
    <>
      <Heading eyebrow="My account" title="My Financing">Approved financing and its repayment schedule, exactly as the Bank records it.</Heading>
      <Loading data={data} err={err}>
        {data && !data.financing.length ? <Empty>You have no approved financing yet.</Empty> : (
          <div className="space-y-4">
            {data?.financing.map((f) => {
              const nextDue = f.schedule.find((s) => new Date(s.due_date) >= new Date());
              const pct = f.amount_repaid !== null && f.total_deferred_sale_price ? Math.round((f.amount_repaid / f.total_deferred_sale_price) * 100) : null;
              return (
                <Card key={f.application_reference} title={<>Financing <span className="font-mono text-sm text-muted">{f.application_reference}</span></>} action={<Badge tone="gold">{label(f.facility_status)}</Badge>}>
                  {pct !== null && (
                    <div className="mb-4">
                      <div className="mb-1 flex justify-between text-xs text-muted"><span>Repaid so far</span><span className="tabular-nums">{pct}%</span></div>
                      <div className="h-2.5 overflow-hidden rounded-full bg-surface-2"><div className="h-full rounded-full bg-gold transition-all duration-700" style={{ width: `${pct}%` }} /></div>
                    </div>
                  )}
                  <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
                    <dt className="text-muted">Original financing amount</dt><dd className="text-right tabular-nums text-fg">{f.financing_amount !== null ? formatNaira(f.financing_amount) : '—'}</dd>
                    <dt className="text-muted">Agreed profit</dt><dd className="text-right tabular-nums text-fg">{f.agreed_profit !== null ? formatNaira(f.agreed_profit) : '—'}</dd>
                    <dt className="text-muted">Total deferred sale price</dt><dd className="text-right tabular-nums text-fg">{f.total_deferred_sale_price !== null ? formatNaira(f.total_deferred_sale_price) : '—'}</dd>
                    <dt className="text-muted">Amount repaid / outstanding</dt><dd className="text-right text-fg">{f.amount_repaid === null ? 'Not yet available' : `${formatNaira(f.amount_repaid)} / ${formatNaira(f.outstanding_amount ?? 0)}`}</dd>
                  </dl>
                  <h3 className="mt-5 text-sm font-semibold text-fg">Repayment schedule ({f.tenor_months} instalments)</h3>
                  <table className="mt-2 w-full text-sm"><tbody>{f.schedule.map((s) => {
                    const isNext = nextDue?.number === s.number;
                    const past = new Date(s.due_date) < new Date();
                    return (
                      <tr key={s.number} className={cn('border-t border-border', isNext && 'bg-gold-soft/50')}>
                        <td className="py-2 pl-2 text-muted">{s.number}</td>
                        <td className={cn(past ? 'text-subtle' : 'text-fg')}>{formatDate(s.due_date)}{isNext && <span className="ml-2 rounded-sm bg-gold px-1.5 py-0.5 text-2xs font-semibold text-ink">Next</span>}</td>
                        <td className="pr-2 text-right tabular-nums text-fg">{s.amount !== null ? formatNaira(s.amount) : '—'}</td>
                      </tr>
                    );
                  })}</tbody></table>
                </Card>
              );
            })}
          </div>
        )}
      </Loading>
    </>
  );
}

function Purchases({ api }: { api: Api }) {
  const sample = useSample();
  const sampleMode = useSampleMode();
  const { data, err } = useData<{ purchases: Purchase[] }>(api, '/api/customer/purchases', { purchases: sample.purchases });
  return (
    <>
      <Heading eyebrow="My account" title="Purchases">What you bought with Pay with ARAF and where each order is.</Heading>
      <Loading data={data} err={err}>
        {data && !data.purchases.length ? <Empty>No purchases financed through Pay with ARAF yet.</Empty> : (
          <ul className="space-y-3">
            {data?.purchases.map((p) => {
              const steps: Array<[string, string | null, boolean]> = [
                ['Vendor payment', p.vendor_payment_status ? label(p.vendor_payment_status) : 'Not yet', !!p.vendor_payment_status && /confirm|paid|success/i.test(p.vendor_payment_status)],
                ['Goods release', p.goods_release_status ? label(p.goods_release_status) : 'Not yet', !!p.goods_release_status && /authori|release/i.test(p.goods_release_status)],
                ['Dispatch', p.dispatch_status ? 'Dispatched' : 'Not yet', !!p.dispatch_status],
                ['Delivery', p.delivery_status ? 'Delivered' : 'Not yet', !!p.delivery_status],
              ];
              return (
                <li key={p.application_reference}>
                  <Card>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium text-fg">{p.merchant} · {p.product}</p>
                        <p className="text-xs text-muted">Order <span className="font-mono">{p.order_reference}</span> · {p.purchase_amount !== null ? formatNaira(p.purchase_amount) : '—'}{sampleMode && <span className="ml-2 rounded border border-border px-1.5 py-0.5">Sample transaction</span>}</p>
                      </div>
                    </div>
                    <ol className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {steps.map(([name, state, done]) => (
                        <li key={name} className={cn('rounded-md border px-3 py-2 text-sm', done ? 'border-gold/50 bg-gold-soft/50' : 'border-border')}>
                          <span className={cn('block text-xs font-medium', done ? 'text-gold-strong' : 'text-subtle')}>{done ? '✓ ' : ''}{name}</span>
                          <span className="text-fg">{state}</span>
                        </li>
                      ))}
                    </ol>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </Loading>
    </>
  );
}

function DocumentsTab({ api }: { api: Api }) {
  const sample = useSample();
  const { data, err } = useData<Documents>(api, '/api/customer/documents', sample.documents);
  const none = data && !data.acknowledgements.length && !data.accepted_offers.length && !data.financing_documents.length;
  return (
    <>
      <Heading eyebrow="Records" title="Documents">Your acknowledgements, offers and financing agreements.</Heading>
      <Loading data={data} err={err}>
        {none ? <Empty>Your acknowledgements, offers and agreements will appear here.</Empty> : (
          <div className="space-y-4">
            <Card title="Acceptance acknowledgements">
              <ul className="space-y-2 text-sm">{data?.acknowledgements.map((a) => <li key={a.acceptance_reference} className="text-muted"><span className="font-mono text-fg">{a.acceptance_reference}</span> · {a.type === 'REGISTRATION' ? 'ARAF registration' : 'Application sign-off'}{a.application_reference ? ` · ${a.application_reference}` : ''} · {formatDateTime(a.accepted_at)}{a.type !== 'REGISTRATION' && a.application_reference && <> · <a className="font-medium text-gold-strong underline" href={`/api/customer/applications/${encodeURIComponent(a.application_reference)}/acknowledgement.pdf`}>Download</a></>}</li>)}</ul>
            </Card>
            {!!data?.financing_documents.length && <Card title="Financing documents"><ul className="space-y-1 text-sm text-muted">{data.financing_documents.map((d) => <li key={d.id}>{label(d.type)} · {d.application_reference} · {d.signed_at ? `Signed ${formatDate(d.signed_at)}` : 'Awaiting signature'}</li>)}</ul></Card>}
          </div>
        )}
      </Loading>
    </>
  );
}

function ProfileTab({ profile, demo, kyc, kycAccount, openKyc }: { profile: Profile; demo: boolean; kyc: DemoKyc | null; kycAccount: string | null; openKyc: () => void }) {
  return (
    <div className="space-y-4">
      <Heading eyebrow="Settings" title="Profile" />
      <IdentityCard kyc={kyc} account={kycAccount} openKyc={openKyc} />
      {DD_DEMO && !demo && <Alert tone="info" title="Live Dear & Daily profile">Your name, email and phone come from your signed-in Dear &amp; Daily customer profile. BVN and bank details are intentionally not shown in this demo.</Alert>}
      {demo && <Alert tone="gold" title="Demo account">This account exists only in this browser. It was created with your email and Google Authenticator; nothing here is a real ARAF record.</Alert>}
      <Card title="Your details">
        <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted">Name</dt><dd className="text-right text-fg">{profile.first_name} {profile.last_name}</dd>
          {profile.bvn && <><dt className="text-muted">BVN</dt><dd className="text-right font-mono text-fg">{profile.bvn}</dd></>}
          <dt className="text-muted">{profile.bvn ? 'Phone linked to BVN' : 'Phone'}</dt><dd className="text-right text-fg">{profile.phone ?? '—'}</dd>
          <dt className="text-muted">Email</dt><dd className="text-right text-fg">{profile.email ?? '—'}</dd>
          <dt className="text-muted">Member since</dt><dd className="text-right text-fg">{profile.registered_at ? formatDate(profile.registered_at) : '—'}</dd>
        </dl>
        <p className="mt-3 text-xs text-muted">{demo ? 'Demo details can’t be edited.' : DD_DEMO ? 'These contact details come from Dear & Daily and can only be changed there.' : 'Identity details come from your BVN record and can’t be edited here. To change your contact details, please contact support.'}</p>
      </Card>
      <Card title="Alternative Bank accounts">
        {profile.altbank_accounts.length ? <ul className="space-y-1 text-sm text-muted">{profile.altbank_accounts.map((a) => <li key={a.account_number}>{a.account_name} · <span className="font-mono">{a.account_number}</span> · {a.product}</li>)}</ul> : <Empty>No verified Alternative Bank account linked yet. You’ll be guided to verify or open one when an application needs it.</Empty>}
      </Card>
      <Card title="Security">
        <p className="text-sm text-muted">{demo
          ? 'Demo sign-in uses your email and the 6-digit code from Google Authenticator. It is kept in this browser only.'
          : 'Sign in with your existing Dear & Daily email address and password. Pay with ARAF verifies your identity through Dear & Daily and never stores your Dear & Daily password. BVN is used only for identity checks when you apply for financing.'}</p>
      </Card>
    </div>
  );
}

function Support() {
  const faqs: Array<[string, string]> = [
    ['Where is my application?', 'Open Applications and tap it to see each step and when it happened.'],
    ['When is my next repayment?', 'Home shows the next amount and date; My Financing has the full schedule.'],
    ['Why was I not approved?', 'The Bank doesn’t share credit reasons. You can apply again for a different purchase.'],
  ];
  return (
    <div className="space-y-4">
      <Heading eyebrow="Settings" title="Help and support" />
      <Card title="Common questions">
        <div className="space-y-2">
          {faqs.map(([q, a]) => (
            <details key={q} className="group rounded-md border border-border px-4 py-2 open:border-gold/50">
              <summary className="flex min-h-[40px] cursor-pointer list-none items-center justify-between text-sm font-medium text-fg">{q}<span aria-hidden="true" className="text-muted transition group-open:rotate-45">+</span></summary>
              <p className="pb-2 text-sm text-muted">{a}</p>
            </details>
          ))}
        </div>
      </Card>
      <Card title="Contact">
        <p className="text-sm text-muted">For questions about an application or financing, quote your application reference (it starts with “ARAF-”) when you contact The Alternative Bank through its official channels. Complaint submission and tracking in the dashboard is a planned follow-up; until then, complaints are handled through the Bank’s existing channels.</p>
      </Card>
    </div>
  );
}

export default function AccountPage() {
  return (
    <Suspense fallback={<Skeleton className="m-4 h-48" />}>
      <Account />
    </Suspense>
  );
}
