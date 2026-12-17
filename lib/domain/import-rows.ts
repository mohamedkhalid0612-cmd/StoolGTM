/**
 * CSV parsing and per-row validation (PRD v2.2 FR-IMP-1, FR-IMP-5, FR-IMP-6). Pure: no database, no network.
 * UTF-8 with an optional BOM; header row required; limits 5 MB and 1,000 data rows.
 * Cells are kept exactly as written (a cell starting with = + - @ stays data; it is never evaluated, FR-IMP-7).
 */
import Papa from "papaparse";
import { z } from "zod";
import { EMAIL_REGEX } from "@/lib/contracts/email";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, OPTIONAL_CSV_COLUMNS, REQUIRED_CSV_COLUMNS } from "@/lib/contracts/import";
import { normalizeCompanyDomain, normalizeCompanyNumber, normalizeEmail } from "./normalize";

export class CsvFileError extends Error {
  constructor(message: string, readonly fields?: Record<string, string>) {
    super(message);
    this.name = "CsvFileError";
  }
}

/** Raw cells of one data row keyed by lower-case header. */
export type RawRow = Record<string, string | undefined>;

export interface ParsedCsv {
  /** Data rows in file order; row_number = index + 1 (blank lines are skipped and not counted). */
  rows: RawRow[];
  /** Row index (0-based) -> plain-English problem found by the parser (wrong number of columns). */
  rowProblems: Map<number, string>;
}

/**
 * `maxRows` is the row limit of one file. It defaults to the standard 1,000 (FR-CAP-1). The import service passes no limit here and checks the organization's own number with the cap
 * helper instead (so a file that is too long is the plain `CAP_REACHED` answer, M6).
 */
export function parseCsv(text: string, maxRows: number = IMPORT_MAX_ROWS): ParsedCsv {
  if (new TextEncoder().encode(text).length > IMPORT_MAX_BYTES) throw new CsvFileError(`The file is larger than ${IMPORT_MAX_BYTES / (1024 * 1024)} MB`);
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  if (body.trim() === "") throw new CsvFileError("The file is empty");

  const res = Papa.parse<RawRow>(body, {
    header: true,
    delimiter: ",",
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim().toLowerCase(),
  });

  if (res.errors.some((e) => e.type === "Quotes")) throw new CsvFileError("The file has a quote that is never closed, so the rows cannot be read safely");

  const fields = (res.meta.fields ?? []).filter(Boolean);
  const missing = REQUIRED_CSV_COLUMNS.filter((c) => !fields.includes(c));
  if (missing.length > 0) {
    throw new CsvFileError(`Missing required column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}`, Object.fromEntries(missing.map((m) => [m, "This column is required"])));
  }
  if (res.data.length === 0) throw new CsvFileError("The file has a header row but no company rows");
  if (res.data.length > maxRows) throw new CsvFileError(`The file has ${res.data.length} rows; the limit is ${maxRows} rows per import`);

  const rowProblems = new Map<number, string>();
  for (const e of res.errors) {
    if (e.type === "FieldMismatch" && typeof e.row === "number") rowProblems.set(e.row, e.code === "TooManyFields" ? "row has more columns than the header" : "row has fewer columns than the header");
  }
  return { rows: res.data, rowProblems };
}

export interface CleanRow {
  name: string;
  domain: string;
  country: string;
  companyNumber: string | null;
  employees: number | null;
  sourceOfRecord: string;
  collectedOn: string;
  contactRole: string | null;
  /** Normalized (trimmed, lower-case); may be syntactically invalid: the gates classify it. */
  contactEmail: string | null;
  notes: string | null;
}

export type RowValidation = { ok: true; row: CleanRow } | { ok: false; reason: string };

const cell = (raw: RawRow, key: string): string => (raw[key] ?? "").trim();
const isoDate = z.iso.date();
export const KNOWN_COLUMNS: readonly string[] = [...REQUIRED_CSV_COLUMNS, ...OPTIONAL_CSV_COLUMNS, "company_number"];

/** Validates one row (CSV or manual entry: same rules, FR-IMP-2). Returns every problem, joined, so one pass fixes the row. */
export function validateRow(raw: RawRow): RowValidation {
  const problems: string[] = [];

  const name = cell(raw, "company_name");
  if (!name) problems.push("company_name missing");
  else if (name.length > 300) problems.push("company_name is longer than 300 characters");

  const domainIn = cell(raw, "domain");
  const dom = normalizeCompanyDomain(domainIn);
  if (!dom.ok) problems.push(dom.reason);

  const country = cell(raw, "country");
  if (!/^[A-Za-z]{2}$/.test(country)) problems.push("country must be a 2-letter code");

  const source = cell(raw, "source_of_record");
  if (!source) problems.push("source_of_record missing");
  else if (source.length > 300) problems.push("source_of_record is longer than 300 characters");

  const collected = cell(raw, "collected_on");
  if (!collected) problems.push("collected_on missing");
  else if (!isoDate.safeParse(collected).success) problems.push("collected_on must be YYYY-MM-DD");

  let employees: number | null = null;
  const emp = cell(raw, "employees");
  if (emp) {
    if (/^\d{1,9}$/.test(emp)) employees = Number(emp);
    else problems.push("employees must be a whole number");
  }

  const role = cell(raw, "contact_role");
  if (role.length > 200) problems.push("contact_role is longer than 200 characters");

  const emailIn = cell(raw, "contact_email");
  if (emailIn.length > 320) problems.push("contact_email is longer than 320 characters");

  const notes = raw.notes ?? "";
  if (notes.length > 2000) problems.push("notes are longer than 2000 characters");

  const num = normalizeCompanyNumber(raw.company_number);
  if (!num.ok) problems.push("company_number is not valid");

  if (problems.length > 0 || !dom.ok || !num.ok) return { ok: false, reason: problems.join("; ").slice(0, 300) };
  return {
    ok: true,
    row: {
      name,
      domain: dom.domain,
      country: country.toUpperCase(),
      companyNumber: num.value,
      employees,
      sourceOfRecord: source,
      collectedOn: collected,
      contactRole: role || null,
      contactEmail: emailIn ? normalizeEmail(emailIn) : null,
      notes: notes.trim() ? notes : null,
    },
  };
}

/** True when the string passes the canonical email format (same pattern as the database CHECK). */
export const isEmailSyntaxOk = (email: string): boolean => EMAIL_REGEX.test(email);
