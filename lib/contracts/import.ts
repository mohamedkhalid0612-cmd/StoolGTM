/** CSV import row contract (PRD v2.2 FR-IMP-1; §13.1 required fields). */
import { z } from "zod";
import { EmailAddress } from "./email";

export const REQUIRED_CSV_COLUMNS = ["company_name", "domain", "country", "source_of_record", "collected_on"] as const;
export const OPTIONAL_CSV_COLUMNS = ["employees", "contact_role", "contact_email", "notes"] as const;

/** Import limits (FR-IMP-6). */
export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 1000;

const blankToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);

/**
 * Shape of one raw CSV row after parsing. Normalization and gate checks happen in
 * lib/domain (WS-BE); this schema only checks presence and basic format.
 * Notes are DATA, never instructions (FR-IMP-7).
 */
export const CsvRow = z.object({
  company_name: z.string().trim().min(1, "company_name missing"),
  domain: z.string().trim().min(1, "domain missing"),
  country: z.string().trim().length(2, "country must be a 2-letter code").transform((s) => s.toUpperCase()),
  source_of_record: z.string().trim().min(1, "source_of_record missing"),
  collected_on: z.iso.date({ message: "collected_on must be YYYY-MM-DD" }),
  employees: z.preprocess(blankToUndefined, z.coerce.number().int().min(0).optional()),
  contact_role: z.preprocess(blankToUndefined, z.string().trim().max(200).optional()),
  contact_email: z.preprocess(blankToUndefined, EmailAddress.optional()),
  notes: z.preprocess(blankToUndefined, z.string().max(2000).optional()),
});
export type CsvRow = z.infer<typeof CsvRow>;
