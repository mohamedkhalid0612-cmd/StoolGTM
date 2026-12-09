"use client";

import { useId, useState } from "react";
import type { ListEntryType, ListUploadResult } from "@/lib/contracts/company";
import { api } from "@/lib/ui/api";
import { parseListValues } from "@/lib/ui/intake";
import { valuesWord } from "@/lib/ui/import-view";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { Banner, Btn, ConfirmWindow, FieldLabel, INPUT_BOX, SelectInput, TextAreaInput, TextInput } from "@/components/imports/parts";
import { cx } from "@/lib/ui/cx";
import { LIST_COPY, type ListKind } from "./useList";

/**
 * The "Add values" card under a list (Lists choices 10, 11, 12, 15): one value per line or a text or CSV file, the type and a reason
 * for the do-not-contact list, and Add to list. Adding to the do-not-contact list asks first, with the number of values, because
 * matching companies are marked Suppressed at once and removing a value later does not undo that; existing clients needs no
 * confirm (it changes no company you already have). Admins only (the page does not draw it for other roles).
 */
export function AddValuesCard({ kind, onUploaded }: { kind: ListKind; onUploaded: (r: ListUploadResult) => void }) {
  const copy = LIST_COPY[kind];
  const [text, setText] = useState("");
  const [type, setType] = useState<ListEntryType>("domain");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<ListUploadResult | null>(null);
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const base = useId();
  const fileId = `${base}-file`;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const body = await file.text();
      setText((t) => [t.trim(), body.trim()].filter(Boolean).join("\n"));
      setError(undefined);
    } catch {
      setFormError("We could not read that file.");
    }
    e.target.value = "";
  }

  async function send(values: string[]) {
    setBusy(true);
    try {
      const input = { values, type: kind === "suppression" ? type : ("domain" as const), ...(kind === "suppression" && reason.trim() ? { reason: reason.trim() } : {}) };
      const out = await (kind === "suppression" ? api.uploadSuppression(input) : api.uploadClients(input));
      setResult(out);
      onUploaded(out);
      setText("");
      setReason("");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "The upload did not finish. Please try again.");
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    setResult(null);
    const values = parseListValues(text);
    if (values.length === 0) {
      setError("Add at least one value, one per line");
      return void document.getElementById(`${base}-text`)?.focus();
    }
    if (values.length > 5000) {
      setError("A single upload can hold up to 5,000 values. Split the list and upload it in parts.");
      return void document.getElementById(`${base}-text`)?.focus();
    }
    if (kind === "suppression") return setConfirming(values);
    void send(values);
  }

  return (
    <BentoCard
      title={
        <>
          Add values<span className="sr-only"> to {copy.addedTo}</span>
        </>
      }
      bodyClassName="gap-3.5"
    >
      <form onSubmit={submit} noValidate className="flex flex-1 flex-col gap-3.5">
        {result ? (
          <Banner tone="ok" title="List updated">
            <p>
              Added {result.added}. Skipped {result.skipped_invalid} that were not valid and {result.skipped_existing} that were already listed.
              {kind === "suppression" ? ` ${result.companies_suppressed} ${result.companies_suppressed === 1 ? "company was" : "companies were"} moved to Suppressed.` : ""}
            </p>
          </Banner>
        ) : null}
        {formError ? (
          <Banner tone="danger" title="Not added">
            <p>{formError}</p>
          </Banner>
        ) : null}
        {kind === "suppression" ? <p className="m-0 text-[13px] leading-normal text-ink-muted">{copy.formNote}</p> : null}
        <TextAreaInput
          id={`${base}-text`}
          label="Values, one per line"
          hint={copy.hint}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(undefined);
          }}
          error={error}
          spellCheck={false}
          rows={5}
        />
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor={fileId}>Or load values from a text or CSV file (optional)</FieldLabel>
          <input
            id={fileId}
            type="file"
            accept=".txt,.csv,text/plain,text/csv"
            onChange={onFile}
            className={cx(INPUT_BOX, "bg-surface py-[5px] pl-[5px] text-sm file:mr-2.5 file:h-[34px] file:cursor-pointer file:rounded-[10px] file:border-0 file:bg-surface-sunken file:px-3 file:text-[13.5px] file:font-semibold file:text-ink")}
          />
        </div>
        {kind === "clients" ? <p className="m-0 text-[13px] leading-normal text-ink-muted">{copy.formNote}</p> : null}
        {kind === "suppression" ? (
          <div className="grid gap-3.5 sm:grid-cols-2">
            <SelectInput label="These values are" value={type} onChange={(e) => setType(e.target.value as ListEntryType)}>
              <option value="domain">Domains</option>
              <option value="email">Email addresses</option>
            </SelectInput>
            <TextInput label="Reason (optional)" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" />
          </div>
        ) : null}
        <div className="mt-auto pt-1">
          <Btn type="submit" loading={busy && confirming === null}>
            Add to list
          </Btn>
        </div>
      </form>

      <ConfirmWindow
        open={confirming !== null}
        title={`Add ${confirming?.length.toLocaleString("en-GB") ?? ""} ${valuesWord(confirming?.length ?? 0)} to the do-not-contact list?`}
        confirmLabel="Add to list"
        busy={busy}
        onConfirm={() => confirming && void send(confirming)}
        onCancel={() => setConfirming(null)}
      >
        <p className="m-0">{copy.formNote} Removing a value later does not undo this.</p>
      </ConfirmWindow>
    </BentoCard>
  );
}
