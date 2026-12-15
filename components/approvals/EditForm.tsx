"use client";

import { useId, useMemo, useRef, useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { DRAFT_MAX_SEGMENTS, DRAFT_SEGMENT_MAX_CHARS, EditDraftInput, type DraftSegment, type DraftView } from "@/lib/contracts/draft";
import { draftsApi } from "@/lib/ui/api-m5";
import { ApiClientError } from "@/lib/ui/api";
import { groupEvidence, reasonsFromError, SEGMENT_TYPE_LABEL, type Reason } from "@/lib/ui/approvals";
import { isFollowUp } from "@/lib/ui/followup";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

const INPUT = "block min-h-11 w-full rounded-xl bg-surface px-3 text-sm text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]";
const LABEL = "text-[13px] font-semibold text-ink";

interface Row {
  key: number;
  type: DraftSegment["type"];
  text: string;
  fact_ids: string[];
}

const TYPES: DraftSegment["type"][] = ["statement", "question", "sender_statement"];

/**
 * Edit the subject and the sentences (PRD FR-APR-1, AC64). Saving makes the next version and the server checks it with the same six rules as a new draft BEFORE
 * saving anything: an edit that fails is refused with the plain reasons and NOTHING is saved, so the version you started from stays as it was. You can only cite
 * the sources already shown beside the draft; a reviewer cannot bring in a new fact. The words are plain text, never HTML.
 */
export function EditForm({ view, onCancel, onSaved, onConflict }: { view: DraftView; onCancel: () => void; onSaved: (next: DraftView) => void; onConflict: (message: string) => void }) {
  const initial = useMemo(() => view.segments.map((s, i): Row => ({ key: i, type: s.type, text: s.text, fact_ids: [...s.fact_ids] })), [view.segments]);
  const [subject, setSubject] = useState(view.subject);
  const [rows, setRows] = useState<Row[]>(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<Reason[] | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [discardOpen, setDiscardOpen] = useState(false);
  const nextKey = useRef(initial.length);
  const failedRef = useRef<HTMLDivElement>(null);
  const uid = useId();
  const sources = useMemo(() => groupEvidence(view.segments).cards, [view.segments]);

  const dirty = subject !== view.subject || JSON.stringify(rows.map(({ type, text, fact_ids }) => ({ type, text, fact_ids }))) !== JSON.stringify(initial.map(({ type, text, fact_ids }) => ({ type, text, fact_ids })));

  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const toggle = (row: Row, factId: string) => update(row.key, { fact_ids: row.fact_ids.includes(factId) ? row.fact_ids.filter((f) => f !== factId) : [...row.fact_ids, factId] });

  /** Plain checks before anything is sent; the server checks the sentences against their sources. */
  function localErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    if (subject.trim().length === 0) out.subject = "Write a subject.";
    if (subject.trim().length > 200) out.subject = "Keep the subject under 200 characters.";
    if (rows.length === 0) out.form = "A message needs at least one sentence.";
    if (rows.length > DRAFT_MAX_SEGMENTS) out.form = `A message can have at most ${DRAFT_MAX_SEGMENTS} sentences.`;
    for (const r of rows) {
      if (r.text.trim().length === 0) out[`row-${r.key}`] = "Write the sentence, or remove it.";
      else if (r.text.trim().length > DRAFT_SEGMENT_MAX_CHARS) out[`row-${r.key}`] = `Keep each sentence under ${DRAFT_SEGMENT_MAX_CHARS} characters.`;
    }
    return out;
  }

  async function save() {
    if (saving) return;
    const found = localErrors();
    setErrors(found);
    setFailed(null);
    if (Object.keys(found).length > 0) return;
    const input = { subject: subject.trim(), segments: rows.map(({ type, text, fact_ids }) => ({ type, text: text.trim(), fact_ids })) };
    if (!EditDraftInput.safeParse(input).success) {
      setErrors({ form: "Check the subject and the sentences, then try again." });
      return;
    }
    setSaving(true);
    try {
      onSaved(await draftsApi.edit(view.id, input));
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409) {
        onConflict(e.message);
        return;
      }
      if (e instanceof ApiClientError && e.code === "VALIDATION_FAILED") {
        setFailed(reasonsFromError(e.message, e.fields));
        setTimeout(() => failedRef.current?.focus(), 50);
      } else {
        setFailed([{ where: null, text: e instanceof Error ? e.message : "That did not work. Please try again." }]);
        setTimeout(() => failedRef.current?.focus(), 50);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="flex flex-col gap-4"
      aria-label="Edit the draft"
    >
      <p className="m-0 text-[13.5px] leading-snug text-ink-muted">
        Saving makes version {view.version + 1} and checks it again. If it does not pass, nothing is saved and version {view.version} stays as it is. You can only cite the sources shown
        beside the draft.
        {isFollowUp(view) ? " A follow-up is also checked for words that claim a reply, a call, a meeting or an agreement that did not happen." : null}
      </p>

      {failed ? (
        <div ref={failedRef} tabIndex={-1} className="outline-none">
          <Banner tone="danger" title="Your changes were not saved">
            <p className="m-0">The new text did not pass our checks, so nothing was changed. Version {view.version} is still the current one. Fix the points below and save again.</p>
            <ul className="m-0 mt-1.5 flex list-disc flex-col gap-1 pl-5">
              {failed.map((r) => (
                <li key={`${r.where}-${r.text}`}>
                  {r.where ? <b className="font-semibold">{r.where}: </b> : null}
                  {r.text}
                </li>
              ))}
            </ul>
          </Banner>
        </div>
      ) : null}
      {errors.form ? <Banner tone="danger">{errors.form}</Banner> : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${uid}-subject`} className={LABEL}>
          Subject
        </label>
        <input
          id={`${uid}-subject`}
          type="text"
          value={subject}
          maxLength={200}
          autoComplete="off"
          onChange={(e) => setSubject(e.target.value)}
          aria-invalid={errors.subject ? true : undefined}
          aria-describedby={errors.subject ? `${uid}-subject-error` : undefined}
          className={INPUT}
        />
        {errors.subject ? (
          <p id={`${uid}-subject-error`} className="m-0 text-[13px] font-semibold text-danger">
            {errors.subject}
          </p>
        ) : null}
      </div>

      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {rows.map((r, i) => {
          const error = errors[`row-${r.key}`];
          return (
            <li key={r.key} className="flex flex-col gap-2.5 rounded-2xl px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--p-line)]">
              <div className="flex flex-wrap items-end gap-3">
                <b className="text-sm font-semibold text-ink">Sentence {i + 1}</b>
                <div className="ml-auto flex flex-wrap items-end gap-2">
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`${uid}-type-${r.key}`} className="sr-only">
                      Kind of sentence {i + 1}
                    </label>
                    <select id={`${uid}-type-${r.key}`} value={r.type} onChange={(e) => update(r.key, { type: e.target.value as Row["type"] })} className={`${INPUT} bg-surface-sunken sm:w-44`}>
                      {TYPES.map((t) => (
                        <option key={t} value={t}>
                          {SEGMENT_TYPE_LABEL[t]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Btn variant="ghost" size="sm" disabled={rows.length <= 1} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label={`Remove sentence ${i + 1}`}>
                    <Trash2 aria-hidden className="size-4" />
                    Remove
                  </Btn>
                </div>
              </div>
              <label htmlFor={`${uid}-text-${r.key}`} className="sr-only">
                Text of sentence {i + 1}
              </label>
              <textarea
                id={`${uid}-text-${r.key}`}
                value={r.text}
                rows={2}
                maxLength={DRAFT_SEGMENT_MAX_CHARS}
                onChange={(e) => update(r.key, { text: e.target.value })}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${uid}-error-${r.key}` : undefined}
                className="block w-full rounded-xl bg-surface px-3 py-2.5 text-sm leading-normal text-ink shadow-[inset_0_0_0_1px_var(--p-line-strong)]"
              />
              {error ? (
                <p id={`${uid}-error-${r.key}`} className="m-0 text-[13px] font-semibold text-danger">
                  {error}
                </p>
              ) : null}
              {r.type !== "sender_statement" && sources.length > 0 ? (
                <fieldset className="m-0 flex min-w-0 flex-col gap-0.5 border-0 p-0">
                  <legend className="mb-0.5 p-0 text-[13px] font-semibold text-ink">Sources this sentence cites</legend>
                  {sources.map((c) => (
                    <label key={c.key} className="flex min-h-11 cursor-pointer items-start gap-2.5 py-1.5 text-[13.5px] leading-snug text-ink">
                      <input type="checkbox" checked={r.fact_ids.includes(c.key)} onChange={() => toggle(r, c.key)} className="mt-0.5 size-5 shrink-0 accent-[var(--p-brand)]" />
                      <span className="[overflow-wrap:anywhere]">
                        Source {c.number}: {c.evidence.claim}
                      </span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </li>
          );
        })}
      </ol>

      <div className="flex flex-wrap items-center gap-2">
        <Btn
          variant="sec"
          disabled={rows.length >= DRAFT_MAX_SEGMENTS}
          onClick={() => {
            const key = nextKey.current++;
            setRows((rs) => [...rs, { key, type: "statement", text: "", fact_ids: [] }]);
          }}
        >
          <Plus aria-hidden className="size-4" />
          Add a sentence
        </Btn>
        <div className="ml-auto flex flex-wrap gap-2">
          <Btn variant="ghost" disabled={saving} onClick={() => (dirty ? setDiscardOpen(true) : onCancel())}>
            Cancel
          </Btn>
          <Btn variant="pri" type="submit" loading={saving}>
            <Save aria-hidden className="size-4" />
            Save as version {view.version + 1}
          </Btn>
        </div>
      </div>

      <ConfirmDialog
        open={discardOpen}
        title="Discard your changes?"
        confirmLabel="Discard changes"
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          onCancel();
        }}
      >
        Nothing has been saved. The draft stays as version {view.version}.
      </ConfirmDialog>
    </form>
  );
}
