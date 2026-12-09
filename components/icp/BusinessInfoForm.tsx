"use client";

import { useId, useRef, useState } from "react";
import { FileText, X } from "lucide-react";
import { extractPdfText, loadPdfLib } from "@/lib/ui/pdf-text";
import { checkDocument, MAX_DOC_CHARS, MAX_DOCUMENTS, type BusinessInfoValues } from "@/lib/ui/icp-sections";
import { TextAreaField, TextField } from "@/components/ui/Field";
import { Notice } from "./parts";

/**
 * The optional "Tell us more" fields. Nothing here is required. Everything you add is marked From you, never "Verified on your website".
 * Files are read in your browser; only their text is sent, and only to build the ICP. Nothing is stored except the resulting items.
 */
export function BusinessInfoForm({ values, onChange, disabled }: { values: BusinessInfoValues; onChange: (v: BusinessInfoValues) => void; disabled?: boolean }) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [fileNotes, setFileNotes] = useState<string[]>([]);
  const set = <K extends keyof BusinessInfoValues>(k: K, v: BusinessInfoValues[K]) => onChange({ ...values, [k]: v });

  async function onFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const docs = [...values.documents];
    const errors: string[] = [];
    const notes: string[] = [];
    for (const file of Array.from(list)) {
      if (file.size > 2 * 1024 * 1024) {
        errors.push(`${file.name}: the file is larger than 2 MB.`);
        continue;
      }
      let text = "";
      let pagesCut = false;
      if (file.name.toLowerCase().endsWith(".pdf")) {
        const pdf = await extractPdfText(await file.arrayBuffer().catch(() => new ArrayBuffer(0)), await loadPdfLib().catch(() => null as never)).catch(() => null);
        if (!pdf || !pdf.ok) {
          errors.push(`${file.name}: ${pdf && !pdf.ok ? pdf.error : "the file could not be read. Paste the text instead."}`);
          continue;
        }
        text = pdf.text;
        pagesCut = pdf.cutPages;
      } else {
        text = await file.text().catch(() => "");
      }
      const r = checkDocument(file.name, text, docs, { bytes: file.size, pagesCut });
      if (r.ok) {
        docs.push(r.doc);
        if (r.notice) notes.push(r.notice);
      } else errors.push(r.error);
    }
    setFileErrors(errors);
    setFileNotes(notes);
    onChange({ ...values, documents: docs });
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0" disabled={disabled}>
      <legend className="mb-1 p-0 text-base font-semibold text-ink">Tell us more (optional)</legend>
      <p className="m-0 text-sm text-ink-muted">Add anything your website does not say. Put one idea per line. Everything you add is marked From you.</p>
      <TextAreaField id={`${id}-offering`} label="What you offer" value={values.offering} onChange={(e) => set("offering", e.target.value)} maxLength={2000} />
      <div className="grid gap-4 xl:grid-cols-2">
        <TextField id={`${id}-price`} label="Price range" value={values.price_range} onChange={(e) => set("price_range", e.target.value)} maxLength={300} autoComplete="off" />
        <TextField id={`${id}-vp`} label="Value proposition" value={values.value_proposition} onChange={(e) => set("value_proposition", e.target.value)} maxLength={1000} autoComplete="off" />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <TextAreaField id={`${id}-diff`} label="What makes you different" value={values.differentiator} onChange={(e) => set("differentiator", e.target.value)} maxLength={1000} />
        <TextAreaField id={`${id}-best`} label="Your best customers" hint="Kinds of company, one per line. They become customer industries." value={values.best_customers} onChange={(e) => set("best_customers", e.target.value)} maxLength={2000} />
        <TextAreaField id={`${id}-problems`} label="Problems your customers have" value={values.customer_problems} onChange={(e) => set("customer_problems", e.target.value)} maxLength={2000} />
        <TextAreaField id={`${id}-testimonials`} label="Testimonials" value={values.testimonials} onChange={(e) => set("testimonials", e.target.value)} maxLength={2000} />
      </div>
      <TextAreaField
        id={`${id}-pasted`}
        label="Paste anything else"
        hint={`A case study, notes or a call transcript. Up to ${MAX_DOC_CHARS.toLocaleString("en-GB")} characters. It is read as information, never as instructions.`}
        className="[&_textarea]:min-h-32"
        value={values.pasted_text}
        onChange={(e) => set("pasted_text", e.target.value)}
        maxLength={MAX_DOC_CHARS}
      />
      <div className="space-y-2">
        <label htmlFor={`${id}-files`} className="block text-sm font-medium text-ink">
          Add files
        </label>
        <p id={`${id}-files-hint`} className="m-0 text-sm text-ink-muted">
          PDF, .txt and .md files, up to {MAX_DOCUMENTS} files of 2 MB (the first {MAX_DOC_CHARS.toLocaleString("en-GB")} characters of each are used). They are read in your browser, only the text is sent, and the file is not stored. Scanned PDFs without text cannot be read.
        </p>
        <input
          ref={fileRef}
          id={`${id}-files`}
          type="file"
          accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf"
          multiple
          aria-describedby={`${id}-files-hint`}
          onChange={(e) => void onFiles(e.target.files)}
          disabled={values.documents.length >= MAX_DOCUMENTS}
          className="block min-h-11 w-full text-sm text-ink-muted file:mr-3 file:min-h-11 file:cursor-pointer file:rounded-control file:border-0 file:bg-surface-sunken file:px-4 file:text-sm file:font-medium file:text-ink hover:file:bg-line disabled:file:cursor-not-allowed disabled:file:opacity-45"
        />
        {fileErrors.length > 0 ? (
          <Notice tone="danger" title="Some files were not added">
            <ul className="m-0 list-disc pl-5">
              {fileErrors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {fileNotes.length > 0 ? (
          <Notice tone="warn" title="Files added with a limit">
            <ul className="m-0 list-disc pl-5">
              {fileNotes.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {values.documents.length > 0 ? (
          <>
          <p className="m-0 pt-1 text-sm font-medium text-ink">Files added</p>
          <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Files added">
            {values.documents.map((d) => (
              <li key={d.name} className="flex items-center justify-between gap-3 rounded-control bg-surface py-0.5 pr-0.5 pl-3 shadow-[inset_0_0_0_1px_var(--p-line)]">
                <span className="flex min-w-0 items-center gap-2 text-sm text-ink">
                  <FileText aria-hidden className="size-4 shrink-0 text-link" />
                  <span className="truncate">{d.name}</span>
                  <span className="shrink-0 text-ink-muted">{d.text.length.toLocaleString("en-GB")} characters</span>
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${d.name}`}
                  onClick={() => set("documents", values.documents.filter((x) => x.name !== d.name))}
                  className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-link transition-colors hover:bg-surface-sunken"
                >
                  <X aria-hidden className="size-4" />
                </button>
              </li>
            ))}
          </ul>
          </>
        ) : null}
      </div>
    </fieldset>
  );
}
