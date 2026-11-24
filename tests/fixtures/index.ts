/** Fixture loaders and PRD constants shared by every suite (WS-QA). Reserved domains only. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));

export const readFixture = (...parts: string[]): string => readFileSync(path.join(dir, ...parts), "utf8");
export const readJsonFixture = <T = unknown>(...parts: string[]): T => JSON.parse(readFixture(...parts)) as T;

/** Minimal CSV parser (header row; double-quote support). Enough for the synthetic files. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = "";
  let quoted = false;
  const t = text.replace(/\r\n/g, "\n");
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { cur.push(field); field = ""; }
    else if (c === "\n") { cur.push(field); rows.push(cur); cur = []; field = ""; }
    else field += c;
  }
  if (field !== "" || cur.length) { cur.push(field); rows.push(cur); }
  const [header, ...body] = rows.filter((r) => r.some((f) => f !== ""));
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

export const syntheticLeads = () => parseCsv(readFixture("csv", "synthetic-leads.csv"));
/** Rows in order: X1 (S18, no domain), X2 (S12, bad email), X3 (S01, domain mismatch), AC23 notes injection (S15). */
export const extraRows = () => parseCsv(readFixture("csv", "extra-rows.csv"));
export const FIXTURE_X = { X1: 0, X2: 1, X3: 2, AC23_NOTES: 3 } as const;

/** First-party lists (PRD §13.12). */
export const FIRST_PARTY_LISTS = {
  suppression: ["marigold.example"],
  existingClients: ["crescent.example"],
  alreadyInWorkspace: ["harborsupply.example"],
  priorConsentDE: [] as string[],
  freemailDomains: ["freemail.example"],
} as const;

/** Expected AC03 import outcome for S01..S17 (PRD §13.10 / §4.3). */
export const AC03_EXPECTED = {
  accepted: ["S01", "S03", "S04", "S08", "S09", "S10", "S12", "S14", "S15", "S16", "S17"],
  rejected_invalid: ["S02"],
  duplicate: ["S05", "S06"],
  suppressed: ["S11"],
  existing_client: ["S07"],
  on_hold: ["S13"],
} as const;

/** Synthetic ICP "X8" (PRD §4.3 setting): UK/US/DE logistics or retail, 20-500 employees, expansion or hiring, 12 months. */
export const ICP_X8 = {
  industries: ["Logistics", "Retail"],
  countries: ["GB", "US", "DE"],
  employees_min: 20,
  employees_max: 500,
  signals: ["expansion", "hiring"],
  exclusions: [] as string[],
  freshness_months: 12,
};

/** A deliberately different ICP used to create version 2 (AC01 "Editing -> v2"). */
export const ICP_X8_EDITED = { ...ICP_X8, employees_max: 400, exclusions: ["Marigold Foods Ltd"] };

/** Raw text of the PRD S01..S17 file (UTF-8, header row, extra `record_id` column). */
export const syntheticLeadsCsv = (): string => readFixture("csv", "synthetic-leads.csv");
export const quotedFieldsCsv = (): string => readFixture("csv", "quoted-fields.csv");
export const malformedRowsCsv = (): string => readFixture("csv", "malformed-rows.csv");
export const formulaInjectionCsv = (): string => readFixture("csv", "formula-injection.csv");

/** Record ids in file order for the S01..S17 file; data row i (0-based) is import row_number i + 1. */
export const SYNTHETIC_RECORD_IDS = ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09", "S10", "S11", "S12", "S13", "S14", "S15", "S16", "S17"] as const;

/** Expected import counts for S01..S17 (AC03). */
export const AC03_COUNTS = { total: 17, accepted: 11, rejected_invalid: 1, duplicate: 2, suppressed: 1, blocked_existing_client: 1, on_hold: 1 } as const;

/** Row results of malformed-rows.csv by data row (1-based). Row 9 (unbalanced quote) is asserted loosely: never accepted. */
export const MALFORMED_EXPECTED = {
  accepted: [1, 6, 8],
  rejected_invalid: [2, 3, 4, 5, 7],
  acceptedNames: ["Good One Ltd", "Good Two Ltd", "Good Three Ltd"],
} as const;
