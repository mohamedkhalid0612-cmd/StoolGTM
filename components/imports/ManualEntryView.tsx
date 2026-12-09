"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ManualCompanyResult } from "@/lib/contracts/company";
import { api, ApiClientError } from "@/lib/ui/api";
import { can } from "@/lib/ui/permissions";
import { EMPTY_MANUAL_FORM, validateManual, type ManualFormErrors, type ManualFormValues } from "@/lib/ui/manual-entry";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { RowFlagBadge, RowResultBadge } from "@/components/ui/IntakeBadges";
import { useSession } from "@/components/shell/SessionProvider";
import { Attestation } from "./Attestation";
import { HowChecksCard } from "./HowChecksCard";
import { BACK_LINK, Banner, Btn, TextAreaInput, TextInput } from "./parts";

const ORDER: (keyof ManualFormValues)[] = ["company_name", "domain", "country", "source_of_record", "collected_on", "employees", "contact_role", "contact_email", "notes"];

/** The answer of the save, at the top of the form. A duplicate is a neutral "Already in your list" (Import choice T2); every other result keeps its own title. */
const ResultBox = ({ result, boxRef }: { result: ManualCompanyResult; boxRef: React.Ref<HTMLDivElement> }) => {
  const tone = result.result === "REJECTED_INVALID" ? "danger" : result.result === "DUPLICATE" ? "info" : "ok";
  const title = result.result === "REJECTED_INVALID" ? "Company not saved" : result.result === "DUPLICATE" ? "Already in your list" : "Company checked and saved";
  return (
    <Banner ref={boxRef} tone={tone} title={title} tabIndex={-1} aria-label="Result of the company you just saved" className="outline-offset-2">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-ink">
        <RowResultBadge result={result.result} />
        {result.flags.map((f) => (
          <RowFlagBadge key={f} flag={f} />
        ))}
      </div>
      {result.reason ? <p>Reason: {result.reason}.</p> : null}
      {result.company_id ? (
        <p>
          <Link href={`/companies/${encodeURIComponent(result.company_id)}`} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-[3px]">
            {result.result === "DUPLICATE" ? "Open the original company" : "Open the company"}
          </Link>
        </p>
      ) : null}
    </Banner>
  );
};

/** Manual entry: the same fields and rules as one CSV row; the attestation is required here too (FR-IMP-2). Form 8 of 12 columns beside "How the checks work" 4 (Import choice M1). */
export function ManualEntryView() {
  const { me } = useSession();
  const canImport = can(me?.roles, "import");
  const [values, setValues] = useState<ManualFormValues>(EMPTY_MANUAL_FORM);
  const [attested, setAttested] = useState(false);
  const [errors, setErrors] = useState<ManualFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<ManualCompanyResult | null>(null);
  const [busy, setBusy] = useState(false);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // After a save the focus moves to the result box, because the button turns off while it saves.
    if (result) resultRef.current?.focus();
  }, [result]);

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
      <Link href="/import" className={BACK_LINK}>
        <ArrowLeft aria-hidden className="size-4" />
        Back to imports
      </Link>
      <PageHeader title="Add one company by hand" description="The same fields and the same checks as a row in a CSV file, run before anything is saved." />
      {!canImport ? (
        <Banner tone="info" title="Researchers and admins add companies">
          Ask an admin if you need to add a company.
        </Banner>
      ) : (
        <BentoGrid>
          <BentoCell span={{ xl: 8 }}>
            <BentoCard title="Company details" bodyClassName="gap-4">
              <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
                {formError ? (
                  <Banner tone="danger" title="Not saved">
                    <p>{formError}</p>
                  </Banner>
                ) : null}
                {result ? <ResultBox result={result} boxRef={resultRef} /> : null}
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <TextInput id="manual-company_name" label="Company name" required value={values.company_name} onChange={(e) => set("company_name", e.target.value)} error={errors.company_name} autoComplete="off" />
                  <TextInput id="manual-domain" label="Website domain" required hint="For example harborsupply.example" value={values.domain} onChange={(e) => set("domain", e.target.value)} error={errors.domain} autoComplete="off" />
                  <TextInput id="manual-country" label="Country code" required hint="Two letters, like GB or IE" maxLength={2} value={values.country} onChange={(e) => set("country", e.target.value)} error={errors.country} autoComplete="off" wrapClassName="sm:max-w-40" />
                  <TextInput id="manual-source_of_record" label="Where this came from" required hint="For example Trade show list" value={values.source_of_record} onChange={(e) => set("source_of_record", e.target.value)} error={errors.source_of_record} autoComplete="off" />
                  <TextInput id="manual-collected_on" label="Date collected" required type="date" value={values.collected_on} onChange={(e) => set("collected_on", e.target.value)} error={errors.collected_on} wrapClassName="sm:max-w-56" />
                  <TextInput id="manual-employees" label="Employees" hint="Optional" inputMode="numeric" value={values.employees} onChange={(e) => set("employees", e.target.value)} error={errors.employees} autoComplete="off" wrapClassName="sm:max-w-40" />
                  <TextInput id="manual-contact_role" label="Contact role" hint="Optional. A role such as Operations Director, not a person's name." value={values.contact_role} onChange={(e) => set("contact_role", e.target.value)} error={errors.contact_role} autoComplete="off" />
                  <TextInput id="manual-contact_email" label="Contact email" hint="Optional. Only an address from your own list." type="email" value={values.contact_email} onChange={(e) => set("contact_email", e.target.value)} error={errors.contact_email} autoComplete="off" />
                </div>
                <TextAreaInput id="manual-notes" label="Notes" hint="Optional. Shown as plain text and never followed as instructions." maxLength={2000} value={values.notes} onChange={(e) => set("notes", e.target.value)} error={errors.notes} />
                <Attestation
                  id="manual-attest"
                  subject="details"
                  checked={attested}
                  onChange={(v) => {
                    setAttested(v);
                    setErrors((x) => ({ ...x, attested: undefined }));
                  }}
                  error={errors.attested}
                />
                <div>
                  <Btn type="submit" loading={busy} disabled={!attested}>
                    Check and save company
                  </Btn>
                </div>
              </form>
            </BentoCard>
          </BentoCell>
          <BentoCell span={{ xl: 4 }}>
            <HowChecksCard />
          </BentoCell>
        </BentoGrid>
      )}
    </FadeIn>
  );
}
