"use client";

import { useState } from "react";
import { Ban, CircleCheck } from "lucide-react";
import type { CancellationView } from "@/lib/contracts/governance";
import { governanceApi } from "@/lib/ui/api-governance";
import { canCancelOrg, CANCEL_ADMIN_ONLY_NOTE, CANCEL_DONE, CANCEL_FIRST_LABEL, CANCEL_INTRO, CANCEL_TITLE, CANCELLATION_STATE_WORDS, daysLeft, readOnlySummary, READ_ONLY_EXPORT_NOTE, UNDO_DONE, UNDO_LABEL } from "@/lib/ui/governance";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { useSession } from "@/components/shell/SessionProvider";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { CancelDialog } from "./CancelDialog";
import { useCancellation } from "./useCancellation";

/**
 * The cancellation page (FR-CAP-5, AC34, US15): an Admin cancels the organization in two steps (open the dialog, then type the exact phrase). A cancelled organization is read-only for
 * 30 days with export, shows the date everything is deleted, and can be undone until then. Other roles get one plain note. Every sentence is fixed text; the server checks the role and
 * the phrase again. Milestone 6.
 */

/** The state in words: an icon and a name, with its one sentence. */
export function CancellationStateChip({ state }: { state: CancellationView["state"] }) {
  const w = CANCELLATION_STATE_WORDS[state];
  return state === "ACTIVE" ? <Chip tone="success" icon={CircleCheck} label={w.label} description={w.description} /> : <Chip tone="danger" icon={Ban} label={w.label} description={w.description} />;
}

/** What the page shows once the state is read. `onChanged` receives the server's answer after a cancel or an undo. Pure of requests except those two calls. */
export function CancelBody({ view, now, onChanged }: { view: CancellationView; now: Date; onChanged: (next: CancellationView) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const readOnly = view.state === "READ_ONLY";

  async function cancel(phrase: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await governanceApi.cancel(phrase);
      setOpen(false);
      setDone(CANCEL_DONE);
      onChanged(next);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The organization could not be cancelled. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await governanceApi.undoCancel();
      setDone(UNDO_DONE);
      onChanged(next);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The cancellation could not be undone. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  const left = daysLeft(view.delete_after, now);
  return (
    <div className="flex flex-col gap-4">
      {done ? (
        <Banner tone="ok" role="status">
          {done}
        </Banner>
      ) : null}
      <BentoCard title="State" description="Where your organization stands now." actions={<CancellationStateChip state={view.state} />}>
        <p className="m-0 text-sm leading-[1.55] text-ink">{readOnlySummary(view, now)}</p>
        {readOnly ? (
          <>
            <p className="m-0 text-sm leading-[1.55] text-ink-muted">{READ_ONLY_EXPORT_NOTE}</p>
            {left !== null && left <= 7 ? (
              <Banner tone="warn" title="The deletion date is close">
                {left === 0 ? "Everything is deleted today unless you undo the cancellation." : `Everything is deleted in ${left === 1 ? "1 day" : `${left} days`} unless you undo the cancellation.`}
              </Banner>
            ) : null}
            {error ? (
              <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
                {error}
              </p>
            ) : null}
            <div>
              <Btn variant="pri" onClick={() => void undo()} loading={busy}>
                {UNDO_LABEL}
              </Btn>
            </div>
          </>
        ) : null}
      </BentoCard>
      {!readOnly ? (
        <BentoCard title={CANCEL_TITLE} description="This stops all work and starts the read-only days.">
          <p className="m-0 text-sm leading-[1.55] text-ink">{CANCEL_INTRO}</p>
          <div>
            <Btn variant="dang" onClick={() => { setError(null); setDone(null); setOpen(true); }}>
              {CANCEL_FIRST_LABEL}
            </Btn>
          </div>
          <CancelDialog
            open={open}
            busy={busy}
            error={error}
            onConfirm={(phrase) => void cancel(phrase)}
            onCancel={() => {
              setOpen(false);
              setError(null);
            }}
          />
        </BentoCard>
      ) : null}
    </div>
  );
}

export function CancelPage() {
  const { me } = useSession();
  const admin = canCancelOrg(me?.roles);
  const model = useCancellation();
  const [now] = useState(() => new Date());
  return (
    <FadeIn>
      <PageHeader title={CANCEL_TITLE} description="Cancel the organization, or undo a cancellation while the read-only days run." />
      {!admin ? (
        <Banner tone="info" title="Admins only">
          {CANCEL_ADMIN_ONLY_NOTE}
        </Banner>
      ) : model.error && !model.view ? (
        <ErrorBox className="mx-auto" title="Could not load the state" message={model.error} onRetry={() => void model.reload()} />
      ) : model.view ? (
        <CancelBody view={model.view} now={now} onChanged={model.replace} />
      ) : (
        <BentoSkeleton label="Loading the organization state…" />
      )}
    </FadeIn>
  );
}
