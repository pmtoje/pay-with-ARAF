'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Inactivity sign-out for the customer dashboard. The clock restarts on any click, key, scroll or touch, and is
 * shared by every open tab of this site (localStorage + storage events), so activity in one tab keeps the others
 * signed in and a sign-out in one tab signs out the rest.
 */
export const IDLE_TIMEOUT_MS = 4 * 60_000;
export const IDLE_WARNING_MS = 60_000;

const LAST_KEY = 'araf-checkout-last-activity-v1';
const SIGNOUT_KEY = 'araf-checkout-signout-v1';
const EVENTS = ['mousedown', 'keydown', 'scroll', 'touchstart', 'wheel', 'mousemove'] as const;

function readLast(): number | null {
  try { const v = Number(localStorage.getItem(LAST_KEY)); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; }
}

export function touchActivity(now = Date.now()): void {
  try { localStorage.setItem(LAST_KEY, String(now)); } catch { /* storage unavailable */ }
}

/** True when the last recorded activity is older than the timeout (e.g. after a reload or reopening the tab). */
export function idleExpired(now = Date.now()): boolean {
  const last = readLast();
  return last !== null && now - last >= IDLE_TIMEOUT_MS;
}

/** Tell other open tabs to sign out too. */
export function broadcastSignOut(): void {
  try { localStorage.setItem(SIGNOUT_KEY, String(Date.now())); localStorage.removeItem(LAST_KEY); } catch { /* storage unavailable */ }
}

export function useIdleSignOut({ enabled, onTimeout, onRemoteSignOut }: { enabled: boolean; onTimeout: () => void; onRemoteSignOut: () => void }) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const warning = useRef(false);
  const lastWrite = useRef(0);
  const timeoutRef = useRef(onTimeout);
  const remoteRef = useRef(onRemoteSignOut);
  timeoutRef.current = onTimeout;
  remoteRef.current = onRemoteSignOut;

  const stay = useCallback(() => {
    warning.current = false;
    lastWrite.current = Date.now();
    touchActivity();
    setSecondsLeft(null);
  }, []);

  useEffect(() => {
    if (!enabled) { warning.current = false; setSecondsLeft(null); return; }
    touchActivity();
    lastWrite.current = Date.now();

    const onActivity = () => {
      if (warning.current) return; // once warned, only "Stay signed in" keeps the session
      const now = Date.now();
      if (now - lastWrite.current < 5_000) return;
      lastWrite.current = now;
      touchActivity(now);
    };
    const tick = () => {
      const last = readLast() ?? Date.now();
      const left = last + IDLE_TIMEOUT_MS - Date.now();
      if (left <= 0) { warning.current = false; setSecondsLeft(null); timeoutRef.current(); return; }
      if (left <= IDLE_WARNING_MS) { warning.current = true; setSecondsLeft(Math.ceil(left / 1000)); }
      else if (warning.current) { warning.current = false; setSecondsLeft(null); } // another tab kept the session alive
    };
    const onStorage = (e: StorageEvent) => { if (e.key === SIGNOUT_KEY && e.newValue) remoteRef.current(); };

    EVENTS.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', tick);
    const id = window.setInterval(tick, 1000);
    return () => {
      EVENTS.forEach((ev) => window.removeEventListener(ev, onActivity));
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', tick);
      window.clearInterval(id);
    };
  }, [enabled]);

  return { secondsLeft, stay };
}
