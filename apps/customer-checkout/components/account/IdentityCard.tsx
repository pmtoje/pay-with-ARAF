'use client';

import { useState } from 'react';
import { Badge, Button, formatDate, formatDateTime } from '@araf/ui';
import { maskBvn, readBill, type DemoKyc } from '@/lib/demo-kyc';

/** Profile card for the demo identity details (BVN masked, date of birth, utility bill). Shared by both dashboards. */
export function IdentityCard({ kyc, account, openKyc }: { kyc: DemoKyc | null; account: string | null; openKyc: () => void }) {
  const [billErr, setBillErr] = useState(false);
  const viewBill = async () => {
    setBillErr(false);
    try {
      const blob = account ? await readBill(account) : undefined;
      if (!blob) { setBillErr(true); return; }
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch { setBillErr(true); }
  };
  return (
    <section className="rounded-lg border border-border bg-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-fg">Identity details</h2>
        {kyc ? <Button size="sm" variant="secondary" onClick={openKyc}>Update</Button> : <Button size="sm" variant="gold" onClick={openKyc}>Add details</Button>}
      </div>
      {!kyc ? (
        <div className="rounded-md border border-dashed border-border-strong px-4 py-8 text-center text-sm text-muted">
          Add your BVN, date of birth and a utility bill so your next Pay with ARAF application is faster.
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted">BVN</dt><dd className="text-right font-mono text-fg">{maskBvn(kyc.bvnLast4)}</dd>
            <dt className="text-muted">Date of birth</dt><dd className="text-right text-fg">{formatDate(`${kyc.dob}T12:00:00`)}</dd>
            <dt className="text-muted">Utility bill</dt>
            <dd className="flex items-center justify-end gap-2 text-right text-fg">
              {kyc.bill
                ? <><span className="max-w-[12rem] truncate">{kyc.bill.name}</span><button type="button" onClick={() => void viewBill()} className="text-xs font-medium text-gold-strong underline">View</button></>
                : <button type="button" onClick={openKyc} className="text-xs font-medium text-gold-strong underline">Upload</button>}
            </dd>
            <dt className="text-muted">Saved</dt><dd className="text-right text-fg">{formatDateTime(kyc.savedAt)}</dd>
          </dl>
          {billErr && <p className="mt-2 text-xs text-danger">The bill file isn’t available in this browser any more. Please upload it again.</p>}
          <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted"><Badge tone="gold">Demo</Badge>Saved only in this browser. Only the last 4 digits of your BVN are kept.</p>
        </>
      )}
    </section>
  );
}
