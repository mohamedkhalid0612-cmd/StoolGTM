/** Pure helpers for the M2 screens (import, manual entry, lists). Owner: WS-FE. */
import Papa from "papaparse";
import { IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, REQUIRED_CSV_COLUMNS } from "@/lib/contracts/import";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface CsvInspection {
  bytes: number;
  rows: number;
  columns: string[];
  missingColumns: string[];
  /** Plain-English reasons the file cannot be sent. Empty means it can be sent. */
  problems: string[];
}

/** Count what we can see in the browser before sending: size, rows and the header row. The server checks everything again. */
export function inspectCsv(text: string, bytes: number = new TextEncoder().encode(text).length): CsvInspection {
  const problems: string[] = [];
  if (bytes > IMPORT_MAX_BYTES) problems.push(`The file is ${formatBytes(bytes)}. The limit is ${formatBytes(IMPORT_MAX_BYTES)}.`);
  if (bytes === 0 || text.trim() === "") return { bytes, rows: 0, columns: [], missingColumns: [...REQUIRED_CSV_COLUMNS], problems: ["The file is empty."] };
  // Parse only as far as the limit needs, so a huge file does not freeze the page.
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim().toLowerCase(),
    preview: IMPORT_MAX_ROWS + 1,
  });
  const columns = parsed.meta.fields ?? [];
  const missingColumns = REQUIRED_CSV_COLUMNS.filter((c) => !columns.includes(c));
  const rows = parsed.data.length;
  if (missingColumns.length > 0) problems.push(`The first row must name these columns: ${missingColumns.join(", ")}.`);
  if (rows === 0 && missingColumns.length === 0) problems.push("The file has a header row but no companies.");
  if (rows > IMPORT_MAX_ROWS) problems.push(`The file has more than ${IMPORT_MAX_ROWS.toLocaleString("en-GB")} rows. The limit is ${IMPORT_MAX_ROWS.toLocaleString("en-GB")}.`);
  return { bytes, rows, columns, missingColumns, problems };
}

/** Pasted or uploaded list: one value per line, commas also separate. Blank lines and repeats are dropped. */
export function parseListValues(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[\r\n,;]+/)) {
    const v = part.trim();
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}
