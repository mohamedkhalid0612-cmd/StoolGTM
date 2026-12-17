"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CANCEL_CONFIRM_LABEL, CANCEL_CONSEQUENCES, CANCEL_DIALOG_TITLE, CANCEL_KEEP_LABEL, CANCEL_PHRASE_HELP, CANCEL_PHRASE_LABEL, cancelPhraseHint, cancelPhraseMatches } from "@/lib/ui/governance";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { FIELD_LABEL, INPUT, NOTE } from "@/components/linkedin/parts";

/**
 * What is inside the second confirmation while it is open: what will happen, and the box where the Admin types the exact phrase. The first confirmation was opening the dialog. It is
 * mounted only while the dialog is open, so the typed text starts empty every time. Pure of requests: the parent calls the server when `onConfirm` runs and shows its own sentence in `error`.
 */
export function CancelPhraseBody({ busy, error, onConfirm, onCancel, inputRef }: { busy: boolean; error: string | null; onConfirm: (phrase: string) => void; onCancel: () => void; inputRef?: React.RefObject<HTMLInputElement | null> }) {
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const hintId = useId();
  const ok = cancelPhraseMatches(typed);
  const hint = cancelPhraseHint(typed);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (ok && !busy) onConfirm(typed);
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <ul className="m-0 list-disc pl-5 text-[13.5px] leading-snug text-ink">
        {CANCEL_CONSEQUENCES.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {error ? (
        <Banner tone="danger" title="Not cancelled">
          {error}
        </Banner>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className={FIELD_LABEL}>
          {CANCEL_PHRASE_LABEL}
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
          className={`${INPUT} max-w-sm tracking-wide`}
        />
        <p id={hintId} className={hint ? "m-0 text-[13px] leading-snug font-semibold text-danger" : NOTE} role={hint ? "alert" : undefined}>
          {hint ?? CANCEL_PHRASE_HELP}
        </p>
      </div>
      <div className="flex flex-wrap justify-end gap-3">
        <Btn variant="sec" onClick={onCancel}>
          {CANCEL_KEEP_LABEL}
        </Btn>
        <Btn variant="dang" type="submit" loading={busy} aria-disabled={!ok || undefined}>
          {CANCEL_CONFIRM_LABEL}
        </Btn>
      </div>
    </form>
  );
}

/** The second confirmation as a modal native <dialog>: Tab stays inside, Escape or "Keep my organization" closes it and the keyboard goes back to the button that opened it. The box has the keyboard first. */
export function CancelDialog({ open, busy, error, onConfirm, onCancel }: { open: boolean; busy: boolean; error: string | null; onConfirm: (phrase: string) => void; onCancel: () => void }) {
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
        {CANCEL_DIALOG_TITLE}
      </h2>
      {open ? <CancelPhraseBody busy={busy} error={error} onConfirm={onConfirm} onCancel={onCancel} inputRef={input} /> : null}
    </dialog>
  );
}
