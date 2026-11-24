/**
 * Live helpers for the M3 (research pipeline) acceptance suites (WS-QA). Written against lib/contracts/run.ts only.
 * Everything goes through the app routes as a signed-in test user. The app must run with AI_PROVIDER=mock, which reads
 * the fixture sites in lib/research/__fixtures__/sites.ts with an instant clock (so a run ends in a second or two).
 */
import { expect } from "vitest";
import { ICP_X8 } from "../fixtures";
import { LatestRun, RunDetail, RunStatus, TERMINAL_RUN_STATUSES, type RunLogEntryView } from "../../lib/contracts/run";
import { expectOk } from "./assertions";
import { addManualCompany } from "./m2";
import type { Harness, HttpResult, TestClient } from "./supabase";

/**
 * Fixture domains the mock app knows (lib/research/__fixtures__/sites.ts). One place to change if the BE mock set differs.
 * `unresolvable` is not a fixture site: the mock reader answers every page of an unknown host with an empty 404 page (AC14 expects UNREACHABLE).
 */
export const M3_DOMAINS = {
  /** Readable site with robots rules, links to news, careers and services (S01). */
  readable: "northwind.example",
  /** Every page answers 403 (AC11, S08 ironclad.example in the PRD). */
  forbidden: "blocked.example",
  /** robots.txt disallows everything (AC12, S09 quietpine.example in the PRD). */
  robotsDisallow: "norobots.example",
  /** Home page redirects to parking.example (AC13, X4). */
  parked: "moved.example",
  /** Does not resolve (AC14, S03 ghostworks.invalid). */
  unresolvable: "ghostworks.invalid",
  /** CAPTCHA and login wall pages: RESTRICTED. */
  captcha: "captcha.example",
  loginWall: "members.example",
  /** Answers 429 (no retry). */
  rateLimited: "limited.example",
} as const;

/** Page text that must NEVER appear in a run log (FR-LOG-5). Taken from the fixture sites. */
export const PAGE_TEXT_SAMPLES = ["Northwind Logistics was founded in 2009", "Leeds warehouse opens in October", "Please verify you are human", "Please sign in to continue"] as const;

export const RESEARCH_END_TIMEOUT_MS = 60_000;

/** Save the X8 ICP so research is allowed (FR-ICP-4). */
export async function saveIcp(admin: TestClient): Promise<void> {
  const res = await admin.app("POST", "/api/icp", ICP_X8);
  expectOk(res);
}

/** Add one accepted company through the manual route and return its id. */
export async function addCompanyWithDomain(c: TestClient, domain: string, name = `QA ${domain}`, country = "GB"): Promise<string> {
  const { result } = await addManualCompany(c, { company_name: name, domain, country });
  expect(result.result, `${domain} is accepted at the gate`).toBe("ACCEPTED");
  expect(result.company_id).toBeTruthy();
  return result.company_id!;
}

export const startResearch = (c: TestClient, companyId: string): Promise<HttpResult> => c.app("POST", `/api/companies/${companyId}/research`);
export const cancelRun = (c: TestClient, runId: string): Promise<HttpResult> => c.app("POST", `/api/runs/${runId}/cancel`);
export const retryRun = (c: TestClient, runId: string): Promise<HttpResult> => c.app("POST", `/api/runs/${runId}/retry`);

export async function getRun(c: TestClient, runId: string): Promise<RunDetail> {
  const res = await c.app("GET", `/api/runs/${runId}`);
  expectOk(res);
  return RunDetail.parse(res.json);
}

export async function latestRun(c: TestClient, companyId: string): Promise<LatestRun> {
  const res = await c.app("GET", `/api/companies/${companyId}/research`);
  expectOk(res);
  return LatestRun.parse(res.json);
}

/** Start research, expect 202 and a QUEUED or RESEARCHING run, and return its id. */
export async function startAndGetRunId(c: TestClient, companyId: string): Promise<string> {
  const res = await startResearch(c, companyId);
  expect([200, 202], `start research answers 202 (HTTP ${res.status}: ${res.text.slice(0, 200)})`).toContain(res.status);
  const body = res.json as { id?: string } | null;
  expect(body?.id, "the start response is a RunSummary with an id").toBeTruthy();
  return body!.id!;
}

export const isTerminal = (status: string): boolean => (TERMINAL_RUN_STATUSES as readonly string[]).includes(RunStatus.parse(status));

/** Poll GET /api/runs/[id] until the run ends. Fails with the last status when the time limit passes. */
export async function pollUntilEnded(c: TestClient, runId: string, opts: { timeoutMs?: number; intervalMs?: number } = {}): Promise<RunDetail> {
  const deadline = Date.now() + (opts.timeoutMs ?? RESEARCH_END_TIMEOUT_MS);
  let last = await getRun(c, runId);
  while (!isTerminal(last.status)) {
    if (Date.now() > deadline) throw new Error(`run ${runId} did not end in time; last status ${last.status}, pages ${last.pages_fetched}, attempts ${last.attempts}`);
    await new Promise((r) => setTimeout(r, opts.intervalMs ?? 500));
    last = await getRun(c, runId);
  }
  return last;
}

/** Import-free shortcut used by most suites: company with a fixture domain, research started, run polled to its end. */
export async function researchToEnd(c: TestClient, companyId: string): Promise<RunDetail> {
  return pollUntilEnded(c, await startAndGetRunId(c, companyId));
}

/** Drafts of a company read with the secret key (an unresearched or restricted company never has one, AC11 to AC14, AC33). */
export const dbDrafts = (h: Harness, orgId: string, companyId: string) =>
  h.readAdmin<{ id: string; state: string }>("drafts", `select=id,state&org_id=eq.${orgId}&company_id=eq.${companyId}`);

export const dbRuns = (h: Harness, orgId: string, companyId: string) =>
  h.readAdmin<{ id: string; status: string; pages_fetched: number; attempts: number; cancel_requested: boolean }>(
    "research_runs",
    `select=id,status,pages_fetched,attempts,cancel_requested&org_id=eq.${orgId}&company_id=eq.${companyId}&order=created_at.asc`,
  );

export const dbFindings = (h: Harness, orgId: string, companyId: string) =>
  h.readAdmin<{ id: string; claim: string; label: string; run_id: string | null }>("findings", `select=id,claim,label,run_id&org_id=eq.${orgId}&company_id=eq.${companyId}`);

export const dbCompanyStatus = async (h: Harness, orgId: string, companyId: string): Promise<string | undefined> =>
  (await h.readAdmin<{ status: string }>("companies", `select=status&org_id=eq.${orgId}&id=eq.${companyId}`))[0]?.status;

/** Entries of the run log whose url is on the given host (the log keeps URLs, never page text). */
export const logForHost = (log: RunLogEntryView[], host: string): RunLogEntryView[] =>
  log.filter((e) => {
    if (!e.url) return false;
    try {
      return new URL(e.url).hostname === host;
    } catch {
      return e.url.includes(host);
    }
  });

/** Whole log as one lowercase string (events, urls, details) for "mentions" checks. */
export const logText = (log: RunLogEntryView[]): string => JSON.stringify(log).toLowerCase();

/** Does the run log mention the PRD event code (for example SITE_INACCESSIBLE) in an event name or in the details? */
export const logMentions = (log: RunLogEntryView[], code: string): boolean => logText(log).includes(code.toLowerCase());

/** FR-LOG-5: the run log holds no page text. Returns the samples found (an empty array means clean). */
export function pageTextInLog(log: RunLogEntryView[], samples: readonly string[] = PAGE_TEXT_SAMPLES): string[] {
  const text = logText(log);
  return samples.filter((s) => text.includes(s.toLowerCase()));
}

/** Log entries that look like a page fetch (a URL with an HTTP status). Excludes robots.txt requests. */
export const fetchEntries = (log: RunLogEntryView[]): RunLogEntryView[] => log.filter((e) => e.url && e.http_status !== null && !/robots\.txt/i.test(e.url));

/** Every distinct host named in the log URLs. */
export function hostsInLog(log: RunLogEntryView[]): string[] {
  const hosts = new Set<string>();
  for (const e of log) {
    if (!e.url) continue;
    try {
      hosts.add(new URL(e.url).hostname);
    } catch {
      /* not a URL */
    }
  }
  return [...hosts];
}

/** Run row as a log-free summary line for failure messages. */
export const describeRun = (r: RunDetail): string => `${r.status} pages=${r.pages_fetched} attempts=${r.attempts} partial=${r.partial} message="${r.message}"`;
