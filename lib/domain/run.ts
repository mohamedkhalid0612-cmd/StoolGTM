/**
 * Pure helpers for research runs (M3): gate mapping, monthly period, ICP criteria text, view mapping.
 * No database, no network.
 */
import type { CompanyStatus, IcpInput, RunBlockedStatus, RunDetail, RunLogEntryView, RunStatus, RunSummary } from "@/lib/contracts";
import { ACTIVE_RUN_STATUSES } from "@/lib/contracts";

/** The company status that stops a run before any fetch (FR-RES-1, FR-SUP-2), or null when research may go ahead. */
export function blockedStatusOf(status: CompanyStatus): RunBlockedStatus | null {
  return status === "SUPPRESSED" || status === "BLOCKED_EXISTING_CLIENT" || status === "DUPLICATE" || status === "ON_HOLD" ? status : null;
}

const BLOCKED_REASON: Record<RunBlockedStatus, string> = {
  SUPPRESSED: "This company is on your suppression list, so it will not be researched.",
  BLOCKED_EXISTING_CLIENT: "This company is an existing client, so it will not be researched.",
  DUPLICATE: "This company is a duplicate of another record, so it will not be researched.",
  ON_HOLD: "This company is on hold. Release the hold before researching it.",
};
export const blockedMessage = (b: RunBlockedStatus): string => BLOCKED_REASON[b];

export function isActiveRunStatus(s: RunStatus): boolean {
  return (ACTIVE_RUN_STATUSES as readonly string[]).includes(s);
}

/** First day of the month in UTC, as `YYYY-MM-01` (the `usage_counters.period` value). */
export function usagePeriod(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

/** Statuses a company may have when it is allowed to start a run besides the gates; everything else is a gate. */
export const DEFAULT_CAPS = { research_runs_per_month: 500, pages_per_company: 10 } as const;

/** Reads the caps jsonb defensively: a missing or wrong-typed value falls back to the default. */
export function readCaps(raw: unknown): { research_runs_per_month: number; pages_per_company: number } {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const num = (k: "research_runs_per_month" | "pages_per_company", max: number) => {
    const v = o[k];
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(Math.floor(v), max) : DEFAULT_CAPS[k];
  };
  return { research_runs_per_month: num("research_runs_per_month", 1_000_000), pages_per_company: Math.max(1, num("pages_per_company", 10)) };
}

/** The ICP as short plain-text criteria for the executor (no secrets, no page text). */
export function icpCriteriaStrings(c: IcpInput): string[] {
  const out = [`Industries: ${c.industries.join(", ")}`, `Countries: ${c.countries.join(", ")}`];
  if (c.employees_min !== undefined && c.employees_max !== undefined) out.push(`Employees: ${c.employees_min} to ${c.employees_max}`);
  if (c.signals.length > 0) out.push(`Signals: ${c.signals.join(", ")}`);
  if (c.exclusions.length > 0) out.push(`Exclusions: ${c.exclusions.join(", ")}`);
  return out;
}

export interface RunRow {
  id: string;
  company_id: string;
  status: RunStatus;
  message: string;
  pages_fetched: number;
  attempts: number;
  cancel_requested: boolean;
  partial: boolean;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
}

export interface RunLogRow {
  id: number;
  at: string;
  event: string;
  url: string | null;
  http_status: number | null;
  robots_decision: "allowed" | "disallowed" | "unavailable" | null;
  details: Record<string, unknown>;
}

const iso = (s: string): string => new Date(s).toISOString();

export function toRunSummary(r: RunRow): RunSummary {
  return {
    id: r.id,
    company_id: r.company_id,
    status: r.status,
    message: r.message.slice(0, 300),
    pages_fetched: r.pages_fetched,
    attempts: r.attempts,
    cancel_requested: r.cancel_requested,
    partial: r.partial,
    started_at: r.started_at ? iso(r.started_at) : null,
    ended_at: r.ended_at ? iso(r.ended_at) : null,
    created_at: iso(r.created_at),
  };
}

export function toRunLogView(l: RunLogRow): RunLogEntryView {
  return { id: l.id, at: iso(l.at), event: l.event, url: l.url, http_status: l.http_status, robots_decision: l.robots_decision, details: l.details ?? {} };
}

/**
 * While a run is active its stored `pages_fetched` is still 0 (the executor writes the final count when it ends), so the live
 * counter comes from the log: one successful `fetch` entry per page read. A finished run always shows the stored number.
 */
export function pagesReadSoFar(r: RunRow, log: RunLogRow[]): number {
  if (!isActiveRunStatus(r.status)) return r.pages_fetched;
  const fromLog = log.filter((l) => l.event === "fetch" && (l.details ?? {}).outcome === "ok").length;
  return Math.min(10, Math.max(r.pages_fetched, fromLog));
}

export function toRunDetail(r: RunRow, log: RunLogRow[]): RunDetail {
  return { ...toRunSummary(r), pages_fetched: pagesReadSoFar(r, log), log: log.map(toRunLogView) };
}

/** Run-log details are small facts, never page text (FR-LOG-5): anything large is replaced by a marker. */
export function boundedDetails(details: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!details) return {};
  try {
    return JSON.stringify(details).length <= 2000 ? details : { truncated: true };
  } catch {
    return { truncated: true };
  }
}
