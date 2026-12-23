import { NextResponse } from 'next/server';
import { getDdDemoProfile } from '@/lib/dd-demo-profile';

/**
 * Local management demo: the signed-in customer's own profile, read from Dear & Daily server-side.
 * Identity is derived only from the validated D&D session; this route takes no id/email/UUID parameters.
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  const profile = await getDdDemoProfile();
  const headers = { 'Cache-Control': 'no-store, private' };
  if (!profile) return NextResponse.json({ authenticated: false }, { status: 401, headers });
  return NextResponse.json({ authenticated: true, profile }, { headers });
}
