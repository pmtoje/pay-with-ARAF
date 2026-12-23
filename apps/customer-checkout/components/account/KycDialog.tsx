'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Dialog, Field, Input } from '@araf/ui';
import { maskBvn, maxDob, saveKyc, validateBill, validateBvn, validateDob, type DemoKyc } from '@/lib/demo-kyc';

/**
 * Pop-up that collects BVN, date of birth and an optional utility bill for the demo dashboard.
 * Saved in this browser only (lib/demo-kyc.ts); the full BVN is never kept.
 */
export function KycDialog({ open, account, existing, onClose, onSaved }: {
  open: boolean;
  account: string;
  existing: DemoKyc | null;
  onClose: () => void;
  onSaved: (k: DemoKyc) => void;
}) {
  const [bvn, setBvn] = useState('');
  const [dob, setDob] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [keepBill, setKeepBill] = useState(true);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setBvn(''); setDob(existing?.dob ?? ''); setFile(null); setKeepBill(true); setTouched(false); setSaveErr(null);
    if (fileRef.current) fileRef.current.value = '';
  }, [open, existing]);

  const bvnErr = validateBvn(bvn);
  const dobErr = validateDob(dob);
  const billErr = validateBill(file);

  const submit = async () => {
    setTouched(true);
    if (bvnErr || dobErr || billErr) return;
    setBusy(true); setSaveErr(null);
    try {
      const saved = await saveKyc(account, { bvn, dob, bill: file, keepBill });
      setBvn('');
      onSaved(saved);
    } catch {
      setSaveErr('We could not save this in your browser. Check that storage is allowed for this site and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={existing ? 'Update your identity details' : 'Complete your profile'}
      description="Add your BVN, date of birth and, if you have one, a recent utility bill. This speeds up your next Pay with ARAF application."
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>{existing ? 'Cancel' : 'Later'}</Button>
          <Button onClick={() => void submit()} loading={busy} disabled={busy}>Save to my profile</Button>
        </>
      )}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        <Alert tone="gold" title="Demo — please use test values">
          Saved only in this browser. We keep just the last 4 digits of your BVN, so it shows masked on your profile.
        </Alert>
        <Field label="BVN (Bank Verification Number)" required hint={existing ? `Saved: ${maskBvn(existing.bvnLast4)} — enter it again to update.` : '11 digits. Dial *565*0# to check yours.'} error={touched ? bvnErr ?? undefined : undefined}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} aria-describedby={describedBy} aria-invalid={invalid || undefined} inputMode="numeric" autoComplete="off" spellCheck={false}
              maxLength={11} placeholder="e.g. 22212345678" value={bvn} onChange={(e) => setBvn(e.target.value.replace(/\D/g, '').slice(0, 11))} />
          )}
        </Field>
        <Field label="Date of birth" required hint="You must be 18 or older." error={touched ? dobErr ?? undefined : undefined}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="date" aria-describedby={describedBy} aria-invalid={invalid || undefined} autoComplete="bday" max={maxDob()} value={dob} onChange={(e) => setDob(e.target.value)} />
          )}
        </Field>
        <Field label="Utility bill (optional)" hint="Electricity, water or waste bill from the last 3 months. PDF, JPG or PNG, up to 2 MB." error={billErr ?? undefined}>
          {({ id, describedBy, invalid }) => (
            <div className="space-y-2">
              {existing?.bill && !file && keepBill && (
                <p className="flex flex-wrap items-center gap-2 text-sm text-fg">
                  <span className="truncate">📄 {existing.bill.name}</span>
                  <button type="button" className="text-xs font-medium text-danger underline" onClick={() => setKeepBill(false)}>Remove</button>
                </p>
              )}
              <input ref={fileRef} id={id} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" aria-describedby={describedBy} aria-invalid={invalid || undefined}
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="block w-full cursor-pointer rounded-md border border-dashed border-border-strong bg-surface-2 p-3 text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-ink file:px-3 file:py-2 file:text-sm file:font-medium file:text-ink-contrast hover:border-gold" />
            </div>
          )}
        </Field>
        {saveErr && <Alert tone="danger" title="Not saved">{saveErr}</Alert>}
      </form>
    </Dialog>
  );
}
