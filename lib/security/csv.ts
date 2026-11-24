/**
 * CSV / spreadsheet formula-injection defence (WS-SEC M2; FR-IMP-7, NFR-SEC-1; finding SEC-F07).
 *
 * Rule: imported cells are DATA. We never strip or rewrite them on import (a company called "=ACME" is stored
 * exactly as given and shown as plain text). The danger appears when data LEAVES the product in a CSV/XLSX:
 * Excel, LibreOffice and Google Sheets run a cell that starts with = + - @ (or a tab or carriage return) as a formula.
 * So every string cell written to an export (M5 and later) goes through `neutralizeCell` first.
 * Pure functions, no dependencies, safe for server and tests.
 */

/** First visible character is a formula trigger, or the cell starts with a tab / carriage return. */
const FORMULA_START = /^(?:[\t\r]|[  ]*[=+\-@])/;

export function isFormulaLike(cell: string): boolean {
  return FORMULA_START.test(cell);
}

/** OWASP rule: prefix a single quote so spreadsheets treat the cell as text. Non-formula cells are unchanged. */
export function neutralizeCell(cell: string): string {
  return isFormulaLike(cell) ? `'${cell}` : cell;
}

/** Quote a cell for CSV (RFC 4180) after neutralizing it. */
export function toSafeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = typeof value === "number" ? String(value) : neutralizeCell(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toSafeCsvRow(values: Array<string | number | null | undefined>): string {
  return values.map(toSafeCsvCell).join(",");
}
