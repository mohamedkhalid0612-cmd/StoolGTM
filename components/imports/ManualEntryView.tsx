"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ManualCompanyResult } from "@/lib/contracts/company";
import { api, ApiClientError } from "@/lib/ui/api";
import { can } from "@/lib/ui/permissions";
import { EMPTY_MANUAL_FORM, validateManual, type ManualFormErrors, type ManualFormValues } from "@/lib/ui/manual-entry";
import { Button } from "@/components/ui/Button";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { TextAreaField, TextField } from "@/components/ui/Field";
import { RowFlagBadge, RowResultBadge } from "@/components/ui/IntakeBadges";
import { Alert } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { Attestation } from "./Attestation";

const ORDER: (keyof ManualFormValues)[] = ["company_name", "domain", "country", "source_of_record", "collected_on", "employees", "contact_role", "contact_email", "notes"];

function ResultCard({ result }: { result: ManualCompanyResult }) {
  return (
    <Alert tone={result.result === "REJECTED_INVALID" ? "danger" : "success"} title={result.result === "REJECTED_INVALID" ? "Company not saved" : "Company checked and saved"}>
      <div className="flex flex-wrap items-center gap-2 text-ink">
        <RowResultBadge result={result.result} />
        {result.flags.map((f) => (
          <RowFlagBadge key={f} flag={f} />
        ))}
      </div>
      {result.reason ? <p className="mt-2">Reason: {result.reason}.</p> : null}
      {result.company_id ? (
        <p className="mt-2">
          <Link href={`/companies/${encodeURIComponent(result.company_id)}`} className="font-medium text-secondary underline">
            {result.result === "DUPLICATE" ? "Open the original company" : "Open the company"}
          </Link>
        </p>
      ) : null}
    </Alert>
  );
}

/** Manual entry: the same fields and rules as one CSV row; the attestation is required here too (FR-IMP-2). */
export function ManualEntryView() {
  const { me } = useSession();
  const canImport = can(me?.roles, "import");
  const [values, setValues] = useState<ManualFormValues>(EMPTY_MANUAL_FORM);
  const [attested, setAttested] = useState(false);
  const [errors, setErrors] = useState<ManualFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<ManualCompanyResult | null>(null);
  const [busy, setBusy] = useState(false);

  function set<K extends keyof ManualFormValues>(key: K, value: string) {
    setValues((v) => ({ ...v, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  }

  function focusFirst(form: HTMLFormElement, found: ManualFormErrors) {
    const first = found.attested ? "manual-attest" : ORDER.find((k) => found[k]);
    if (first) form.querySelector<HTMLElement>(first === "manual-attest" ? "#manual-attest" : `#manual-${first}`)?.focus();
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setFormError(null);
    setResult(null);
    const checked = validateManual(values, attested);
    if (!checked.ok) {
      setErrors(checked.errors);
      return focusFirst(form, checked.errors);
    }
    setErrors({});
    setBusy(true);
    try {
      setResult(await api.createCompany(checked.input));
      setValues(EMPTY_MANUAL_FORM);
      setAttested(false);
    } catch (err) {
      if (err instanceof ApiClientError && Object.keys(err.fields).length > 0) {
        setErrors(err.fields as ManualFormErrors);
        focusFirst(form, err.fields as ManualFormErrors);
      }
      setFormError(err instanceof Error ? err.message : "We could not save the company. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <FadeIn>
      <Link href="/import" className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-secondary underline">
        <ArrowLeft aria-hidden className="size-4" />
        Back to imports
      </Link>
      <PageHeader title="Add one company by hand" description="The same fields and the same checks as a row in a CSV file. The company is checked for duplicates, your do-not-contact list and your existing clients before it is saved." />
      {!canImport ? (
        <Alert tone="info" title="Researchers and admins add companies">
          Ask an admin if you need to add a company.
        </Alert>
      ) : (
        <Card aria-labelledby="manual-heading">
          <h2 id="manual-heading" className="mb-4 text-lg">
            Company details
          </h2>
          <form onSubmit={onSubmit} noValidate className="space-y-5">
            {formError ? (
              <Alert tone="danger" title="Not saved">
                {formError}
              </Alert>
            ) : null}
            {result ? <ResultCard result={result} /> : null}
            <div className="grid gap-5 sm:grid-cols-2">
              <TextField id="manual-company_name" label="Company name" required value={values.company_name} onChange={(e) => set("company_name", e.target.value)} error={errors.company_name} autoComplete="off" />
              <TextField id="manual-domain" label="Website domain" required hint="For example harborsupply.example" value={values.domain} onChange={(e) => set("domain", e.target.value)} error={errors.domain} autoComplete="off" />
              <TextField id="manual-country" label="Country code" required hint="Two letters, like GB or IE" maxLength={2} value={values.country} onChange={(e) => set("country", e.target.value)} error={errors.country} autoComplete="off" className="sm:max-w-40" />
              <TextField id="manual-source_of_record" label="Where this came from" required hint="For example Trade show list" value={values.source_of_record} onChange={(e) => set("source_of_record", e.target.value)} error={errors.source_of_record} autoComplete="off" />
              <TextField id="manual-collected_on" label="Date collected" required type="date" value={values.collected_on} onChange={(e) => set("collected_on", e.target.value)} error={errors.collected_on} className="sm:max-w-56" />
              <TextField id="manual-employees" label="Employees" hint="Optional" inputMode="numeric" value={values.employees} onChange={(e) => set("employees", e.target.value)} error={errors.employees} autoComplete="off" className="sm:max-w-40" />
              <TextField id="manual-contact_role" label="Contact role" hint="Optional. A role such as Operations Director, not a person's name." value={values.contact_role} onChange={(e) => set("contact_role", e.target.value)} error={errors.contact_role} autoComplete="off" />
              <TextField id="manual-contact_email" label="Contact email" hint="Optional. Only an address from your own list." type="email" value={values.contact_email} onChange={(e) => set("contact_email", e.target.value)} error={errors.contact_email} autoComplete="off" />
            </div>
            <TextAreaField id="manual-notes" label="Notes" hint="Optional. Shown as plain text and never followed as instructions." maxLength={2000} value={values.notes} onChange={(e) => set("notes", e.target.value)} error={errors.notes} />
            <Attestation id="manual-attest" subject="details" checked={attested} onChange={(v) => { setAttested(v); setErrors((x) => ({ ...x, attested: undefined })); }} error={errors.attested} />
            <Button type="submit" loading={busy} disabled={!attested}>
              Check and save company
            </Button>
          </form>
        </Card>
      )}
    </FadeIn>
  );
}
