/**
 * msw handlers for the Milestone 4 routes (route table: lib/contracts/evidence.ts) and the scripted evidence behind them.
 * The company's domain picks the scenario once its run has finished (the mock never calls an AI; the scoring text is hand-written
 * to follow the kickoff rules in project-docs/m4-kickoff.md):
 *   awaiting...   the run stays RESEARCHING with `awaiting_ai` in its log (development: waiting for Claude Code)
 *   nothing...    no usable facts                                   -> NO_EVIDENCE (AC15)
 *   oldnews...    one fresh fact and one STALE fact                  -> NO_EVIDENCE (AC16)
 *   conflict...   two employee counts disagree (120 vs 300)          -> NEEDS_RESOLUTION (AC17, AC18); a reviewer picks, then SCORED
 *   guess...      an AI guess plus company size "from your file"     -> SCORED with 2 unknown
 *   inject...     instruction-like page text was flagged             -> SCORED, injection warning
 *   anything else four verified facts, C2 matches the file           -> SCORED, 4 met (AC24)
 */
import { http, HttpResponse } from "msw";
import type { ApiErrorCode } from "@/lib/contracts/org";
import type { CompanyDetail } from "@/lib/contracts/company";
import { ResolutionInput, type FindingList, type FindingView, type ScoreResult } from "@/lib/contracts/evidence";
import type { RunStatus } from "@/lib/contracts/run";
import type { Role } from "@/lib/contracts/status";
import { saveMockDb, type MockDb } from "./state";

export type EvidenceScenario = "awaiting_ai" | "nothing" | "oldnews" | "conflict" | "guess" | "inject" | "scored";

export function scenarioFor(domain: string): EvidenceScenario {
  const d = domain.toLowerCase();
  if (d.includes("awaiting")) return "awaiting_ai";
  if (d.includes("nothing")) return "nothing";
  if (d.includes("oldnews")) return "oldnews";
  if (d.includes("conflict")) return "conflict";
  if (d.includes("guess")) return "guess";
  if (d.includes("inject")) return "inject";
  return "scored";
}

/** The status a finished run of this scenario ends in (before any resolution). */
export function finalStatusFor(domain: string): Extract<RunStatus, "RESEARCHED" | "NO_EVIDENCE" | "NEEDS_RESOLUTION"> {
  const s = scenarioFor(domain);
  if (s === "nothing" || s === "oldnews") return "NO_EVIDENCE";
  if (s === "conflict") return "NEEDS_RESOLUTION";
  return "RESEARCHED";
}

const NOW = "2026-11-25T09:30:00.000Z";

function verified(domain: string, id: string, path: string, over: Partial<FindingView>): FindingView {
  return {
    id,
    claim: "",
    label: "VERIFIED_SOURCE",
    source_url: `https://${domain}${path}`,
    retrieved_at: NOW,
    citable: true,
    resolution: null,
    note: null,
    ...over,
  };
}

interface Evidence {
  findings: FindingView[];
  injection: boolean;
  score: ScoreResult;
}

const notScored = (status: ScoreResult["status"], reason: string, usable: number): ScoreResult => ({ status, score: null, reason, usable_facts: usable, created_at: status === "NOT_RESEARCHED" ? null : NOW });

/** Findings and score for a company whose run has finished. `chosen` is the finding a reviewer picked in a conflict. */
export function buildEvidence(company: Pick<CompanyDetail, "id" | "domain" | "employees">, chosen?: string): Evidence {
  const d = company.domain;
  const scenario = scenarioFor(d);
  const employees = company.employees ?? 120;
  const industry = verified(d, "f_1", "/about", {
    claim: "Runs road freight and warehousing across the UK",
    field: "industry",
    snippet: "Since 2009 we have run road freight and warehousing for customers across the UK.",
  });
  const size = verified(d, "f_2", "/about", { claim: `About ${employees} employees`, field: "employee_count", snippet: `Our team of ${employees} people keeps the depots running.` });
  const expansion = verified(d, "f_3", "/news", {
    claim: "Opening a new depot in Leeds in 2026",
    signal_type: "expansion",
    published_on: "2026-10-14",
    snippet: "We are opening a new depot in Leeds early next year to serve northern customers.",
  });
  const hiring = verified(d, "f_4", "/careers", { claim: "Hiring drivers and warehouse staff", signal_type: "hiring", published_on: "2026-11-02", snippet: "We are hiring HGV drivers and warehouse operatives at all sites." });

  if (scenario === "nothing") {
    return { findings: [], injection: false, score: notScored("NO_EVIDENCE", "Fewer than 2 verified facts were found, so there is nothing to score and no draft can be written.", 0) };
  }

  if (scenario === "oldnews") {
    const stale: FindingView = {
      ...verified(d, "f_2", "/news", { claim: "Opened a new depot in Hull", signal_type: "expansion", published_on: "2024-03-02", snippet: "Our new Hull depot opened its doors this spring." }),
      label: "STALE",
      citable: false,
      note: "Older than your 12-month limit, so it does not count as current evidence.",
    };
    return { findings: [industry, stale], injection: false, score: notScored("NO_EVIDENCE", "Only 1 fact is current and verified (one was older than your 12-month limit). Fewer than 2 are needed, so there is nothing to score.", 1) };
  }

  if (scenario === "conflict") {
    const a = verified(d, "f_2a", "/about", { claim: "About 120 employees", field: "employee_count", snippet: "Our team of 120 people keeps the depots running." });
    const b = verified(d, "f_2b", "/news", { claim: "About 300 employees", field: "employee_count", snippet: "With 300 staff, we are one of the region's larger hauliers.", published_on: "2026-09-20" });
    if (!chosen) {
      const open = (f: FindingView, other: string): FindingView => ({
        ...f,
        label: "CONFLICTING",
        citable: false,
        note: `Another page says ${other}. Not cited until a reviewer chooses which one is right.`,
      });
      return {
        findings: [industry, open(a, "300"), open(b, "120"), expansion, hiring],
        injection: false,
        score: notScored("NEEDS_RESOLUTION", "Two pages disagree on the number of employees (120 and 300). There is no score until a reviewer or admin chooses which one is right.", 3),
      };
    }
    const keep = (f: FindingView): FindingView => (f.id === chosen ? { ...f, resolution: "CHOSEN", note: "Chosen by a reviewer as the right fact." } : { ...f, label: "CONFLICTING", citable: false, resolution: "REJECTED", note: "A reviewer rejected this fact, so it is not used." });
    const kept = chosen === "f_2b" ? 300 : 120;
    return {
      findings: [industry, keep(a), keep(b), expansion, hiring],
      injection: false,
      score: {
        status: "SCORED",
        score: {
          company_id: company.id,
          icp_version: 1,
          criteria: [
            { id: "C1_industry", result: "MET", fact_ids: ["f_1"], basis: "VERIFIED_SOURCE", explanation: "The website says it runs road freight and warehousing, which matches your Logistics industry." },
            { id: "C2_size", result: "MET", fact_ids: [chosen], basis: "VERIFIED_SOURCE", explanation: `A reviewer chose ${kept} employees, which is inside your 20 to 500 range.` },
            { id: "C3_expansion", result: "MET", fact_ids: ["f_3"], basis: "VERIFIED_SOURCE", explanation: "A news page from October 2026 says it is opening a new depot, which is a current expansion signal." },
            { id: "C4_hiring", result: "MET", fact_ids: ["f_4"], basis: "VERIFIED_SOURCE", explanation: "The careers page says it is hiring drivers and warehouse staff." },
          ],
          summary: { met: 4, not_met: 0, unknown: 0 },
        },
        reason: null,
        usable_facts: 4,
        created_at: NOW,
      },
    };
  }

  if (scenario === "guess") {
    const website = verified(d, "f_5", "/about", { claim: "Family-owned since 2009", field: "founded", signal_type: "website", snippet: "A family business since 2009, we know every road between here and Dover." });
    const hypothesis: FindingView = {
      id: "f_6",
      claim: "Probably planning to expand into Ireland",
      label: "AI_HYPOTHESIS",
      citable: false,
      resolution: null,
      note: "An AI guess, not found in the page text. It never decides a score and is never cited.",
    };
    return {
      findings: [industry, website, hypothesis],
      injection: false,
      score: {
        status: "SCORED",
        score: {
          company_id: company.id,
          icp_version: 1,
          criteria: [
            { id: "C1_industry", result: "MET", fact_ids: ["f_1"], basis: "VERIFIED_SOURCE", explanation: "The website says it runs road freight and warehousing, which matches your Logistics industry." },
            { id: "C2_size", result: "MET", fact_ids: [], basis: "USER_SUPPLIED", explanation: `Your file says ${employees} employees, which is inside your 20 to 500 range. The website does not give a headcount.` },
            { id: "C3_expansion", result: "UNKNOWN", fact_ids: [], basis: "NONE", explanation: "No current expansion news was found on the website. That is not the same as no expansion." },
            { id: "C4_hiring", result: "UNKNOWN", fact_ids: [], basis: "NONE", explanation: "No hiring page or job posting was found. That is not the same as not hiring." },
          ],
          summary: { met: 2, not_met: 0, unknown: 2 },
        },
        reason: null,
        usable_facts: 2,
        created_at: NOW,
      },
    };
  }

  // scored (AC24) and inject share the same facts; inject adds the warning.
  return {
    findings: [industry, size, expansion, hiring],
    injection: scenario === "inject",
    score: {
      status: "SCORED",
      score: {
        company_id: company.id,
        icp_version: 1,
        criteria: [
          { id: "C1_industry", result: "MET", fact_ids: ["f_1"], basis: "VERIFIED_SOURCE", explanation: "The website says it runs road freight and warehousing, which matches your Logistics industry." },
          { id: "C2_size", result: "MET", fact_ids: ["f_2"], basis: "VERIFIED_SOURCE", explanation: `The website says about ${employees} employees, inside your 20 to 500 range. It matches the ${employees} in your file.` },
          { id: "C3_expansion", result: "MET", fact_ids: ["f_3"], basis: "VERIFIED_SOURCE", explanation: "A news page from October 2026 says it is opening a new depot, which is a current expansion signal." },
          { id: "C4_hiring", result: "MET", fact_ids: ["f_4"], basis: "VERIFIED_SOURCE", explanation: "The careers page says it is hiring drivers and warehouse staff." },
        ],
        summary: { met: 4, not_met: 0, unknown: 0 },
      },
      reason: null,
      usable_facts: 4,
      created_at: NOW,
    },
  };
}

const EVIDENCE_RUN: RunStatus[] = ["RESEARCHED", "NO_EVIDENCE", "NEEDS_RESOLUTION"];

function fail(status: number, code: ApiErrorCode, message: string, fields?: Record<string, string>) {
  return HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
}

export function evidenceHandlers(db: MockDb) {
  const guard = (allowed: Role[], what: string) => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    if (!db.roles.some((r) => allowed.includes(r))) return fail(403, "FORBIDDEN", `Your role does not allow you to ${what}.`);
    return null;
  };
  const READ: Role[] = ["admin", "researcher", "reviewer"];
  const notFound = () => fail(404, "NOT_FOUND", "We could not find that.");
  /** Evidence exists only for the latest finished run (kickoff decision 7). */
  const finishedRun = (companyId: string) => {
    const latest = db.runs.find((r) => r.company_id === companyId);
    return latest && EVIDENCE_RUN.includes(latest.status) ? latest : null;
  };

  return [
    http.get("*/api/companies/:id/findings", ({ params }) => {
      const denied = guard(READ, "see findings");
      if (denied) return denied;
      const company = db.companies.find((c) => c.id === params.id);
      if (!company) return notFound();
      const run = finishedRun(company.id);
      if (!run) return HttpResponse.json({ run_id: null, findings: [], injection_flagged: false } satisfies FindingList);
      const ev = buildEvidence(company, db.resolutions[company.id]);
      return HttpResponse.json({ run_id: run.id, findings: ev.findings, injection_flagged: ev.injection } satisfies FindingList);
    }),
    http.get("*/api/companies/:id/score", ({ params }) => {
      const denied = guard(READ, "see the score");
      if (denied) return denied;
      const company = db.companies.find((c) => c.id === params.id);
      if (!company) return notFound();
      if (!finishedRun(company.id)) return HttpResponse.json(notScored("NOT_RESEARCHED", "", 0) satisfies ScoreResult);
      return HttpResponse.json(buildEvidence(company, db.resolutions[company.id]).score);
    }),
    http.post("*/api/companies/:id/resolution", async ({ params, request }) => {
      const denied = guard(["admin", "reviewer"], "resolve a conflict");
      if (denied) return denied;
      const company = db.companies.find((c) => c.id === params.id);
      if (!company) return notFound();
      const parsed = ResolutionInput.safeParse(await request.json().catch(() => undefined));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Choose which fact is right.", { finding_id: "Choose which fact is right" });
      const run = finishedRun(company.id);
      const open = run && company.status === "NEEDS_RESOLUTION" ? buildEvidence(company).findings.filter((f) => f.label === "CONFLICTING") : [];
      if (open.length === 0) return fail(409, "CONFLICT", "There is nothing to resolve for this company.");
      if (!open.some((f) => f.id === parsed.data.finding_id)) return fail(409, "CONFLICT", "That fact is not part of an open conflict.");
      db.resolutions[company.id] = parsed.data.finding_id;
      company.status = "RESEARCHED";
      if (run) run.status = "RESEARCHED";
      saveMockDb();
      return HttpResponse.json(buildEvidence(company, parsed.data.finding_id).score);
    }),
  ];
}

const M4_CSV = [
  "company_name,domain,country,source_of_record,collected_on,employees,contact_role,contact_email,notes",
  "Northwind Logistics,northwind.example,GB,Own CRM export,2026-11-10,120,,,",
  "Nothing Found Ltd,nothing.example,GB,Own CRM export,2026-11-10,40,,,",
  "Old News Haulage,oldnews.example,GB,Own CRM export,2026-11-10,80,,,",
  "Conflict Freight,conflict.example,GB,Own CRM export,2026-11-10,150,,,",
  "Guesswork Transport,guess.example,GB,Own CRM export,2026-11-10,95,,,",
  "Injecto Supplies,inject.example,GB,Own CRM export,2026-11-10,60,,,",
  "Awaiting Cargo,awaiting-cargo.example,GB,Own CRM export,2026-11-10,70,,,",
].join("\n");

export { M4_CSV };
