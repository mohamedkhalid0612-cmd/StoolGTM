"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { CustomerType, IcpSection, IcpSignal, IcpVersion } from "@/lib/contracts/icp";
import { api, ApiClientError } from "@/lib/ui/api";
import { buildSectionSave, CUSTOMER_TYPE_LABEL, initialEditor, SECTION_META, SIGNAL_LABEL, type EditorState } from "@/lib/ui/icp-sections";
import { maxAfterMinChange, maxOptions, minOptions } from "@/lib/ui/size";
import { PillButton } from "@/components/ui/Pill";
import { PrimaryButton } from "./parts";
import { CheckboxGroup, FieldError, INPUT_CLASS, TextAreaField, TextField } from "@/components/ui/Field";

const SIGNAL_OPTIONS: { value: IcpSignal; label: string; description: string }[] = [
  { value: "expansion", label: SIGNAL_LABEL.expansion, description: "New sites, new markets or growth announced on the company's own website." },
  { value: "hiring", label: SIGNAL_LABEL.hiring, description: "Open roles listed on the company's own website." },
];

function SizeSelect({ id, label, value, options, onChange, invalid }: { id: string; label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; invalid: boolean }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      <select id={id} value={value} aria-invalid={invalid || undefined} onChange={(e) => onChange(e.target.value)} className={INPUT_CLASS}>
        <option value="">Choose…</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * The fields for ONE section, shared by "Edit" on a section card and by the answer fields of the missing-information card.
 * Saving posts the whole ICP with this section changed and `base_version`; the server decides every label (a value you type is From you).
 */
export function SectionEditor({
  version,
  section,
  label,
  submitLabel = "Save",
  autoFocus,
  onSaved,
  onCancel,
}: {
  version: IcpVersion;
  section: IcpSection;
  /** Replaces the field label, for example with the question being answered. */
  label?: string;
  submitLabel?: string;
  autoFocus?: boolean;
  onSaved: (saved: IcpVersion) => void;
  onCancel?: () => void;
}) {
  const meta = SECTION_META[section];
  const id = useId();
  const root = useRef<HTMLFormElement>(null);
  const [state, setState] = useState<EditorState>(() => initialEditor(version, section));
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const fieldLabel = label ?? meta.fieldLabel;

  useEffect(() => {
    if (autoFocus) root.current?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, [autoFocus]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const built = buildSectionSave(version, section, state);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError(undefined);
    setBusy(true);
    try {
      onSaved(await api.saveIcp(built.input));
      setBusy(false);
    } catch (err) {
      setError(err instanceof ApiClientError || err instanceof Error ? err.message : "We could not save this. Please try again.");
      setBusy(false);
    }
  }

  const errId = `${id}-error`;
  return (
    <form ref={root} onSubmit={(e) => void submit(e)} noValidate className="space-y-3">
      {meta.kind === "lines" ? (
        <TextAreaField
          id={`${id}-f`}
          label={fieldLabel}
          hint={`Up to ${meta.maxItems} items. Whatever you type here is marked From you.`}
          value={state.text}
          onChange={(e) => setState({ ...state, text: e.target.value })}
          error={error}
        />
      ) : meta.kind === "countries" ? (
        <TextField id={`${id}-f`} label={fieldLabel} placeholder={meta.placeholder} autoComplete="off" value={state.text} onChange={(e) => setState({ ...state, text: e.target.value })} error={error} />
      ) : meta.kind === "employees" ? (
        <fieldset className="space-y-1.5" aria-describedby={error ? errId : undefined}>
          {/* A custom label already says it ("... Choose the minimum and the maximum."), so the suffix goes only on the standard label. */}
          <legend className="text-sm font-medium text-ink">{label ? fieldLabel : `${fieldLabel}: choose the minimum and the maximum`}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <SizeSelect id={`${id}-min`} label="Minimum employees" value={state.min} options={minOptions(initialEditor(version, section).min)} onChange={(min) => setState({ ...state, min, max: maxAfterMinChange(min, state.max) })} invalid={!!error} />
            <SizeSelect id={`${id}-max`} label="Maximum employees" value={state.max} options={maxOptions(state.min, initialEditor(version, section).max)} onChange={(max) => setState({ ...state, max })} invalid={!!error} />
          </div>
          <FieldError id={errId} message={error} />
        </fieldset>
      ) : meta.kind === "signals" ? (
        <CheckboxGroup idPrefix={`${id}-f`} legend={fieldLabel} options={SIGNAL_OPTIONS} value={state.signals} onChange={(signals) => setState({ ...state, signals })} error={error} />
      ) : (
        <fieldset className="space-y-1" aria-describedby={error ? errId : undefined}>
          <legend className="text-sm font-medium text-ink">{fieldLabel}</legend>
          {(["B2B", "B2C", "B2B2C", "OTHER"] as CustomerType[]).map((t) => (
            <label key={t} className="flex min-h-11 cursor-pointer items-center gap-3 px-1">
              <input type="radio" name={`${id}-ctype`} className="size-5 accent-brand" checked={state.ctype === t} onChange={() => setState({ ...state, ctype: t })} />
              <span className="text-sm text-ink">{CUSTOMER_TYPE_LABEL[t]}</span>
            </label>
          ))}
          <FieldError id={errId} message={error} />
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2.5">
        <PrimaryButton type="submit" loading={busy}>
          {submitLabel}
        </PrimaryButton>
        {onCancel ? (
          <PillButton variant="sunken" onClick={onCancel} disabled={busy}>
            Cancel
          </PillButton>
        ) : null}
      </div>
    </form>
  );
}
