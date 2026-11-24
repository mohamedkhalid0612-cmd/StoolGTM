/**
 * CSV builders for the M2 import suites (WS-QA). Pure functions: no network, no env. Offline self-tests: m2-selftest.test.ts.
 *
 * Large files are GENERATED (never committed): 1,000 rows, 1,001 rows, a file over the 5 MB limit.
 * All domains use the reserved `.example` TLD (RFC 2606).
 */
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS } from "../../lib/contracts/import";

export type CsvValue = string | number | undefined;
export type CsvRecord = Record<string, CsvValue>;

/** Column order of the synthetic PRD file (record_id is an extra column the importer must ignore). */
export const CSV_HEADER = [
  "record_id",
  "company_name",
  "domain",
  "country",
  "employees",
  "source_of_record",
  "collected_on",
  "contact_role",
  "contact_email",
  "notes",
] as const;

/** Same data columns with the required column first (so a BOM would corrupt a REQUIRED header if mishandled). */
export const CSV_HEADER_NAME_FIRST = [
  "company_name",
  "domain",
  "country",
  "employees",
  "source_of_record",
  "collected_on",
  "contact_role",
  "contact_email",
  "notes",
] as const;

export const BOM = "﻿";

/** Quote a cell when it contains a comma, quote, line break or edge whitespace (RFC 4180). */
export function csvCell(v: CsvValue): string {
  if (v === undefined) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: CsvRecord[], columns: readonly string[] = CSV_HEADER, eol = "\n"): string {
  const lines = [columns.join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(","));
  return lines.join(eol) + eol;
}

export const withBom = (csv: string): string => (csv.startsWith(BOM) ? csv : BOM + csv);
export const byteLength = (s: string): number => new TextEncoder().encode(s).length;

/** One valid generated row. `n` is 1-based; domains are unique per prefix: `<prefix><n>.example`. */
export function generatedRow(n: number, prefix = "gen"): CsvRecord {
  return {
    record_id: `G${String(n).padStart(4, "0")}`,
    company_name: `Generated Company ${prefix} ${n} Ltd`,
    domain: `${prefix}${n}.example`,
    country: n % 3 === 0 ? "US" : n % 3 === 1 ? "GB" : "DE",
    employees: 20 + (n % 400),
    source_of_record: "Own CRM export",
    collected_on: "2026-10-01",
  };
}

export const generatedRows = (count: number, prefix = "gen"): CsvRecord[] => Array.from({ length: count }, (_, i) => generatedRow(i + 1, prefix));

/** `count` valid rows. 1,000 is the limit (FR-IMP-6); 1,001 must be refused. */
export const generatedCsv = (count: number, prefix = "gen"): string => toCsv(generatedRows(count, prefix));
export const csv1000 = (prefix = "perf"): string => generatedCsv(IMPORT_MAX_ROWS, prefix);
export const csv1001 = (prefix = "over"): string => generatedCsv(IMPORT_MAX_ROWS + 1, prefix);

/**
 * A file just over the 5 MB limit with only a few rows (so the SIZE limit, not the row limit, is what trips).
 * Padding sits in `notes`; built in memory, never written to disk.
 */
export function csvOver5Mb(prefix = "big"): string {
  const rows = 300;
  const pad = "x".repeat(Math.ceil((IMPORT_MAX_BYTES + 1024) / rows));
  const recs = generatedRows(rows, prefix).map((r) => ({ ...r, notes: pad }));
  const csv = toCsv(recs);
  if (byteLength(csv) <= IMPORT_MAX_BYTES) throw new Error("csvOver5Mb produced a file that is not over the limit");
  return csv;
}

/** Spreadsheet formula-injection leading characters (FR-IMP-7, NFR-SEC): the cell text must stay DATA. */
export const FORMULA_LEADERS = ["=", "+", "-", "@"] as const;

/** Index of a data row (0-based, in file order) -> the row_number the contract reports (1-based, header excluded). */
export const rowNumberOf = (dataIndex: number): number => dataIndex + 1;

/** Number of data rows in a CSV text (header excluded; quoted line breaks do not count). Simple state machine. */
export function countDataRows(csv: string): number {
  let rows = 0;
  let quoted = false;
  let sawContent = false;
  const text = csv.startsWith(BOM) ? csv.slice(1) : csv;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') i++;
      else quoted = !quoted;
      sawContent = true;
    } else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      if (sawContent) rows++;
      sawContent = false;
    } else sawContent = true;
  }
  if (sawContent) rows++;
  return Math.max(0, rows - 1);
}
