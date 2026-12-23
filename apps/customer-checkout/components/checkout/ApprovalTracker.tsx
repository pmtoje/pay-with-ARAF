import type { TrackerStage } from '@/lib/types';

type ShownStage = 'SUBMITTED' | 'APPROVED' | 'FAILED';

/** The three statuses customers see. The API still sends its detailed stage; it is folded in here. */
const STAGES: ReadonlyArray<{ stage: ShownStage; label: string }> = [
  { stage: 'SUBMITTED', label: 'Submitted' },
  { stage: 'APPROVED', label: 'Approved' },
  { stage: 'FAILED', label: 'Failed' },
];

/** "Yet to be approved" shows as Submitted; "Rejected" shows as Failed. */
export function shownStage(stage: TrackerStage | null): ShownStage | null {
  if (stage === 'SUBMITTED' || stage === 'PENDING_APPROVAL') return 'SUBMITTED';
  if (stage === 'APPROVED') return 'APPROVED';
  if (stage === 'REJECTED' || stage === 'FAILED') return 'FAILED';
  return null;
}

/**
 * Three-stage status tracker. The current stage is shown in green and bold; the others stay muted.
 * Approved and Failed are alternative outcomes, so only one of them is ever current.
 */
export function ApprovalTracker({ current: stage }: { current: TrackerStage | null }) {
  const current = shownStage(stage);
  return (
    <ol className="grid gap-2 sm:grid-cols-3" aria-label="Application status">
      {STAGES.map(({ stage, label }) => {
        const active = stage === current;
        return (
          <li
            key={stage}
            aria-current={active ? 'step' : undefined}
            className={
              active
                ? 'flex items-center gap-2 rounded-md border-2 border-success bg-success-soft px-3 py-2.5 text-sm font-bold text-success'
                : 'flex items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-sm font-normal text-muted'
            }
          >
            <span
              aria-hidden="true"
              className={active ? 'inline-flex h-5 w-5 flex-none items-center justify-center rounded-full bg-success text-xs text-white' : 'inline-block h-2.5 w-2.5 flex-none rounded-full border border-border-strong'}
            >
              {active ? '✓' : null}
            </span>
            <span>{label}</span>
            {active && <span className="sr-only">(current stage)</span>}
          </li>
        );
      })}
    </ol>
  );
}
