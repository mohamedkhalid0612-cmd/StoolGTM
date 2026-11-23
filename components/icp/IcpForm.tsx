"use client";

import { useMemo, useRef, useState } from "react";
import { Save } from "lucide-react";
import type { IcpSignal, IcpVersion } from "@/lib/contracts/icp";
import { api, ApiClientError } from "@/lib/ui/api";
import {
  formFieldFor,
  icpRules,
  normaliseCountry,
  validateIcpForm,
  type IcpFieldKey,
  type IcpFormErrors,
  type IcpFormValues,
} from "@/lib/ui/icp";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { CheckboxGroup, TextField } from "@/components/ui/Field";
import { Alert } from "@/components/ui/States";
import { TagInput } from "@/components/ui/TagInput";

const FIELD_IDS: Record<IcpFieldKey, string> = {
  industries: "icp-industries",
  countries: "icp-countries",
  employeesMin: "icp-employees-min",
  employeesMax: "icp-employees-max",
  signals: "icp-signals",
  exclusions: "icp-exclusions",
  freshnessMonths: "icp-freshness",
};
const FIELD_ORDER: IcpFieldKey[] = ["industries", "countries", "employeesMin", "employeesMax", "signals", "exclusions", "freshnessMonths"];

const SIGNAL_OPTIONS: { value: IcpSignal; label: string; description: string }[] = [
  { value: "expansion", label: "Expansion", description: "New sites, new markets or growth announced on the company's own website." },
  { value: "hiring", label: "Hiring", description: "Open roles listed on the company's own website." },
];

export function IcpForm({
  initial,
  readOnly,
  nextVersion,
  onSaved,
}: {
  initial: IcpFormValues;
  readOnly: boolean;
  nextVersion: number;
  onSaved: (version: IcpVersion) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [values, setValues] = useState<IcpFormValues>(initial);
  const [errors, setErrors] = useState<IcpFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = <K extends IcpFieldKey>(key: K, value: IcpFormValues[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  // FR-ICP-2: show each criterion as a testable rule mapped to one scoring criterion.
  const rules = useMemo(() => {
    const result = validateIcpForm(values);
    return result.ok ? icpRules(result.input) : null;
  }, [values]);

  function focusFirst(found: IcpFormErrors) {
    const first = FIELD_ORDER.find((k) => found[k]);
    if (first) formRef.current?.querySelector<HTMLElement>(`#${FIELD_IDS[first]}`)?.focus();
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const result = validateIcpForm(values);
    if (!result.ok) {
      setErrors(result.errors);
      focusFirst(result.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      onSaved(await api.saveIcp(result.input));
    } catch (err) {
      if (err instanceof ApiClientError && Object.keys(err.fields).length > 0) {
        const mapped: IcpFormErrors = {};
        for (const [field, message] of Object.entries(err.fields)) {
          const key = formFieldFor(field);
          if (key) mapped[key] = message;
        }
        setErrors(mapped);
        setFormError(err.message);
        focusFirst(mapped);
      } else {
        setFormError(err instanceof Error ? err.message : "We could not save the ICP. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="space-y-6" aria-label="Ideal customer profile">
      {formError ? <Alert tone="danger" title="The ICP was not saved">{formError}</Alert> : null}

      <Card aria-labelledby="who-heading" className="space-y-5">
        <h2 id="who-heading" className="text-lg">
          Who you sell to
        </h2>
        <TagInput
          id={FIELD_IDS.industries}
          label="Industries"
          hint="Press Enter after each one, for example Logistics or Food manufacturing."
          values={values.industries}
          onChange={(v) => set("industries", v)}
          error={errors.industries}
          addLabel="Add industry"
          disabled={readOnly}
          normalise={(raw) => (raw.trim().length > 100 ? { error: "Use 100 characters or fewer" } : { value: raw.trim() })}
        />
        <TagInput
          id={FIELD_IDS.countries}
          label="Countries"
          hint="Two-letter country codes, such as GB, US or IN."
          values={values.countries}
          onChange={(v) => set("countries", v)}
          error={errors.countries}
          addLabel="Add country"
          placeholder="GB"
          disabled={readOnly}
          normalise={(raw) => {
            const code = normaliseCountry(raw);
            return code ? { value: code } : { error: "Use a two-letter country code, such as GB" };
          }}
        />
        <fieldset className="space-y-1.5" disabled={readOnly}>
          <legend className="text-sm font-medium text-ink">Company size (employees)</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              id={FIELD_IDS.employeesMin}
              label="Minimum"
              inputMode="numeric"
              autoComplete="off"
              value={values.employeesMin}
              onChange={(e) => set("employeesMin", e.target.value)}
              error={errors.employeesMin}
            />
            <TextField
              id={FIELD_IDS.employeesMax}
              label="Maximum"
              inputMode="numeric"
              autoComplete="off"
              value={values.employeesMax}
              onChange={(e) => set("employeesMax", e.target.value)}
              error={errors.employeesMax}
            />
          </div>
        </fieldset>
      </Card>

      <Card aria-labelledby="evidence-heading" className="space-y-5">
        <h2 id="evidence-heading" className="text-lg">
          What counts as a good fit
        </h2>
        <CheckboxGroup
          idPrefix={FIELD_IDS.signals}
          legend="Signals to look for"
          hint="Optional. Each signal you choose becomes a scored criterion, decided only by cited evidence."
          options={SIGNAL_OPTIONS}
          value={values.signals}
          onChange={(v) => set("signals", v)}
          error={errors.signals}
          disabled={readOnly}
        />
        <TagInput
          id={FIELD_IDS.exclusions}
          label="Exclusions"
          hint="Optional. Companies or kinds of company to skip, such as Recruitment agencies."
          values={values.exclusions}
          onChange={(v) => set("exclusions", v)}
          error={errors.exclusions}
          addLabel="Add exclusion"
          disabled={readOnly}
          normalise={(raw) => (raw.trim().length > 200 ? { error: "Use 200 characters or fewer" } : { value: raw.trim() })}
        />
        <TextField
          id={FIELD_IDS.freshnessMonths}
          label="Evidence freshness limit (months)"
          hint="Findings older than this are marked Stale and do not count. Default 12."
          inputMode="numeric"
          autoComplete="off"
          className="sm:max-w-xs"
          value={values.freshnessMonths}
          onChange={(e) => set("freshnessMonths", e.target.value)}
          error={errors.freshnessMonths}
          disabled={readOnly}
        />
      </Card>

      <Card aria-labelledby="rules-heading" className="space-y-3">
        <h2 id="rules-heading" className="text-lg">
          Scoring rules this creates
        </h2>
        {rules ? (
          <ul className="space-y-2">
            {rules.map((r) => (
              <li key={r.criterionId} className="rounded-control border border-line bg-background p-3 text-sm">
                <span className="font-medium text-ink">{r.title}</span>
                <span className="text-muted-aa"> · {r.criterionId}</span>
                <span className="block text-muted-aa">{r.rule}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-aa">Complete the fields above to see each rule and the scoring criterion it maps to.</p>
        )}
        <p className="text-sm text-muted-aa">Countries and exclusions are applied as filters before scoring.</p>
      </Card>

      {readOnly ? (
        <Alert tone="info" title="View only">
          Only an admin can change the ICP.
        </Alert>
      ) : (
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" loading={busy}>
            <Save aria-hidden className="size-4" />
            Save as version {nextVersion}
          </Button>
          <p className="text-sm text-muted-aa">Saving never overwrites. It adds a new version, and earlier scores keep the version they used.</p>
        </div>
      )}
    </form>
  );
}
