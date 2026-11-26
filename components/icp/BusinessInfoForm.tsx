"use client";

import { useId, useRef, useState } from "react";
import { FileText, X } from "lucide-react";
import { checkDocument, MAX_DOC_CHARS, MAX_DOCUMENTS, type BusinessInfoValues } from "@/lib/ui/icp-sections";
import { Button } from "@/components/ui/Button";
import { TextAreaField, TextField } from "@/components/ui/Field";
import { Alert } from "@/components/ui/States";

/**
 * The optional "Tell us more" fields. Nothing here is required. Everything you add is marked From you, never "Verified on your website".
 * Files are read in your browser; only their text is sent, and only to build the ICP. Nothing is stored except the resulting items.
 */
export function BusinessInfoForm({ values, onChange, disabled }: { values: BusinessInfoValues; onChange: (v: BusinessInfoValues) => void; disabled?: boolean }) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const set = <K extends keyof BusinessInfoValues>(k: K, v: BusinessInfoValues[K]) => onChange({ ...values, [k]: v });

  async function onFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const docs = [...values.documents];
    const errors: string[] = [];
    for (const file of Array.from(list)) {
      const text = await file.text().catch(() => "");
      const r = checkDocument(file.name, text, docs);
      if (r.ok) docs.push(r.doc);
      else errors.push(r.error);
    }
    setFileErrors(errors);
    onChange({ ...values, documents: docs });
    if (fileRef.current) fileRef.current.value = "";
  }

  return (
    <fieldset className="space-y-4" disabled={disabled}>
      <legend className="text-base font-medium text-ink">Tell us more (optional)</legend>
      <p className="text-sm text-muted-aa">Add anything your website does not say. Put one idea per line. Everything you add is marked From you.</p>
      <TextAreaField id={`${id}-offering`} label="What you offer" value={values.offering} onChange={(e) => set("offering", e.target.value)} maxLength={2000} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField id={`${id}-price`} label="Price range" value={values.price_range} onChange={(e) => set("price_range", e.target.value)} maxLength={300} autoComplete="off" />
        <TextField id={`${id}-vp`} label="Value proposition" value={values.value_proposition} onChange={(e) => set("value_proposition", e.target.value)} maxLength={1000} autoComplete="off" />
      </div>
      <TextAreaField id={`${id}-diff`} label="What makes you different" value={values.differentiator} onChange={(e) => set("differentiator", e.target.value)} maxLength={1000} />
      <TextAreaField id={`${id}-best`} label="Your best customers" hint="Kinds of company, one per line. They become customer industries." value={values.best_customers} onChange={(e) => set("best_customers", e.target.value)} maxLength={2000} />
      <TextAreaField id={`${id}-problems`} label="Problems your customers have" value={values.customer_problems} onChange={(e) => set("customer_problems", e.target.value)} maxLength={2000} />
      <TextAreaField id={`${id}-testimonials`} label="Testimonials" value={values.testimonials} onChange={(e) => set("testimonials", e.target.value)} maxLength={2000} />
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
          Add text files
        </label>
        <p id={`${id}-files-hint`} className="text-sm text-muted-aa">
          .txt and .md files, up to {MAX_DOCUMENTS} files of {MAX_DOC_CHARS.toLocaleString("en-GB")} characters. They are read in your browser and are not stored.
        </p>
        <input
          ref={fileRef}
          id={`${id}-files`}
          type="file"
          accept=".txt,.md,text/plain,text/markdown"
          multiple
          aria-describedby={`${id}-files-hint`}
          onChange={(e) => void onFiles(e.target.files)}
          disabled={values.documents.length >= MAX_DOCUMENTS}
          className="block min-h-11 w-full text-sm text-ink file:mr-3 file:min-h-11 file:rounded-control file:border file:border-line file:bg-card file:px-4 file:text-sm file:font-medium file:text-primary"
        />
        {fileErrors.length > 0 ? (
          <Alert tone="danger" title="Some files were not added">
            <ul className="list-disc pl-5">
              {fileErrors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </Alert>
        ) : null}
        {values.documents.length > 0 ? (
          <ul className="space-y-2" aria-label="Files added">
            {values.documents.map((d) => (
              <li key={d.name} className="flex items-center justify-between gap-3 rounded-control border border-line bg-background px-3 py-1">
                <span className="flex min-w-0 items-center gap-2 text-sm text-ink">
                  <FileText aria-hidden className="size-4 shrink-0 text-secondary" />
                  <span className="truncate">{d.name}</span>
                  <span className="shrink-0 text-muted-aa">{d.text.length.toLocaleString("en-GB")} characters</span>
                </span>
                <Button variant="ghost" aria-label={`Remove ${d.name}`} onClick={() => set("documents", values.documents.filter((x) => x.name !== d.name))}>
                  <X aria-hidden className="size-4" />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </fieldset>
  );
}
