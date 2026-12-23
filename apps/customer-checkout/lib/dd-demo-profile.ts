import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

/**
 * LOCAL DEMO ONLY. Bridges the existing Dear & Daily customer session into the ARAF dashboard without creating a
 * second customer account. The customer identity is always taken from the validated D&D Supabase session cookie;
 * no customer id, UUID or email is accepted from the request, so one customer can never read another's profile.
 *
 * The D&D service-role key is read from server-only environment variables (gitignored `.env.local`) and is never
 * exposed to the browser. In production this bridge is disabled and the approved signed RS256/JWKS handoff applies.
 */
export interface DdDemoProfile {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  created_at: string | null;
  source: 'dear-daily';
}

export async function getDdDemoProfile(): Promise<DdDemoProfile | null> {
  const url = process.env.DD_SUPABASE_URL;
  const anonKey = process.env.DD_SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.DD_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anonKey || !serviceRoleKey) return null; // fail closed: never guess or fall back to a fixed account

  const cookieStore = await cookies();
  const auth = createServerClient(url, anonKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      // A read-only demo endpoint must not mutate the D&D session.
      setAll: () => {},
    },
  });
  const { data, error } = await auth.auth.getUser();
  const user = data?.user;
  if (error || !user?.id) return null;

  const admin = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const [customerResult, profileResult, orderResult] = await Promise.all([
    admin.from('customers').select('id,user_id,email,phone,full_name,created_at').eq('user_id', user.id).maybeSingle(),
    admin.from('profiles').select('id,email,phone,full_name,created_at').eq('id', user.id).maybeSingle(),
    // The demo customer has no phone on its profile; its own orders carry a real contact phone. Scoped by user_id.
    admin.from('orders').select('phone').eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const row = (customerResult.data ?? profileResult.data) as
    | { id: string; email: string | null; phone: string | null; full_name: string | null; created_at: string | null }
    | null;
  if (!row) return null;

  // Allowlist only. BVN, OTPs, password hashes, payment credentials and secrets are never selected or returned.
  return {
    id: row.id,
    name: row.full_name?.trim() || user.email?.split('@')[0] || 'Customer',
    email: row.email ?? user.email ?? '',
    phone: row.phone ?? (orderResult.data as { phone: string | null } | null)?.phone ?? null,
    created_at: row.created_at ?? null,
    source: 'dear-daily',
  };
}
