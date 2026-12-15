"use client";

import { useEffect, useId, useState } from "react";
import { useRouter } from "next/navigation";
import { FilePenLine } from "lucide-react";
import type { DraftReaderFeedback } from "@/lib/contracts/draft";
import type { DraftState } from "@/lib/contracts/status";
import { rewriteNeedsConfirm, stashNotice } from "@/lib/ui/approvals";
import { generateDraftAndWait, pendingDraftTask, pendingFollowUpTask, requestFollowUpAndWait, resumeDraftTask, resumeFollowUpTask } from "@/lib/ui/drafts-generate";
import type { WaitingInfo } from "@/lib/ui/icp-generate";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { failureText } from "./CompanyDraftsCard";
import { DraftWaiting } from "./DraftWaiting";
import { REWRITE_BUTTON, REWRITE_TITLE, rewriteText, type ScoreGate } from "./persona-model";

/**
 * "Write again" inside the reader-score panel when the readers rated this version below High (owner decision P-44, 2026-12-14). It writes a NEW version
 * of the company's draft exactly like "Write again" on the company page (same request, same checks, same waiting card, picked up again after a reload);
 * the server tells the writer which reader questions scored lowest (prompt draft-v3). When the new version is written the page opens it.
 *
 * Advice only: it never switches Approve, Edit or Reject off, and the version on screen stays in the list as history. `gate` says whether this person may
 * write from here; the server checks every rule again (a refusal is a plain 403 or 409 and nothing is written).
 *
 * CR-015 phase D: on a follow-up the same button writes a new version of the FOLLOW-UP (`followUpOutreachId` is the sent first message it follows), never a
 * version of the first message.
 */
export function PersonaRewrite({
  companyId,
  company,
  version,
  draftState,
  feedback,
  gate,
  followUpOutreachId,
}: {
  companyId: string;
  company: string;
  version: number;
  draftState: DraftState;
  feedback: DraftReaderFeedback;
  gate: ScoreGate;
  followUpOutreachId?: string;
}) {
  const router = useRouter();
  const whyId = useId();
  const [busy, setBusy] = useState<{ waiting: WaitingInfo | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const open = (written: { id: string; version: number; state: DraftState }) => {
    // The next page says it was written only when it passed the checks; a version that needs a person shows its own strip there.
    if (written.state === "DRAFT_READY") stashNotice(`Version ${written.version} is written`);
    router.push(`/approvals/${encodeURIComponent(written.id)}`);
  };

  // A reload while the AI step was writing: pick the task up again instead of offering to start a second draft.
  useEffect(() => {
    if (!(followUpOutreachId ? pendingFollowUpTask(followUpOutreachId) : pendingDraftTask(companyId))) return;
    let cancelled = false;
    (async () => {
      setBusy({ waiting: null });
      try {
        const onWaiting = (w: WaitingInfo | null) => !cancelled && setBusy({ waiting: w });
        const res = await (followUpOutreachId ? resumeFollowUpTask(followUpOutreachId, onWaiting) : resumeDraftTask(companyId, onWaiting));
        if (res && !cancelled) open(res);
      } catch (e) {
        if (!cancelled) setError(failureText(e));
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per company on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, followUpOutreachId]);

  async function write() {
    setError(null);
    setBusy({ waiting: null });
    try {
      const onWaiting = (w: WaitingInfo | null) => setBusy({ waiting: w });
      open(await (followUpOutreachId ? requestFollowUpAndWait(followUpOutreachId, onWaiting) : generateDraftAndWait(companyId, onWaiting)));
    } catch (e) {
      setError(failureText(e));
    } finally {
      setBusy(null);
    }
  }

  function onWrite() {
    if (!gate.allowed || busy) return;
    if (rewriteNeedsConfirm(draftState)) setConfirmOpen(true);
    else void write();
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-2xl bg-surface-sunken p-4">
      <p className="m-0 text-base font-semibold text-ink">{REWRITE_TITLE}</p>
      <p className="m-0 text-[13.5px] leading-snug text-ink">{rewriteText(feedback)}</p>
      {busy ? (
        <DraftWaiting company={company} waiting={busy.waiting} />
      ) : (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Btn variant="pri" size="sm" aria-label={`${REWRITE_BUTTON}: a new version of the message for ${company}`} aria-disabled={!gate.allowed || undefined} aria-describedby={!gate.allowed && gate.reason ? whyId : undefined} onClick={onWrite}>
              <FilePenLine aria-hidden className="size-4" />
              {REWRITE_BUTTON}
            </Btn>
          </div>
          {!gate.allowed && gate.reason ? (
            <p id={whyId} className="m-0 text-[13px] leading-snug text-ink-muted">
              {gate.reason}
            </p>
          ) : null}
        </div>
      )}
      {error ? (
        <Banner tone="danger" title="No draft was written">
          {error}
        </Banner>
      ) : null}
      <ConfirmDialog
        open={confirmOpen}
        title="Write a new version?"
        confirmLabel="Yes, write again"
        confirmVariant="primary"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false);
          void write();
        }}
      >
        Version {version} is{draftState === "REVOKED" ? " back in review after its approval was revoked" : " waiting for review"}. The new version becomes the one that can be approved. Version {version} stays in the
        list as history.
      </ConfirmDialog>
    </div>
  );
}
