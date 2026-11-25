/**
 * msw handlers for the Milestone 3 routes (route table: lib/contracts/run.ts) and the scripted research runs behind them.
 *
 * A run advances one step each time it is read (GET /api/runs/[id] or GET /api/companies/[id]/research), so the screens
 * show QUEUED, RESEARCHING and a final status over a few polls. The company's domain picks the outcome:
 *   blocked...   the site answers 403 to the first page      -> RESTRICTED (0 pages)
 *   robots...    robots.txt disallows the pages              -> RESTRICTED (0 pages)
 *   offline...   the domain does not resolve                 -> UNREACHABLE
 *   flaky...     the first attempt fails, a retry works      -> FAILED, then RESEARCHED after "Retry"
 *   anything else                                            -> RESEARCHED (8 pages, 0 findings: extraction arrives in M4)
 * Cancelling a running run ends it as CANCELLED at the next step, keeping the pages already read (AC33).
 */
import { http, HttpResponse } from "msw";
import type { ApiErrorCode } from "@/lib/contracts/org";
import type { CompanyDetail } from "@/lib/contracts/company";
import { ACTIVE_RUN_STATUSES, MAX_RUN_ATTEMPTS, type RunDetail, type RunLogEntryView, type RunSummary } from "@/lib/contracts/run";
import { FINAL_BLOCKING_STATUSES, type Role } from "@/lib/contracts/status";
import { seedM2, runImport } from "./intake";
import { buildEvidence, finalStatusFor, M4_CSV, scenarioFor } from "./evidence";
import { saveMockDb, type MockDb, type MockRun } from "./state";

function fail(status: number, code: ApiErrorCode, message: string) {
  return HttpResponse.json({ error: { code, message } }, { status });
}

export type MockOutcome = "success" | "blocked" | "robots" | "offline" | "flaky";

export function outcomeFor(domain: string): MockOutcome {
  const d = domain.toLowerCase();
  if (d.includes("blocked")) return "blocked";
  if (d.includes("robots")) return "robots";
  if (d.includes("offline")) return "offline";
  if (d.includes("flaky")) return "flaky";
  return "success";
}

let logCounter = 1;
let runCounter = 1;
const PAGES = ["/", "/about", "/services", "/customers", "/news", "/contact", "/careers", "/locations"];

function entry(event: string, extra: Partial<Omit<RunLogEntryView, "id" | "at" | "event">> = {}): RunLogEntryView {
  return { id: logCounter++, at: new Date().toISOString(), event, url: null, http_status: null, robots_decision: null, details: {}, ...extra };
}

function pageRead(domain: string, path: string): RunLogEntryView {
  return entry("Page read", { url: `https://${domain}${path}`, http_status: 200, robots_decision: "allowed" });
}

function setCompanyStatus(db: MockDb, id: string, status: CompanyDetail["status"]) {
  const c = db.companies.find((x) => x.id === id);
  if (c) c.status = status;
}

function finish(db: MockDb, run: MockRun, status: RunDetail["status"], message: string, pages: number, partial = false) {
  run.status = status;
  run.message = message;
  run.pages_fetched = pages;
  run.partial = partial;
  run.ended_at = new Date().toISOString();
  setCompanyStatus(db, run.company_id, status as CompanyDetail["status"]);
}

/** Moves a run one step forward. Called on every read of the run while it is active. */
export function advanceRun(db: MockDb, run: MockRun): void {
  if (!ACTIVE_RUN_STATUSES.includes(run.status)) return;
  const company = db.companies.find((c) => c.id === run.company_id);
  const domain = company?.domain ?? "example.example";
  const outcome = outcomeFor(domain);
  run.polls += 1;

  if (run.status === "QUEUED") {
    if (run.cancel_requested) return void finish(db, run, "CANCELLED", "Cancelled before it started. Nothing was read.", 0);
    run.status = "RESEARCHING";
    run.attempts += 1;
    run.started_at ??= new Date().toISOString();
    run.message = "Reading the company's website.";
    run.log.push(entry("Run started", { details: { attempt: run.attempts } }));
    setCompanyStatus(db, run.company_id, "RESEARCHING");
    return;
  }

  // RESEARCHING: honour a cancel request before the next "Firecrawl call" (FR-CAP-4).
  if (run.cancel_requested) {
    const partial = run.pages_fetched > 0;
    run.log.push(entry("Run cancelled"));
    return void finish(db, run, "CANCELLED", partial ? `Cancelled. The ${run.pages_fetched} pages already read were kept.` : "Cancelled. No pages had been read yet.", run.pages_fetched, partial);
  }

  const step = run.polls - 1; // QUEUED -> RESEARCHING used poll 1 of this attempt's counter
  if (outcome === "offline") {
    run.log.push(entry("Domain lookup failed", { details: { reason: "The domain did not resolve" } }));
    return void finish(db, run, "UNREACHABLE", "We could not reach this website. The domain does not seem to exist or is offline.", 0);
  }
  if (outcome === "robots") {
    run.log.push(entry("robots.txt read", { url: `https://${domain}/robots.txt`, http_status: 200, robots_decision: "disallowed" }));
    return void finish(db, run, "RESTRICTED", "The website's robots.txt asks automated readers to stay out, so no pages were read.", 0);
  }
  if (outcome === "blocked") {
    run.log.push(entry("robots.txt read", { url: `https://${domain}/robots.txt`, http_status: 404, robots_decision: "unavailable" }));
    run.log.push(entry("Page blocked", { url: `https://${domain}/`, http_status: 403, robots_decision: "allowed" }));
    return void finish(db, run, "RESTRICTED", "The website refused our request (HTTP 403), so no pages were read. We do not try to get around that.", 0);
  }
  if (outcome === "flaky" && run.attempts < 2) {
    if (run.pages_fetched === 0) {
      run.pages_fetched = 2;
      run.log.push(entry("robots.txt read", { url: `https://${domain}/robots.txt`, http_status: 200, robots_decision: "allowed" }), pageRead(domain, "/"), pageRead(domain, "/about"));
      return;
    }
    run.log.push(entry("Page failed", { url: `https://${domain}/services`, http_status: 503, robots_decision: "allowed" }));
    return void finish(db, run, "FAILED", "The website kept answering with a temporary error, so the run stopped. You can try again.", run.pages_fetched);
  }

  // Success path: robots.txt, then pages in small batches, then the closing log lines.
  if (step === 1) {
    run.log.push(entry("robots.txt read", { url: `https://${domain}/robots.txt`, http_status: 200, robots_decision: "allowed" }));
    return;
  }
  const next = Math.min(run.pages_fetched + 3, 8);
  for (let i = run.pages_fetched; i < next; i += 1) run.log.push(pageRead(domain, PAGES[i]));
  run.pages_fetched = next;
  if (next < 8) {
    run.message = `Reading the company's website. ${next} pages read so far.`;
    return;
  }
  if (scenarioFor(domain) === "awaiting_ai") {
    // Development (CR-004): extraction is a task for Claude Code. The run stays RESEARCHING until the answer is saved.
    if (!run.log.some((l) => l.event === "awaiting_ai")) run.log.push(entry("awaiting_ai", { details: { task: "extract" } }));
    run.message = "Pages read. Waiting for the AI step.";
    return;
  }
  const final = finalStatusFor(domain);
  const ev = company ? buildEvidence(company) : null;
  const usable = ev?.score.usable_facts ?? 0;
  run.log.push(entry("Facts saved", { details: { findings: ev?.findings.length ?? 0 } }));
  const message =
    final === "NO_EVIDENCE"
      ? `We read ${next} pages from ${domain} but found fewer than 2 facts we can cite, so there is no score.`
      : final === "NEEDS_RESOLUTION"
        ? `We read ${next} pages from ${domain}. Two pages disagree on a fact, so a reviewer needs to choose the right one.`
        : `We read ${next} pages from ${domain} and found ${usable} facts we can cite. The score is below.`;
  finish(db, run, final, message, next);
}

const toDetail = (r: MockRun): RunDetail => ({ ...r, polls: undefined } as RunDetail);
const toSummary = (r: MockRun): RunSummary => ({ ...r, log: undefined, polls: undefined } as RunSummary);

export function researchHandlers(db: MockDb) {
  const guard = (allowed: Role[], what: string) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (!db.roles.some((r) => allowed.includes(r))) return fail(403, "FORBIDDEN", `Your role does not allow you to ${what}.`);
    return null;
  };
  const READ: Role[] = ["admin", "researcher", "reviewer"];
  const WRITE: Role[] = ["admin", "researcher"];
  const notFound = () => fail(404, "NOT_FOUND", "We could not find that.");
  const latestFor = (companyId: string) => db.runs.find((r) => r.company_id === companyId); // newest first

  return [
    http.post("*/api/companies/:id/research", ({ params }) => {
      const denied = guard(WRITE, "start research");
      if (denied) return denied;
      const company = db.companies.find((c) => c.id === params.id);
      if (!company) return notFound();
      if (db.icpVersions.length === 0) return fail(409, "CONFLICT", "Set up an ICP first. Research needs to know what a good fit looks like.");
      if (FINAL_BLOCKING_STATUSES.includes(company.status) || company.status === "ON_HOLD") {
        return fail(409, "CONFLICT", "This company is suppressed, an existing client, a duplicate or on hold, so it will not be researched.");
      }
      const active = latestFor(company.id);
      if (active && ACTIVE_RUN_STATUSES.includes(active.status)) return HttpResponse.json(toSummary(active), { status: 200 });
      const run: MockRun = {
        id: `run_${runCounter++}`,
        company_id: company.id,
        status: "QUEUED",
        message: "Waiting for a worker to start.",
        pages_fetched: 0,
        attempts: 0,
        cancel_requested: false,
        partial: false,
        started_at: null,
        ended_at: null,
        created_at: new Date().toISOString(),
        log: [],
        polls: 0,
      };
      db.runs.unshift(run);
      company.status = "QUEUED";
      saveMockDb();
      return HttpResponse.json(toSummary(run), { status: 202 });
    }),
    http.get("*/api/companies/:id/research", ({ params }) => {
      const denied = guard(READ, "see research");
      if (denied) return denied;
      const company = db.companies.find((c) => c.id === params.id);
      if (!company) return notFound();
      const run = latestFor(company.id);
      if (run) advanceRun(db, run);
      saveMockDb();
      return HttpResponse.json({ run: run ? toDetail(run) : null });
    }),
    http.get("*/api/runs/:id", ({ params }) => {
      const denied = guard(READ, "see research");
      if (denied) return denied;
      const run = db.runs.find((r) => r.id === params.id);
      if (!run) return notFound();
      advanceRun(db, run);
      saveMockDb();
      return HttpResponse.json(toDetail(run));
    }),
    http.post("*/api/runs/:id/cancel", ({ params }) => {
      const denied = guard(WRITE, "cancel research");
      if (denied) return denied;
      const run = db.runs.find((r) => r.id === params.id);
      if (!run) return notFound();
      if (!ACTIVE_RUN_STATUSES.includes(run.status)) return fail(409, "CONFLICT", "This run has already finished, so there is nothing to cancel.");
      if (run.status === "QUEUED") {
        run.cancel_requested = true;
        finish(db, run, "CANCELLED", "Cancelled before it started. Nothing was read.", 0);
      } else {
        run.cancel_requested = true;
        run.message = "Stopping before the next page. Pages already read are kept.";
      }
      saveMockDb();
      return HttpResponse.json(toSummary(run));
    }),
    http.post("*/api/runs/:id/retry", ({ params }) => {
      const denied = guard(WRITE, "retry research");
      if (denied) return denied;
      const run = db.runs.find((r) => r.id === params.id);
      if (!run) return notFound();
      if (run.status !== "FAILED" || run.attempts >= MAX_RUN_ATTEMPTS) return fail(409, "CONFLICT", "Only a failed run with fewer than 3 attempts can be retried.");
      run.status = "QUEUED";
      run.message = "Waiting for a worker to start.";
      run.ended_at = null;
      run.cancel_requested = false;
      run.polls = 0;
      setCompanyStatus(db, run.company_id, "QUEUED");
      saveMockDb();
      return HttpResponse.json(toSummary(run), { status: 200 });
    }),
  ];
}

const M3_CSV = [
  "company_name,domain,country,source_of_record,collected_on,employees,contact_role,contact_email,notes",
  "Summit Fabrication,summitfab.example,GB,Own CRM export,2026-11-10,95,,,",
  "Fortress Hardware,blocked-fortress.example,GB,Own CRM export,2026-11-10,60,,,",
  "Gatekeeper Print,robots-gatekeeper.example,GB,Own CRM export,2026-11-10,40,,,",
  "Vanished Textiles,offline-vanished.example,GB,Own CRM export,2026-11-10,30,,,",
  "Wobbly Foods,flaky-wobbly.example,GB,Own CRM export,2026-11-10,70,,,",
].join("\n");

/** `?mock-seed=m3`: the M2 sample data, an ICP, and five companies whose domains pick the research outcome. */
export function seedM3(db: MockDb): void {
  seedM2(db);
  if (db.icpVersions.length === 0) {
    const criteria = { industries: ["Logistics", "Food manufacturing"], countries: ["GB", "IE"], employees_min: 20, employees_max: 500, signals: ["expansion" as const], exclusions: ["Recruitment agencies"], freshness_months: 12 };
    db.icpVersions = [{ id: "icp_1", version: 1, criteria, source: "manual" as const, evidence: [], created_by: db.user.email, created_at: "2026-11-20T09:30:00.000Z" }];
  }
  runImport(db, "research-samples.csv", M3_CSV);
}

/** `?mock-seed=m4`: the M2 sample data, an ICP that lists both signals, and seven companies for the M4 evidence scenarios. */
export function seedM4(db: MockDb): void {
  seedM2(db);
  const criteria = { industries: ["Logistics", "Food manufacturing"], countries: ["GB", "IE"], employees_min: 20, employees_max: 500, signals: ["expansion" as const, "hiring" as const], exclusions: ["Recruitment agencies"], freshness_months: 12 };
  db.icpVersions = [{ id: "icp_1", version: 1, criteria, source: "manual" as const, evidence: [], created_by: db.user.email, created_at: "2026-11-20T09:30:00.000Z" }];
  runImport(db, "evidence-samples.csv", M4_CSV);
}
