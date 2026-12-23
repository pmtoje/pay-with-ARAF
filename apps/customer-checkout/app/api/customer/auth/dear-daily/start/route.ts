import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';

const COOKIE = 'araf_dd_oauth';

export async function GET(req: NextRequest) {
  const ddStart = process.env.ARAF_DD_HANDOFF_START_URL;
  const clientId = process.env.ARAF_DD_HANDOFF_CLIENT_ID;
  const callbackUrl = process.env.ARAF_DD_HANDOFF_CALLBACK_URL;
  if (!ddStart || !clientId || !callbackUrl) {
    return NextResponse.json({ error: 'SSO_NOT_CONFIGURED' }, { status: 503 });
  }

  const returnTo = req.nextUrl.searchParams.get('return_to') ?? '/account';
  const safeReturn = returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/account';
  const state = randomBytes(24).toString('base64url');
  const nonce = randomBytes(24).toString('base64url');

  const dest = new URL(ddStart);
  dest.searchParams.set('client_id', clientId);
  dest.searchParams.set('redirect_uri', callbackUrl);
  dest.searchParams.set('state', state);
  dest.searchParams.set('nonce', nonce);
  dest.searchParams.set('return_to', safeReturn);

  const res = NextResponse.redirect(dest);
  res.cookies.set(COOKIE, JSON.stringify({ state, nonce, returnTo: safeReturn }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/api/customer/auth/dear-daily',
    maxAge: 300,
  });
  return res;
}
