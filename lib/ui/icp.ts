/**
 * ICP form helpers (FR-ICP-1, FR-ICP-2). Pure functions, no React: easy to test.
 * The contract schema (lib/contracts/icp.ts) stays the single source of validation truth; this file only
 * turns text fields into the contract shape and maps issues to field-level messages (T-M1-05).
 */
import { CRITERION_IDS, IcpInput, type CriterionId, type IcpSignal } from "@/lib/contracts/icp";

export interface IcpFormValues {
  industries: string[];
  countries: string[];
  employeesMin: string;
  employeesMax: string;
  signals: IcpSignal[];
  exclusions: string[];
  freshnessMonths: string;
}

export type IcpFieldKey = keyof IcpFormValues;
export type IcpFormErrors = Partial<Record<IcpFieldKey, string>>;

export const EMPTY_ICP_FORM: IcpFormValues = {
  industries: [],
  countries: [],
  employeesMin: "",
  employeesMax: "",
  signals: [],
  exclusions: [],
  freshnessMonths: "12", // PRD FR-ICP-1: default 12 months
};

const FIELD_BY_PATH: Record<string, IcpFieldKey> = {
  industries: "industries",
  countries: "countries",
  employees_min: "employeesMin",
  employees_max: "employeesMax",
  signals: "signals",
  exclusions: "exclusions",
  freshness_months: "freshnessMonths",
};

/** Map a server field name (contract naming) to a form field key. */
export function formFieldFor(serverField: string): IcpFieldKey | null {
  return FIELD_BY_PATH[serverField] ?? null;
}

export function icpToForm(criteria: IcpInput): IcpFormValues {
  return {
    industries: [...criteria.industries],
    countries: [...criteria.countries],
    employeesMin: criteria.employees_min === undefined ? "" : String(criteria.employees_min),
    employeesMax: criteria.employees_max === undefined ? "" : String(criteria.employees_max),
    signals: [...criteria.signals],
    exclusions: [...criteria.exclusions],
    freshnessMonths: String(criteria.freshness_months),
  };
}

const WHOLE_NUMBER = /^\d+$/;

export type IcpValidation = { ok: true; input: IcpInput } | { ok: false; errors: IcpFormErrors };

export function validateIcpForm(values: IcpFormValues): IcpValidation {
  const errors: IcpFormErrors = {};

  const parseCount = (raw: string, key: IcpFieldKey, missing: string, invalid: string): number | undefined => {
    const text = raw.trim();
    if (text === "") {
      errors[key] = missing;
      return undefined;
    }
    if (!WHOLE_NUMBER.test(text) || Number(text) < 1) {
      errors[key] = invalid;
      return undefined;
    }
    return Number(text);
  };

  // CR-005: the size range is optional. Both numbers, or neither (then the ICP has no size rule and size is not scored).
  const minBlank = values.employeesMin.trim() === "";
  const maxBlank = values.employeesMax.trim() === "";
  let employeesMin: number | undefined;
  let employeesMax: number | undefined;
  if (minBlank !== maxBlank) {
    if (minBlank) errors.employeesMin = "Enter the minimum too, or clear the maximum";
    else errors.employeesMax = "Enter the maximum too, or clear the minimum";
  } else if (!minBlank) {
    employeesMin = parseCount(values.employeesMin, "employeesMin", "Enter the minimum number of employees", "Use a whole number of 1 or more");
    employeesMax = parseCount(values.employeesMax, "employeesMax", "Enter the maximum number of employees", "Use a whole number of 1 or more");
  }
  const freshness = parseCount(values.freshnessMonths, "freshnessMonths", "Enter how many months of evidence to accept", "Use a whole number of months, 1 to 60");

  const parsed = IcpInput.safeParse({
    industries: values.industries,
    countries: values.countries,
    ...(employeesMin !== undefined && employeesMax !== undefined ? { employees_min: employeesMin, employees_max: employeesMax } : {}),
    signals: values.signals,
    exclusions: values.exclusions,
    freshness_months: freshness ?? 12,
  });

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = FIELD_BY_PATH[String(issue.path[0])];
      if (!key || errors[key]) continue;
      errors[key] = key === "freshnessMonths" ? "Use a whole number of months, 1 to 60" : issue.message;
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  if (!parsed.success) return { ok: false, errors: { industries: "Check the form and try again" } };
  return { ok: true, input: parsed.data };
}

export interface IcpRule {
  criterionId: CriterionId;
  title: string;
  rule: string;
}

/**
 * FR-ICP-2: each criterion is shown as a testable rule mapped to one scoring criterion id.
 * Countries and exclusions are gates and filters, not scored criteria, so they are listed separately.
 */
export function icpRules(input: IcpInput): IcpRule[] {
  const rules: IcpRule[] = [{ criterionId: "C1_industry", title: "Industry", rule: `Industry is one of: ${input.industries.join(", ")}` }];
  if (input.employees_min !== undefined && input.employees_max !== undefined) {
    rules.push({ criterionId: "C2_size", title: "Company size", rule: `Employees between ${input.employees_min} and ${input.employees_max}` });
  }
  if (input.signals.includes("expansion")) {
    rules.push({ criterionId: "C3_expansion", title: "Expansion signal", rule: `Cited expansion evidence from the last ${input.freshness_months} months` });
  }
  if (input.signals.includes("hiring")) {
    rules.push({ criterionId: "C4_hiring", title: "Hiring signal", rule: `Cited hiring evidence from the last ${input.freshness_months} months` });
  }
  return rules.sort((a, b) => CRITERION_IDS.indexOf(a.criterionId) - CRITERION_IDS.indexOf(b.criterionId));
}

/** Normalise a country code the way the contract does (two letters, upper case). Returns null if invalid. */
export function normaliseCountry(raw: string): string | null {
  const code = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}
