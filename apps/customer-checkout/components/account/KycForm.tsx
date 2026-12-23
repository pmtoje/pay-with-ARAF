'use client';

import { useRef, useState } from 'react';
import { Alert, Button, Field, Input } from '@araf/ui';
import { maxDob, saveKyc, validateBill, validateBvn, validateDob, type DemoKyc } from '@/lib/demo-kyc';

/**
 * BVN, date of birth and optional utility bill as a page step (the panel journey). Same rules and storage as the
 * account pop-up (KycDialog): browser-only demo record, only the last 4 BVN digits kept, never in a URL or log.
 */
export function KycForm({ account, onSaved, onSkip }: { account: string; onSaved: (k: DemoKyc) => void; onSkip?: () => void }) {
  const [bvn, setBvn] = useState('');
  const [dob, setDob] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const bvnErr = validateBvn(bvn);
  const dobErr = validateDob(dob);
  const billErr = validateBill(file);

  const submit = async () => {
    setTouched(true);
    if (bvnErr || dobErr || billErr) return;
    setBusy(true); setSaveErr(null);
    try {
      const saved = await saveKyc(account, { bvn, dob, bill: file, keepBill: false });
      setBvn('');
      onSaved(saved);
    } catch {
      setSaveErr('We could not save this in your browser. Check that storage is allowed for this site and try again.');
      setBusy(false);
    }
  };

  return (
    <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Alert tone="gold" title="Demo — please use test values">
        Saved only in this browser. We keep just the last 4 digits of your BVN.
      </Alert>
      <Field label="BVN (Bank Verification Number)" required hint="11 digits. Dial *565*0# to check yours." error={touched ? bvnErr ?? undefined : undefined}>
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
          <input ref={fileRef} id={id} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" aria-describedby={describedBy} aria-invalid={invalid || undefined}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="block w-full cursor-pointer rounded-md border border-dashed border-border-strong bg-surface-2 p-3 text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-ink file:px-3 file:py-2 file:text-sm file:font-medium file:text-ink-contrast hover:border-gold" />
        )}
      </Field>
      {saveErr && <Alert tone="danger" title="Not saved">{saveErr}</Alert>}
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Button type="submit" loading={busy} disabled={busy}>Save and continue</Button>
        {onSkip && <Button type="button" variant="ghost" onClick={onSkip} disabled={busy}>Skip for now</Button>}
      </div>
    </form>
  );
}
