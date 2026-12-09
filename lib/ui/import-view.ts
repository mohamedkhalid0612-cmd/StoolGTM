/**
 * Pure helpers for the CR-012 Import, Lists and Members pages (no React): result order and words, short dates, paging.
 * Sources: Import choices L1 (Earlier imports), S1 (status words), W2 (result words), P1 (patterns); Lists choice 13
 * (25 rows per page, newest first).
 */
import type { ImportSummary } from "@/lib/contracts/company";
import type { ImportRowResult } from "@/lib/contracts/status";
import { IMPORT_SWATCH, type Swatch } from "@/lib/ui/chart-palette";

export type ImportCounts = ImportSummary["counts"];

/** The six results in the order the boards draw them (bar, key, tiles), with the badge word and the lower-case word for sentences. */
export const RESULT_ORDER: readonly { result: ImportRowResult; key: Exclude<keyof ImportCounts, "total">; label: string; words: string }[] = [
  { result: "ACCEPTED", key: "accepted", label: "Accepted", words: "accepted" },
  { result: "REJECTED_INVALID", key: "rejected_invalid", label: "Rejected", words: "rejected" },
  { result: "DUPLICATE", key: "duplicate", label: "Duplicate", words: "duplicate" },
  { result: "SUPPRESSED", key: "suppressed", label: "Suppressed", words: "suppressed" },
  { result: "BLOCKED_EXISTING_CLIENT", key: "blocked_existing_client", label: "Existing client", words: "existing client" },
  { result: "ON_HOLD", key: "on_hold", label: "On hold", words: "on hold" },
];

export interface ResultPart {
  key: string;
  label: string;
  count: number;
  swatch: Swatch;
}

/** One part per result, zeros included (the bar and the key leave zeros out; the table lists them). */
export function resultParts(counts: ImportCounts): ResultPart[] {
  return RESULT_ORDER.map((r) => ({ key: r.result, label: r.label, count: counts[r.key], swatch: IMPORT_SWATCH[r.result] }));
}

/** "14 accepted, 1 rejected, 1 duplicate, 2 on hold": the non-zero results in words, so colour is never needed. */
export function countsInWords(counts: ImportCounts): string {
  return RESULT_ORDER.filter((r) => counts[r.key] > 0)
    .map((r) => `${counts[r.key].toLocaleString("en-GB")} ${r.words}`)
    .join(", ");
}

/** The overall figures of several imports: every count added up. */
export function sumCounts(imports: readonly Pick<ImportSummary, "counts">[]): ImportCounts {
  const sum = (k: keyof ImportCounts) => imports.reduce((n, i) => n + i.counts[k], 0);
  return {
    total: sum("total"),
    accepted: sum("accepted"),
    rejected_invalid: sum("rejected_invalid"),
    duplicate: sum("duplicate"),
    suppressed: sum("suppressed"),
    blocked_existing_client: sum("blocked_existing_client"),
    on_hold: sum("on_hold"),
  };
}

export type ImportStatusKind = "completed" | "failed" | "unfinished";

/**
 * Import choice S1: Completed, Failed, or Not finished. "Not finished" covers an import that is still running and one whose
 * request stopped before it could record its end (a job can stay "processing" for ever), so "Importing" would be untrue.
 */
export function importStatusKind(status: ImportSummary["status"]): ImportStatusKind {
  if (status === "completed") return "completed";
  if (status === "failed") return "failed";
  return "unfinished";
}

export const IMPORT_STATUS_TEXT = {
  failed: "The import stopped before it finished. Some companies may already have been added; importing the file again shows them as Duplicate.",
  unfinished: "This import has not finished, so its rows are not counted yet.",
} as const;

/** "Today, 09:10", or "17 Nov" (with the year when it is not this year). Local time. */
export function shortDate(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `Today, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
}

/** "03/12/2026, 09:10:00", the full time of an import on its summary sentence. */
export function fullDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB");
}

/** Lists choice 13: 25 rows per page, newest first. */
export const LIST_PAGE_SIZE = 25;

export function newestFirst<T extends { added_at: string }>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => Date.parse(b.added_at) - Date.parse(a.added_at));
}

export function pageCount(total: number, size: number = LIST_PAGE_SIZE): number {
  return Math.max(1, Math.ceil(total / size));
}

/** The rows of a 1-based page; a page past the end is the last page. */
export function pageSlice<T>(items: readonly T[], page: number, size: number = LIST_PAGE_SIZE): T[] {
  const p = Math.min(Math.max(1, page), pageCount(items.length, size));
  return items.slice((p - 1) * size, p * size);
}

/** "value" or "values" for a count: "Add 1 value", "Add 4 values". */
export function valuesWord(n: number): string {
  return n === 1 ? "value" : "values";
}

/** Import choice F2: the file type is checked first, so an Excel file chosen with "All files" gets this and no row count. */
export const NOT_A_CSV_MESSAGE = "This is not a CSV file. In your spreadsheet choose Save as, pick CSV, then choose the new file.";

/** A CSV by its name or its type (some systems label a .csv as application/vnd.ms-excel, so the name decides). */
export function isCsvFile(name: string, type: string): boolean {
  return /\.csv$/i.test(name.trim()) || type === "text/csv";
}
