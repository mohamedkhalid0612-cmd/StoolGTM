"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Play } from "lucide-react";
import { AUTOPILOT_ON_WARNING } from "@/lib/contracts/autopilot";
import { PHRASE_CONFIRM_LABEL, PHRASE_DIALOG_TITLE, PHRASE_HELP, PHRASE_LABEL, phraseHint, phraseMatches } from "@/lib/ui/autopilot";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { FIELD_LABEL, INPUT, NOTE } from "@/components/linkedin/parts";

/**
 * What is inside the dialog while it is open: the warning, what will be switched on, and the box where the person types the phrase. It is mounted only while the dialog is open, so the
 * typed text starts empty every time. Pure of requests: the parent sends the change when `onConfirm` is called, and shows the server's own sentence in `error`.
 */
export function PhraseBody({
  summary,
  busy,
  error,
  onConfirm,
  onCancel,
  inputRef,
}: {
  summary: readonly string[];
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const hintId = useId();
  const ok = phraseMatches(typed);
  const hint = phraseHint(typed);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (ok && !busy) onConfirm();
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <p className="m-0 text-sm leading-[1.55] text-ink">{AUTOPILOT_ON_WARNING}</p>
      <div className="flex flex-col gap-1.5">
        <p className="m-0 text-[13px] font-semibold text-ink">It will start with these settings:</p>
        <ul className="m-0 list-disc pl-5 text-[13.5px] leading-snug text-ink-muted">
          {summary.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      {error ? (
        <Banner tone="danger" title="Not switched on">
          {error}
        </Banner>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className={FIELD_LABEL}>
          {PHRASE_LABEL}
        </label>
        <input
          id={inputId}
          ref={inputRef}
          type="text"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={typed}
          disabled={busy}
          aria-describedby={hintId}
          aria-invalid={hint ? true : undefined}
          onChange={(e) => setTyped(e.target.value)}
          className={`${INPUT} max-w-xs tracking-wide`}
        />
        <p id={hintId} className={hint ? "m-0 text-[13px] leading-snug font-semibold text-danger" : NOTE} role={hint ? "alert" : undefined}>
          {hint ?? PHRASE_HELP}
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-3">
        <Btn variant="sec" onClick={onCancel}>
          Cancel
        </Btn>
        <Btn variant="pri" type="submit" loading={busy} aria-disabled={!ok || undefined}>
          <Play aria-hidden className="size-4" />
          {PHRASE_CONFIRM_LABEL}
        </Btn>
      </div>
    </form>
  );
}

/**
 * The confirmation that switches Autopilot on (CR-018 F1): a modal native <dialog>, so Tab stays inside and the page behind cannot be reached. The person must type the contract's phrase
 * exactly before "Start Autopilot" works (the button stays on screen, dimmed, and the sentence under the box says what is missing). The box has the keyboard first. Escape or Cancel
 * closes it and the keyboard goes back to the switch. Switching Autopilot off needs no dialog: that is the safe direction.
 */
export function PhraseDialog({
  open,
  summary,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  summary: readonly string[];
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      input.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-panel border border-line bg-card p-6 text-ink shadow-lift backdrop:bg-ink/40"
    >
      <h2 id={titleId} className="mb-3 text-lg">
        {PHRASE_DIALOG_TITLE}
      </h2>
      {open ? <PhraseBody summary={summary} busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel} inputRef={input} /> : null}
    </dialog>
  );
}
