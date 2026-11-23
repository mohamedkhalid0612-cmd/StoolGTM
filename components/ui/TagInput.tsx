"use client";

import { useId, useState } from "react";
import { Plus, X } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { Button } from "./Button";
import { FieldError, INPUT_CLASS } from "./Field";

export type Normalised = { value: string } | { error: string };

/**
 * A list of short text values (industries, country codes, exclusions). Enter or comma adds; the Add button
 * does the same; text left in the box is added on blur. Each chip has a labelled remove button.
 */
export function TagInput({
  label,
  hint,
  error,
  values,
  onChange,
  normalise = (raw) => (raw.trim() ? { value: raw.trim() } : { error: "Enter a value" }),
  addLabel,
  placeholder,
  disabled,
  id,
}: {
  label: string;
  hint?: string;
  error?: string;
  values: string[];
  onChange: (next: string[]) => void;
  normalise?: (raw: string) => Normalised;
  addLabel: string;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
}) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const listId = `${inputId}-list`;
  const [draft, setDraft] = useState("");
  const [draftError, setDraftError] = useState<string | undefined>();
  const shownError = draftError ?? error;
  const describedBy = [hint ? hintId : null, shownError ? errorId : null].filter(Boolean).join(" ") || undefined;

  function commit(raw: string): boolean {
    if (!raw.trim()) return true;
    const result = normalise(raw);
    if ("error" in result) {
      setDraftError(result.error);
      return false;
    }
    setDraftError(undefined);
    if (!values.some((v) => v.toLowerCase() === result.value.toLowerCase())) onChange([...values, result.value]);
    setDraft("");
    return true;
  }

  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={inputId}
          className={cx(INPUT_CLASS, "min-w-0 flex-1")}
          value={draft}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            setDraft(e.target.value);
            setDraftError(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              commit(draft);
            }
          }}
          onBlur={() => {
            if (draft.trim()) commit(draft);
          }}
        />
        <Button variant="secondary" onClick={() => commit(draft)} disabled={disabled} aria-label={addLabel}>
          <Plus aria-hidden className="size-4" />
          <span className="hidden sm:inline">Add</span>
        </Button>
      </div>
      {hint ? (
        <p id={hintId} className="text-sm text-muted-aa">
          {hint}
        </p>
      ) : null}
      <FieldError id={errorId} message={shownError} />
      <ul id={listId} aria-label={`${label}: added values`} className="flex flex-wrap gap-2 pt-1">
        {values.map((v) => (
          <li key={v} className="inline-flex items-center gap-1 rounded-full border border-line bg-background py-1 pr-1 pl-3 text-sm text-ink">
            {v}
            <button
              type="button"
              disabled={disabled}
              aria-label={`Remove ${v} from ${label}`}
              className="inline-flex size-7 items-center justify-center rounded-full hover:bg-primary/10 disabled:opacity-50"
              onClick={() => onChange(values.filter((x) => x !== v))}
            >
              <X aria-hidden className="size-4" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
