/** Manual entry form values and validation (FR-IMP-2). Same rules as one CSV row; owner: WS-FE. */
import { ManualCompanyInput } from "@/lib/contracts/company";

export interface ManualFormValues {
  company_name: string;
  domain: string;
  country: string;
  source_of_record: string;
  collected_on: string;
  employees: string;
  contact_role: string;
  contact_email: string;
  notes: string;
}

export const EMPTY_MANUAL_FORM: ManualFormValues = {
  company_name: "",
  domain: "",
  country: "",
  source_of_record: "",
  collected_on: "",
  employees: "",
  contact_role: "",
  contact_email: "",
  notes: "",
};

export type ManualFormErrors = Partial<Record<keyof ManualFormValues | "attested", string>>;

const FRIENDLY: Partial<Record<keyof ManualFormValues, string>> = {
  company_name: "Enter the company name",
  domain: "Enter the company's website domain, like harborsupply.example",
  country: "Enter the 2-letter country code, like GB",
  source_of_record: "Say where this information came from, like “Trade show list”",
  collected_on: "Enter the date you collected it (YYYY-MM-DD)",
  employees: "Enter a whole number, or leave it empty",
};

/** Returns the API input, or per-field messages in plain English. */
export function validateManual(v: ManualFormValues, attested: boolean): { ok: true; input: ManualCompanyInput } | { ok: false; errors: ManualFormErrors } {
  const employees = v.employees.trim();
  const candidate = {
    company_name: v.company_name,
    domain: v.domain,
    country: v.country.trim().toUpperCase(),
    source_of_record: v.source_of_record,
    collected_on: v.collected_on,
    employees: employees === "" ? undefined : /^\d+$/.test(employees) ? Number(employees) : Number.NaN,
    contact_role: v.contact_role.trim() || undefined,
    contact_email: v.contact_email.trim() || undefined,
    notes: v.notes || undefined,
    attested: attested ? true : undefined,
  };
  const parsed = ManualCompanyInput.safeParse(candidate);
  if (parsed.success) return { ok: true, input: parsed.data };
  const errors: ManualFormErrors = {};
  for (const issue of parsed.error.issues) {
    const key = String(issue.path[0]) as keyof ManualFormValues | "attested";
    if (errors[key]) continue;
    errors[key] = key === "attested" ? "Tick the box to confirm the data may be used before saving" : (FRIENDLY[key as keyof ManualFormValues] ?? issue.message);
  }
  return { ok: false, errors };
}
