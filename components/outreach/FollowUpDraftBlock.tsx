"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FilePenLine } from "lucide-react";
import type { OutreachMessageView } from "@/lib/contracts/outreach";
import { pendingFollowUpTask, requestFollowUpAndWait, resumeFollowUpTask } from "@/lib/ui/drafts-generate";
import type { WaitingInfo } from "@/lib/ui/icp-generate";
import { applyWrittenFollowUp, followUpBlockModel, FOLLOW_UP_DRAFT_LABEL, OPEN_FOLLOW_UP_DRAFT_LABEL, WRITE_FOLLOW_UP_AGAIN_LABEL, WRITE_FOLLOW_UP_LABEL, type FollowUpBlockModel } from "@/lib/ui/followup";
import { failureText } from "@/components/approvals/CompanyDraftsCard";
import { DraftWaiting } from "@/components/approvals/DraftWaiting";
import { Btn } from "@/components/companies/Btn";
import { FollowUpTag } from "./parts";

const QUIET = "m-0 text-[13px] leading-snug text-ink-muted";

/**
 * What a sent message says about its follow-up message (CR-015 phase D, kickoff D9). It is drawn from `followUpBlockModel`, which turns the server's
 * `follow_up_draft` (and `sequence`) into one of these:
 *
 *   a follow-up message        the small "Follow-up" tag and nothing else (one follow-up per first message, so there is no button)
 *   can write, no draft yet    the button "Write a follow-up" (Researcher and Admin only: the server says so in `can_request`)
 *   a draft exists             "Follow-up draft: waiting for approval" and the link "Open follow-up draft"; the button "Write it again" while the draft needs a
 *                              person, was rejected, revoked or voided
 *   not eligible               the server’s own sentence as quiet text (a Reviewer-only person, a reply, a meeting, a bounce, a hold, a draft that exists or was sent)
 *
 * The button writes ONE follow-up draft from the facts the first message already cited; a person still reads, edits and approves it in the approval view.
 * Nothing is sent. While the AI works (a development task) the same waiting panel as a first draft is drawn and the task is picked up again after a reload.
 * A refusal or a failure is shown as the server’s sentence and nothing changes. When the draft is written, `onSaved` gets the message with the new
 * `follow_up_draft` (same shape as the list gives), so the page and its counts stay true; focus then moves to the line that names the draft, or back to the
 * button when it failed.
 */
export function FollowUpDraftBlock({ message, onSaved }: { message: OutreachMessageView; onSaved: (m: OutreachMessageView) => void }) {
  const model = followUpBlockModel(message);
  const [busy, setBusy] = useState<{ waiting: WaitingInfo | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const working = useRef(false);
  const lineRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  /** Where focus goes once the work is over: the line that names the new draft, or the button again after a failure. */
  const focusAfter = useRef<"line" | "button" | null>(null);

  useEffect(() => {
    if (busy || focusAfter.current === null) return;
    (focusAfter.current === "line" ? lineRef.current : buttonRef.current)?.focus();
    focusAfter.current = null;
  });

  // A reload while the AI step was working: pick the task up again instead of offering to start a second one.
  useEffect(() => {
    if (!pendingFollowUpTask(message.id)) return;
    let cancelled = false;
    (async () => {
      setBusy({ waiting: null });
      try {
        const res = await resumeFollowUpTask(message.id, (w) => !cancelled && setBusy({ waiting: w }));
        if (res && !cancelled) {
          focusAfter.current = "line";
          onSaved(applyWrittenFollowUp(message, res));
        }
      } catch (e) {
        if (!cancelled) setError(failureText(e));
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once per message on mount; the message and `onSaved` are read when the task finishes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [message.id]);

  async function write() {
    if (working.current) return;
    working.current = true;
    setError(null);
    setBusy({ waiting: null });
    try {
      const written = await requestFollowUpAndWait(message.id, (w) => setBusy({ waiting: w }));
      focusAfter.current = "line";
      onSaved(applyWrittenFollowUp(message, written));
    } catch (e) {
      focusAfter.current = "button";
      setError(failureText(e));
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  if (!model) return null;
  return <FollowUpDraftView model={model} company={message.company_name} busy={busy} error={error} onWrite={() => void write()} lineRef={lineRef} buttonRef={buttonRef} />;
}

/**
 * The drawing of the block, without any request: pure of state so each case is tested on its own. `busy` is the waiting panel, `error` the server’s sentence.
 */
export function FollowUpDraftView({
  model,
  company,
  busy = null,
  error = null,
  onWrite,
  lineRef,
  buttonRef,
}: {
  model: FollowUpBlockModel;
  company: string;
  busy?: { waiting: WaitingInfo | null } | null;
  error?: string | null;
  onWrite?: () => void;
  lineRef?: React.Ref<HTMLDivElement>;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  if (model.tag) return <FollowUpTag />;
  const { draft, action, note } = model;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1.5">
      {draft ? (
        <div ref={lineRef} tabIndex={-1} className="flex min-w-0 flex-col items-start gap-0.5 rounded-lg outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand">
          <p className="m-0 text-[13.5px] leading-snug text-ink">
            {FOLLOW_UP_DRAFT_LABEL}
            <span className="sr-only"> for {company}</span>: <b className="font-semibold">{draft.words}</b>
            {draft.version > 1 ? <span className="text-ink-muted"> (version {draft.version})</span> : null}
          </p>
          <Link href={draft.href} className="inline-flex min-h-11 items-center text-[13.5px] font-semibold text-link underline underline-offset-[3px]">
            {OPEN_FOLLOW_UP_DRAFT_LABEL}
            <span className="sr-only"> for {company}</span>
          </Link>
        </div>
      ) : null}
      {busy ? (
        <DraftWaiting company={company} waiting={busy.waiting} />
      ) : action ? (
        <Btn ref={buttonRef} variant="sec" size="sm" onClick={onWrite}>
          <FilePenLine aria-hidden className="size-4" />
          {action === "again" ? WRITE_FOLLOW_UP_AGAIN_LABEL : WRITE_FOLLOW_UP_LABEL}
          <span className="sr-only">{action === "again" ? ` (follow-up for ${company})` : ` to ${company}`}</span>
        </Btn>
      ) : null}
      {note && !busy ? <p className={QUIET}>{note}</p> : null}
      {error ? (
        <p role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
