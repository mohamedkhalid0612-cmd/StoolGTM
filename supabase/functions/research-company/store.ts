// RunStorePort for the Edge Function (Deno). supabase-js with the SERVICE ROLE taken from the function environment.
// Every query is scoped by the run id AND the organization id of the claimed run (lesson ERR-CO-025: users read, the server writes).
// The service key is never logged, returned or written anywhere. Error messages are not copied into the run log.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ClaimedRun, FinishRunInput, RunBlockedStatus, RunLogInput, RunStorePort } from "../../../lib/contracts/run";
import type { Finding } from "../../../lib/contracts/research";
import { SNIPPET_MAX_CHARS } from "../../../lib/contracts/research";
import { MAX_RUN_ATTEMPTS } from "../../../lib/contracts/run";
import { matchDomainList } from "../../../lib/research/lists";

const BLOCKING_COMPANY_STATUSES: readonly string[] = ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD"];

interface RunRow {
  id: string;
  org_id: string;
  company_id: string;
  status: string;
  attempts: number;
  cancel_requested: boolean;
}

/**
 * The saved ICP rules in the shape computeScore needs (ClaimedRun.icp.input). Undefined when the stored criteria are incomplete:
 * the run is still researched and its findings are kept, it just is not scored (the executor says so in plain words).
 */
function icpInput(criteria: Record<string, unknown>, freshnessMonths: number): NonNullable<ClaimedRun["icp"]["input"]> | undefined {
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : []);
  const industries = list(criteria.industries);
  const min = criteria.employees_min;
  const max = criteria.employees_max;
  // CR-005: the size range is optional; both numbers or neither.
  const hasSize = typeof min === "number" && typeof max === "number";
  if (industries.length === 0) return undefined;
  return {
    industries,
    countries: list(criteria.countries),
    ...(hasSize ? { employees_min: min as number, employees_max: max as number } : {}),
    signals: list(criteria.signals).filter((x): x is "expansion" | "hiring" => x === "expansion" || x === "hiring"),
    exclusions: list(criteria.exclusions),
    freshness_months: freshnessMonths,
  };
}

/** Plain-English criteria lines for the pipeline input (the pipeline needs at least one; M3 does not use them, M4 extraction will). */
function criteriaLines(criteria: Record<string, unknown>): string[] {
  const lines: string[] = [];
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length > 0) : []);
  const industries = list(criteria.industries);
  if (industries.length) lines.push(`Industries: ${industries.join(", ")}`);
  const countries = list(criteria.countries);
  if (countries.length) lines.push(`Countries: ${countries.join(", ")}`);
  if (typeof criteria.employees_min === "number" && typeof criteria.employees_max === "number") lines.push(`Employees: ${criteria.employees_min} to ${criteria.employees_max}`);
  const signals = list(criteria.signals);
  if (signals.length) lines.push(`Signals: ${signals.join(", ")}`);
  const exclusions = list(criteria.exclusions);
  if (exclusions.length) lines.push(`Exclusions: ${exclusions.join(", ")}`);
  return lines;
}

export function createSupabaseRunStore(db: SupabaseClient): RunStorePort {
  /** The run row, or null. The organization is read from the row itself and then used to scope every other query. */
  async function getRun(runId: string): Promise<RunRow | null> {
    const { data, error } = await db.from("research_runs").select("id, org_id, company_id, status, attempts, cancel_requested").eq("id", runId).maybeSingle();
    if (error) throw new Error("DB_READ_FAILED");
    return (data as RunRow | null) ?? null;
  }

  async function setCompanyStatus(run: RunRow, status: string): Promise<void> {
    const { error } = await db.from("companies").update({ status, updated_at: new Date().toISOString() }).eq("id", run.company_id).eq("org_id", run.org_id);
    if (error) throw new Error("DB_WRITE_FAILED");
  }

  async function blockFor(run: RunRow): Promise<RunBlockedStatus | null> {
    const { data: company, error } = await db.from("companies").select("status, domain_normalized").eq("id", run.company_id).eq("org_id", run.org_id).maybeSingle();
    if (error) throw new Error("DB_READ_FAILED");
    if (!company) return "DUPLICATE"; // the company is gone: never fetch for it
    const status = (company as { status: string }).status;
    if (BLOCKING_COMPANY_STATUSES.includes(status)) return status as RunBlockedStatus;

    const domain = (company as { domain_normalized: string }).domain_normalized;
    const [hold, suppressed, clients] = await Promise.all([
      db.from("holds").select("id").eq("company_id", run.company_id).eq("org_id", run.org_id).is("released_at", null).limit(1),
      db.from("suppression_entries").select("value").eq("org_id", run.org_id).eq("type", "domain"),
      db.from("client_entries").select("domain").eq("org_id", run.org_id),
    ]);
    if (hold.error || suppressed.error || clients.error) throw new Error("DB_READ_FAILED");
    if ((suppressed.data ?? []).length && matchDomainList(domain, (suppressed.data as { value: string }[]).map((r) => r.value))) return "SUPPRESSED";
    if ((clients.data ?? []).length && matchDomainList(domain, (clients.data as { domain: string }[]).map((r) => r.domain))) return "BLOCKED_EXISTING_CLIENT";
    if ((hold.data ?? []).length) return "ON_HOLD";
    return null;
  }

  return {
    async claimRun(runId) {
      const run = await getRun(runId);
      if (!run || run.status !== "QUEUED") return null;
      const attempt = run.attempts + 1;
      // Atomic claim: succeeds only while the row is still QUEUED with the attempts value we read.
      const { data, error } = await db
        .from("research_runs")
        .update({ status: "RESEARCHING", attempts: attempt, started_at: new Date().toISOString() })
        .eq("id", runId)
        .eq("org_id", run.org_id)
        .eq("status", "QUEUED")
        .eq("attempts", run.attempts)
        .select("id");
      if (error) throw new Error("DB_WRITE_FAILED");
      if (!data || data.length === 0) return null;
      await setCompanyStatus(run, "RESEARCHING");

      const [companyRes, orgRes] = await Promise.all([
        db.from("companies").select("id, name, domain_normalized, country, icp_version, employees").eq("id", run.company_id).eq("org_id", run.org_id).maybeSingle(),
        db.from("organizations").select("caps").eq("id", run.org_id).maybeSingle(),
      ]);
      if (companyRes.error || orgRes.error || !companyRes.data) throw new Error("DB_READ_FAILED");
      const company = companyRes.data as { id: string; name: string; domain_normalized: string; country: string; icp_version: number | null; employees: number | null };

      let icpQuery = db.from("icp_versions").select("version, criteria, freshness_months").eq("org_id", run.org_id);
      icpQuery = company.icp_version ? icpQuery.eq("version", company.icp_version) : icpQuery.order("version", { ascending: false }).limit(1);
      const icpRes = await icpQuery;
      if (icpRes.error) throw new Error("DB_READ_FAILED");
      const icpRow = (icpRes.data ?? [])[0] as { version: number; criteria: Record<string, unknown>; freshness_months: number } | undefined;

      const caps = ((orgRes.data as { caps?: Record<string, unknown> } | null)?.caps ?? {}) as Record<string, unknown>;
      const capPages = typeof caps.pages_per_company === "number" ? caps.pages_per_company : 10;

      const claimed: ClaimedRun = {
        runId,
        orgId: run.org_id,
        attempt,
        company: { id: company.id, name: company.name, domain: company.domain_normalized, country: String(company.country).trim(), employees: company.employees ?? null },
        icp: icpRow
          ? {
              version: icpRow.version,
              criteria: criteriaLines(icpRow.criteria ?? {}),
              freshness_months: icpRow.freshness_months,
              input: icpInput(icpRow.criteria ?? {}, icpRow.freshness_months),
            }
          : { version: 1, criteria: [], freshness_months: 12 },
        limits: { max_pages: Math.max(1, Math.min(10, Math.floor(capPages))), max_rps: 1, allowed_domain: company.domain_normalized },
        blocked: null,
      };
      claimed.blocked = await blockFor(run);
      return claimed;
    },

    async isCancelRequested(runId) {
      const run = await getRun(runId);
      return run ? run.cancel_requested : true; // a vanished run counts as cancelled: stop fetching
    },

    async currentBlock(runId) {
      const run = await getRun(runId);
      return run ? blockFor(run) : "DUPLICATE";
    },

    async appendLog(runId, entry: RunLogInput) {
      const run = await getRun(runId);
      if (!run) return;
      const { error } = await db.from("run_log_entries").insert({
        org_id: run.org_id,
        run_id: runId,
        event: entry.event,
        url: entry.url ?? null,
        http_status: entry.http_status ?? null,
        robots_decision: entry.robots_decision ?? null,
        details: entry.details ?? {},
      });
      if (error) throw new Error("DB_WRITE_FAILED");
    },

    async finishRun(runId, result: FinishRunInput) {
      const run = await getRun(runId);
      if (!run) return;
      const now = new Date().toISOString();
      const { error } = await db
        .from("research_runs")
        .update({ status: result.status, pages_fetched: Math.min(10, Math.max(0, result.pagesFetched)), ended_at: now })
        .eq("id", runId)
        .eq("org_id", run.org_id);
      if (error) throw new Error("DB_WRITE_FAILED");
      // The M0 schema has no message or partial column: they are kept in the final run-log line (details hold only fixed plain text).
      await db.from("run_log_entries").insert({
        org_id: run.org_id,
        run_id: runId,
        event: "run_result",
        details: { status: result.status, company_status: result.companyStatus, message: result.message, partial: result.partial, pages_fetched: result.pagesFetched },
      });
      await setCompanyStatus(run, result.companyStatus);
    },

    /**
     * M4. Replaces the company's findings with this run's findings (the latest finished run is the one the screens show).
     * Idempotent for a redelivered run: this run's rows are upserted by id first, then every older row of the company is deleted,
     * so a failure half-way never loses the new facts. Snippets are cut to 300 characters again here (the database CHECK is the last guard).
     * Finding ids are kept: the score cites them. The injection flag is recorded in the run log by the executor ("findings" line).
     */
    async saveFindings(runId, findings: Finding[], _injectionFlagged) {
      const run = await getRun(runId);
      if (!run) return;
      if (findings.length > 0) {
        const rows = findings.map((f) => ({
          id: f.id,
          org_id: run.org_id,
          company_id: run.company_id,
          run_id: runId,
          claim: f.claim,
          field: f.field ?? null,
          label: f.label,
          source_url: f.source_url ?? null,
          retrieved_at: f.retrieved_at ?? null,
          published_on: f.published_on ?? null,
          snippet: f.snippet === undefined ? null : f.snippet.slice(0, SNIPPET_MAX_CHARS),
          signal_type: f.signal_type ?? null,
        }));
        const { error } = await db.from("findings").upsert(rows, { onConflict: "id" });
        if (error) throw new Error("DB_WRITE_FAILED");
      }
      let del = db.from("findings").delete().eq("company_id", run.company_id).eq("org_id", run.org_id);
      del = del.or(`run_id.is.null,run_id.neq.${runId}`);
      const { error: delError } = await del;
      if (delError) throw new Error("DB_WRITE_FAILED");
    },

    /**
     * M4. Stores the score of this run for the company. Only a SCORED outcome has a row (criteria with fact ids, summary, ICP version);
     * NO_EVIDENCE and NEEDS_RESOLUTION have none, and any older score of the company is removed so no stale score is shown.
     * The plain reason is in the run's final message and its "score" log line.
     */
    async saveScore(runId, outcome) {
      const run = await getRun(runId);
      if (!run) return;
      let keep: string | null = null;
      if (outcome.status === "SCORED" && outcome.score) {
        const { data, error } = await db
          .from("scores")
          .insert({ org_id: run.org_id, company_id: run.company_id, icp_version: outcome.score.icp_version, criteria: outcome.score.criteria, summary: outcome.score.summary })
          .select("id");
        if (error || !data || data.length === 0) throw new Error("DB_WRITE_FAILED");
        keep = (data[0] as { id: string }).id;
      }
      let del = db.from("scores").delete().eq("company_id", run.company_id).eq("org_id", run.org_id);
      if (keep) del = del.neq("id", keep);
      const { error: delError } = await del;
      if (delError) throw new Error("DB_WRITE_FAILED");
    },

    async requeueOrFail(runId, reason) {
      const run = await getRun(runId);
      if (!run) return false;
      const used = run.attempts; // claimRun already counted this attempt
      const now = new Date().toISOString();
      if (used < MAX_RUN_ATTEMPTS) {
        const { error } = await db.from("research_runs").update({ status: "QUEUED" }).eq("id", runId).eq("org_id", run.org_id).eq("status", "RESEARCHING");
        if (error) throw new Error("DB_WRITE_FAILED");
        await setCompanyStatus(run, "QUEUED");
        await db.from("run_log_entries").insert({ org_id: run.org_id, run_id: runId, event: "run_requeued", details: { attempt: used, message: reason } });
        return true;
      }
      const { error } = await db.from("research_runs").update({ status: "FAILED", ended_at: now }).eq("id", runId).eq("org_id", run.org_id);
      if (error) throw new Error("DB_WRITE_FAILED");
      await db.from("run_log_entries").insert({
        org_id: run.org_id,
        run_id: runId,
        event: "run_result",
        details: { status: "FAILED", company_status: "FAILED", message: reason, partial: false, pages_fetched: 0 },
      });
      await setCompanyStatus(run, "FAILED");
      return false;
    },
  };
}
