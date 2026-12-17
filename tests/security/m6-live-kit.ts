/**
 * Milestone 6 LIVE helpers (WS-SEC): shared by tests/acceptance/M6-caps.test.ts, M6-audit.test.ts, M6-cancel.test.ts, M6-privacy.test.ts and tests/security/rls-m6-live.test.ts. Written to the contract
 * lib/contracts/governance.ts; it imports the contracts (the API under test) and the existing live helpers, and never product SERVICE code. Not a test file (vitest only runs *.test.ts).
 *
 * What is here: the gate (`m6Skip`), one function per M6 route (`m6`), typed answers, direct writes with the secret key for the numbers a test needs to set (the caps of an organization, a usage counter, the
 * cancellation dates), reads of the rows the routes should leave behind, and the leak sweep (`personalLeaks`).
 *
 * Privacy rule: a test never prints a name, an address or a text; failure messages hold ids, statuses and counts. Test people and companies carry made-up markers only.
 * Safety: every direct write goes through the harness (`h.service`), which refuses PATCH and DELETE unless they target one tracked organization whose name starts with `test_`; an upsert into usage_counters is
 * checked here the same way (the organization must be tracked by this run).
 */
import { expect } from "vitest";
import {
  AUDIT_DETAIL_KEY_RE,
  AuditPage,
  CancellationView,
  CANCEL_PHRASE,
  CAP_METRICS,
  EraseContactResult,
  RetentionResult,
  UsageView,
  type CapMetric,
} from "../../lib/contracts/governance";
import { usagePeriod } from "../../lib/domain/run";
import { m5SkipReason } from "../support/m5";
import { body } from "../support/cr016-live";
import type { Harness, HttpResult, TestClient } from "../support/supabase";

/** Why the live M6 suites are skipped (printed at the start), or null. They need the Supabase variables, APP_BASE_URL and M5_READY=1 (the same app as the CR-018 suites: AI_PROVIDER=mock). */
export const m6Skip = (needsApp = true, env: Record<string, string | undefined> = process.env): string | null => m5SkipReason(needsApp, env);

/** The tick secret of this process (the retention route is secret-protected like the Autopilot tick); null when it is not set or is shorter than the route's minimum. NEVER print it. */
export const retentionSecret = (env: Record<string, string | undefined> = process.env): string | null => {
  const v = (env.AUTOPILOT_TICK_SECRET ?? "").trim();
  return v.length >= 16 ? v : null;
};

export const NIL_UUID = "00000000-0000-4000-8000-000000000000";
export const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------------------------------------------------

export const m6 = (c: TestClient) => ({
  usage: () => c.app("GET", "/api/usage"),
  audit: (query = "") => c.app("GET", `/api/audit${query}`),
  cancelView: () => c.app("GET", "/api/org/cancel"),
  cancel: (b: unknown) => c.app("POST", "/api/org/cancel", b),
  undo: () => c.app("POST", "/api/org/cancel/undo", {}),
  erase: (b: unknown) => c.app("POST", "/api/privacy/erase-contact", b),
});

export const getUsage = async (c: TestClient): Promise<UsageView> => body(await m6(c).usage(), 200, UsageView);
export const lineOf = (v: UsageView, metric: CapMetric) => {
  const line = v.lines.find((l) => l.metric === metric);
  if (!line) throw new Error(`the usage view has no line for ${metric}`);
  return line;
};
export const getCancellation = async (c: TestClient): Promise<CancellationView> => body(await m6(c).cancelView(), 200, CancellationView);
export const getAuditPage = async (c: TestClient, query = ""): Promise<AuditPage> => body(await m6(c).audit(query), 200, AuditPage);
export const eraseOk = async (c: TestClient, b: unknown): Promise<EraseContactResult> => body(await m6(c).erase(b), 200, EraseContactResult);

/** Confirms a cancellation the way the screen does (the typed phrase) and checks the answer. */
export async function cancelOrg(admin: TestClient): Promise<CancellationView> {
  const view = body(await m6(admin).cancel({ confirm: CANCEL_PHRASE }), 200, CancellationView);
  expect(view.state, "the organization is read-only after the Admin typed the phrase").toBe("READ_ONLY");
  return view;
}

/** The retention route called with exactly the headers given (no session). `authorization: undefined` sends no header. The answer is returned raw; never throws for a status. */
export async function callRetention(base: string, o: { authorization?: string } = {}): Promise<HttpResult> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (o.authorization !== undefined) headers.Authorization = o.authorization;
  const res = await fetch(`${base}/api/privacy/retention`, { method: "POST", headers, redirect: "manual" });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* not JSON */
  }
  return { status: res.status, text, json, headers: res.headers };
}
export async function runRetention(base: string): Promise<RetentionResult> {
  const s = retentionSecret();
  if (!s) throw new Error("AUTOPILOT_TICK_SECRET is not set in this process");
  const res = await callRetention(base, { authorization: `Bearer ${s}` });
  expect(res.status, `the retention route answered HTTP ${res.status} ${errorCode(res)}: is the server started with AUTOPILOT_TICK_SECRET (the same value as this process)?`).toBe(200);
  return body(res, 200, RetentionResult);
}

/** An error body's code ("" when the body is not an error). */
export const errorCode = (res: HttpResult): string => (res.json as { error?: { code?: string } } | null)?.error?.code ?? "";
/** The `fields` of an error body ({} when none). */
export const errorFields = (res: HttpResult): Record<string, string> => (res.json as { error?: { fields?: Record<string, string> } } | null)?.error?.fields ?? {};

// ---------------------------------------------------------------------------------------------------------------------
// Direct writes (secret key, a tracked test organization only)
// ---------------------------------------------------------------------------------------------------------------------

function mustBeTracked(h: Harness, orgId: string): void {
  if (!h.trackedOrgIds().includes(orgId)) throw new Error(`REFUSED: organization ${orgId} was not created by this run`);
}

/** The key of each metric inside `organizations.caps` (the column that already exists; lib/domain/caps.ts reads it). */
export const CAP_KEY: Readonly<Record<CapMetric, string>> = {
  research_runs: "research_runs_per_month",
  drafts: "drafts_per_month",
  import_rows: "rows_per_import",
  active_companies: "active_companies",
  pages_per_company: "pages_per_company",
};

/** Sets the caps of a test organization (the numbers given; the others keep their default). */
export async function setCaps(h: Harness, orgId: string, caps: Partial<Record<CapMetric, number>>): Promise<void> {
  const value: Record<string, number> = { rows_per_import: 1000, active_companies: 5000, research_runs_per_month: 500, pages_per_company: 10, drafts_per_month: 200 };
  for (const [metric, n] of Object.entries(caps)) value[CAP_KEY[metric as CapMetric]] = n;
  const r = await h.service("PATCH", `/organizations?id=eq.${orgId}`, { caps: value }, "return=representation");
  if (r.status >= 300 || !Array.isArray(r.json) || r.json.length !== 1) throw new Error(`setCaps: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}

/** Sets the used number of one monthly counter for THIS month (UTC), as the product's own period is read (`usagePeriod`). */
export async function setUsed(h: Harness, orgId: string, metric: "research_runs" | "drafts", used: number): Promise<void> {
  mustBeTracked(h, orgId);
  const r = await h.service("POST", "/usage_counters?on_conflict=org_id,period,metric", { org_id: orgId, period: usagePeriod(new Date()), metric, used }, "resolution=merge-duplicates,return=representation");
  if (r.status >= 300) throw new Error(`setUsed: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}

/** Moves the dates of a cancellation (the ONLY way a test reaches "the 30 days passed"): `cancelled_at` and `delete_after` of one tracked test organization. */
export async function setCancellationDates(h: Harness, orgId: string, o: { cancelledAt: string | null; deleteAfter: string | null }): Promise<void> {
  const r = await h.service("PATCH", `/organizations?id=eq.${orgId}`, { cancelled_at: o.cancelledAt, delete_after: o.deleteAfter }, "return=representation");
  if (r.status >= 300 || !Array.isArray(r.json) || r.json.length !== 1) throw new Error(`setCancellationDates: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads (secret key)
// ---------------------------------------------------------------------------------------------------------------------

export interface DbAuditRow { id: number; org_id: string | null; actor: string | null; action: string; target_type: string | null; target_id: string | null; at: string; details: Record<string, unknown> | null }
/** Every audit row of an organization, oldest first (the secret key reads the table itself, not the route). */
export const dbAudit = (h: Harness, orgId: string, extra = ""): Promise<DbAuditRow[]> =>
  h.readAdmin<DbAuditRow>("audit_events", `select=id,org_id,actor,action,target_type,target_id,at,details&org_id=eq.${orgId}${extra}&order=id.asc`);

export const countTable = async (h: Harness, table: string, orgId: string, extra = ""): Promise<number> => (await h.readAdmin<{ org_id: string }>(table, `select=org_id&org_id=eq.${orgId}${extra}`)).length;

export interface DbOrgDates { id: string; cancelled_at: string | null; delete_after: string | null }
export async function dbOrg(h: Harness, orgId: string): Promise<DbOrgDates | null> {
  return (await h.readAdmin<DbOrgDates>("organizations", `select=id,cancelled_at,delete_after&id=eq.${orgId}`))[0] ?? null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Sweeps
// ---------------------------------------------------------------------------------------------------------------------

/** Every object key and every string value anywhere in a JSON value (the sweep reads both). */
export function walk(value: unknown, into: { keys: Set<string>; strings: string[] } = { keys: new Set(), strings: [] }): { keys: Set<string>; strings: string[] } {
  if (Array.isArray(value)) for (const v of value) walk(v, into);
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) { into.keys.add(k); walk(v, into); }
  else if (typeof value === "string") into.strings.push(value);
  return into;
}

/** The detail keys of an audit row (or of a whole page) that the contract says are never shown (`AUDIT_DETAIL_KEY_RE`). `details` only: the row's own columns (actor_email) are allowed by the contract. */
export function forbiddenDetailKeys(rows: readonly { details: Record<string, unknown> | null }[]): string[] {
  const bad = new Set<string>();
  for (const r of rows) for (const k of walk(r.details ?? {}).keys) if (AUDIT_DETAIL_KEY_RE.test(k)) bad.add(k);
  return [...bad];
}

/** The needles (markers of made-up names, links and texts) found anywhere in an answer. Returns the needles found, never the text around them. */
export const personalLeaks = (value: unknown, needles: readonly string[]): string[] => {
  const hay = JSON.stringify(value);
  return needles.filter((n) => n.length > 0 && hay.includes(n));
};

/** A metric list as plain words for a failure message. */
export const METRIC_NAMES = CAP_METRICS.join(", ");
