"use client";

import { useEffect, useId, useRef, useState } from "react";
import { REJECT_REASON_MAX, REJECT_REASON_MIN } from "@/lib/ui/approvals";
import { Button } from "@/components/ui/Button";

/**
 * Reject asks for a reason (PRD §6.6 "Explicit confirmations"). The reason is required: with fewer than three characters the dialog stays open and says so,
 * and nothing is sent. Built on the native <dialog> like ConfirmDialog (focus is trapped, Escape cancels, focus returns to the control that opened it), but
 * the cursor starts in the reason box, so pressing R and typing works.
 */
export function RejectDialog({ open, busy, onConfirm, onCancel, followUp = false }: { open: boolean; busy: boolean; onConfirm: (reason: string) => void; onCancel: () => void; /** CR-015 phase D: the draft is a follow-up, written again from the Outreach page. */ followUp?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const boxId = useId();
  const errorId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  function submit() {
    const trimmed = reason.trim();
    if (trimmed.length < REJECT_REASON_MIN) {
      setError(`Say why you are rejecting it, in at least ${REJECT_REASON_MIN} characters.`);
      return;
    }
    setError(null);
    onConfirm(trimmed);
  }

  function cancel() {
    setError(null);
    setReason("");
    onCancel();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-panel border border-line bg-card p-6 text-ink shadow-lift backdrop:bg-ink/40"
    >
      <h2 id={titleId} className="text-lg">
        Reject this draft?
      </h2>
      <p className="mt-2 mb-0 text-sm text-muted-aa">The reason is saved with your name. The draft can&apos;t be approved after this. {followUp ? "Write the follow-up again from the Outreach page if you still want one." : "Write a new one from the company page if you still want a message."}</p>
      <div className="mt-4 flex flex-col gap-1.5">
        <label htmlFor={boxId} className="text-sm font-semibold text-ink">
          Why are you rejecting it?
        </label>
        <textarea
          id={boxId}
          value={reason}
          rows={3}
          maxLength={REJECT_REASON_MAX}
          autoFocus
          onChange={(e) => {
            setReason(e.target.value);
            if (error) setError(null);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="block w-full rounded-xl bg-surface px-3 py-2.5 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]"
        />
        {error ? (
          <p id={errorId} role="alert" className="m-0 text-[13px] font-semibold text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={cancel}>
          Cancel
        </Button>
        <Button variant="danger" onClick={submit} loading={busy}>
          Reject draft
        </Button>
      </div>
    </dialog>
  );
}
