"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Eraser } from "lucide-react";
import type { EraseContactResult, EraseKind } from "@/lib/contracts/governance";
import { governanceApi } from "@/lib/ui/api-governance";
import { ERASE_CONFIRM_LABEL, ERASE_DIALOG_TITLE, ERASE_KIND_LABEL, ERASE_KIND_WORDS, ERASE_KINDS, ERASE_LABEL, eraseIntro, eraseResultLines } from "@/lib/ui/governance";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { FIELD_LABEL, NOTE } from "@/components/linkedin/parts";

/**
 * Erasing one saved contact (NFR-PRIV-4, an objection or a deletion request), for an Admin only: the button is not drawn for anyone else, and the server checks the role again. The dialog
 * names nothing but the company, asks for the kind (two radio buttons with a sentence each), and after the answer shows the counts. Nothing here ever draws or sends the person's name,
 * link or messages: only the contact's id and the kind go to the server. Milestone 6.
 */

/** What is inside the dialog while it is open: the intro, the choice of kind, then (after the answer) the counts. Mounted only while open, so the choice starts empty every time. */
export function EraseBody({
  companyName,
  busy,
  error,
  result,
  onConfirm,
  onCancel,
  onClose,
}: {
  companyName: string;
  busy: boolean;
  error: string | null;
  result: EraseContactResult | null;
  onConfirm: (kind: EraseKind) => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<EraseKind | null>(null);
  const [asked, setAsked] = useState(false);
  const groupId = useId();
  const missing = asked && kind === null;

  if (result) {
    return (
      <div className="flex flex-col gap-4">
        <Banner tone="ok" title="The contact was erased">
          <ul className="m-0 list-disc pl-5">
            {eraseResultLines(result).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Banner>
        <div className="flex justify-end">
          <Btn variant="pri" onClick={onClose} autoFocus>
            Close
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        if (kind === null) {
          setAsked(true);
          return;
        }
        onConfirm(kind);
      }}
      className="flex flex-col gap-4"
    >
      <p className="m-0 text-sm leading-[1.55] text-ink">{eraseIntro(companyName)}</p>
      {error ? (
        <Banner tone="danger" title="Not erased">
          {error}
        </Banner>
      ) : null}
      <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0" aria-describedby={missing ? `${groupId}-missing` : undefined}>
        <legend className={`${FIELD_LABEL} mb-1.5`}>{ERASE_KIND_LABEL}</legend>
        {ERASE_KINDS.map((k) => (
          <label key={k} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)] has-checked:shadow-[inset_0_0_0_2px_var(--p-brand)]">
            <input type="radio" name={`${groupId}-kind`} value={k} checked={kind === k} disabled={busy} onChange={() => setKind(k)} className="mt-1 size-4 shrink-0 accent-[var(--p-brand)]" />
            <span className="flex flex-col gap-0.5">
              <b className="text-sm font-semibold text-ink">{ERASE_KIND_WORDS[k].label}</b>
              <span className={NOTE}>{ERASE_KIND_WORDS[k].description}</span>
            </span>
          </label>
        ))}
        {missing ? (
          <p id={`${groupId}-missing`} role="alert" className="m-0 text-[13px] leading-snug font-semibold text-danger">
            Choose why the contact is erased.
          </p>
        ) : null}
      </fieldset>
      <div className="flex flex-wrap justify-end gap-3">
        <Btn variant="sec" onClick={onCancel} autoFocus>
          Cancel
        </Btn>
        <Btn variant="dang" type="submit" loading={busy}>
          {ERASE_CONFIRM_LABEL}
        </Btn>
      </div>
    </form>
  );
}

/** The modal native <dialog> around `EraseBody`: Tab stays inside, Escape closes it and the keyboard goes back to the Erase button. */
export function EraseDialog({
  open,
  companyName,
  busy,
  error,
  result,
  onConfirm,
  onClose,
}: {
  open: boolean;
  companyName: string;
  busy: boolean;
  error: string | null;
  result: EraseContactResult | null;
  onConfirm: (kind: EraseKind) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-panel border border-line bg-card p-6 text-ink shadow-lift backdrop:bg-ink/40"
    >
      <h2 id={titleId} className="mb-3 text-lg">
        {ERASE_DIALOG_TITLE}
      </h2>
      {open ? <EraseBody companyName={companyName} busy={busy} error={error} result={result} onConfirm={onConfirm} onCancel={onClose} onClose={onClose} /> : null}
    </dialog>
  );
}

/**
 * The Erase button of a saved contact and its dialog. `contactId` is the only thing about the person that is sent. `onErased` runs after the counts were shown and the dialog is closed,
 * so the list can read again (the contact is gone). Aria label names the company, never the person, so a screen reader hears no name from this control.
 */
export function EraseContactButton({ contactId, companyName, onErased }: { contactId: string; companyName: string; onErased: () => void | Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<EraseContactResult | null>(null);

  async function erase(kind: EraseKind) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await governanceApi.eraseContact(contactId, kind));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The contact could not be erased. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  }

  function close() {
    const finished = result !== null;
    setOpen(false);
    setError(null);
    setResult(null);
    if (finished) void onErased();
  }

  return (
    <>
      <Btn variant="ghost" size="sm" onClick={() => setOpen(true)} aria-label={`${ERASE_LABEL} this contact at ${companyName}`}>
        <Eraser aria-hidden className="size-4" />
        {ERASE_LABEL}
      </Btn>
      <EraseDialog open={open} companyName={companyName} busy={busy} error={error} result={result} onConfirm={(k) => void erase(k)} onClose={close} />
    </>
  );
}
