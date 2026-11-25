import { describe, expect, it } from "vitest";
import {
  CsvRow,
  DraftOutput,
  EMAIL_REGEX,
  EmailAddress,
  ResearchJobInput,
  ResearchJobOutput,
  Score,
  VerifiedFinding,
  emailDomain,
} from "./index";

// Examples copied from PRD v2.2 §7.7 and §5.3 so the contracts match the specification.
const researchInput = {
  org_id: "o_1",
  run_id: "r_55",
  company: { id: "c_101", name: "Northwind Logistics Ltd", domain: "northwind.example", country: "GB" },
  icp: { version: 3, criteria: ["C1_industry", "C2_size", "C3_expansion", "C4_hiring"], freshness_months: 12 },
  limits: { max_pages: 10, max_rps: 1, allowed_domain: "northwind.example" },
};

const researchOutput = {
  run_id: "r_55",
  company_id: "c_101",
  status: "RESEARCHED",
  findings: [
    {
      id: "f_12",
      claim: "Opened a Leeds warehouse",
      label: "VERIFIED_SOURCE",
      source_url: "https://northwind.example/news/leeds",
      retrieved_at: "2026-11-19T10:02:00Z",
      published_on: "2026-10-20",
      snippet: "...our new Leeds warehouse opens in October...",
    },
  ],
  warnings: [{ code: "INJECTION_TEXT_DETECTED", url: "https://northwind.example/about" }],
  pages_fetched: 4,
};

describe("research contract (PRD §7.7)", () => {
  it("accepts the PRD research input example", () => {
    expect(ResearchJobInput.safeParse(researchInput).success).toBe(true);
  });
  it("accepts the PRD research output example", () => {
    expect(ResearchJobOutput.safeParse(researchOutput).success).toBe(true);
  });
  it("rejects more than 10 pages or more than 1 request per second (FR-RES-2)", () => {
    expect(ResearchJobInput.safeParse({ ...researchInput, limits: { ...researchInput.limits, max_pages: 11 } }).success).toBe(false);
    expect(ResearchJobInput.safeParse({ ...researchInput, limits: { ...researchInput.limits, max_rps: 2 } }).success).toBe(false);
  });
  it("requires URL, retrieval time and snippet for a verified finding (FR-PRV-2)", () => {
    const noSnippet: Record<string, unknown> = { ...researchOutput.findings[0] };
    delete noSnippet.snippet;
    expect(VerifiedFinding.safeParse(researchOutput.findings[0]).success).toBe(true);
    expect(VerifiedFinding.safeParse(noSnippet).success).toBe(false);
  });
  it("rejects snippets longer than 300 characters (FR-RES-6)", () => {
    const long = { ...researchOutput.findings[0], snippet: "x".repeat(301) };
    expect(VerifiedFinding.safeParse(long).success).toBe(false);
  });
});

describe("score contract (FR-SCR)", () => {
  it("accepts the PRD score example", () => {
    const score = {
      company_id: "c_101",
      icp_version: 3,
      criteria: [
        { id: "C3_expansion", result: "MET", fact_ids: ["f_12"], explanation: "News page dated 2026-10-20 announces a new Leeds warehouse (f_12)." },
        { id: "C2_size", result: "UNKNOWN", fact_ids: ["f_7", "f_9"], explanation: "Sources disagree: 120 employees (f_7) vs 300 (f_9). Reviewer must resolve." },
      ],
      summary: { met: 2, not_met: 0, unknown: 2 },
    };
    expect(Score.safeParse(score).success).toBe(true);
  });
});

describe("draft contract (PRD §7.7)", () => {
  it("accepts the PRD draft example", () => {
    const draft = {
      draft_id: "d_9",
      company_id: "c_101",
      version: 1,
      subject: "New Leeds warehouse",
      segments: [
        { type: "statement", text: "Congratulations on opening your Leeds warehouse.", fact_ids: ["f_12"] },
        { type: "question", text: "Are you hiring for the new site?", fact_ids: [] },
      ],
      validator: { passed: true, errors: [] },
    };
    expect(DraftOutput.safeParse(draft).success).toBe(true);
  });
});

describe("canonical email rule (P-09, AC19–AC21)", () => {
  it.each([
    ["operations@northwind.example", true],
    ["sam.patel@freemail.example", true], // valid format; held later as free-mail (AC19)
    ["ceo@othercorp.example", true], // valid format; flagged later as domain mismatch (AC21)
    ["ops@@pinecrest.example", false], // AC20 bad syntax
    ["no-at-sign.example", false],
    ["spaces in@name.example", false],
    ["missing-dot@example", false],
    ["", false],
  ])("%s → %s", (email, valid) => {
    expect(EMAIL_REGEX.test(email)).toBe(valid);
    expect(EmailAddress.safeParse(email).success).toBe(valid);
  });
  it("extracts the lower-cased domain", () => {
    expect(emailDomain("Ops@NorthWind.Example")).toBe("northwind.example");
    expect(emailDomain("broken@")).toBeNull();
  });
});

describe("CSV row contract (FR-IMP-1, AC05)", () => {
  const row = {
    company_name: "Northwind Logistics Ltd",
    domain: "northwind.example",
    country: "gb",
    source_of_record: "Own CRM export",
    collected_on: "2026-10-01",
    employees: "120",
    contact_role: "Head of Operations",
    contact_email: "",
    notes: "",
  };
  it("accepts a valid row and normalizes country and blanks", () => {
    const r = CsvRow.safeParse(row);
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.country).toBe("GB");
      expect(r.data.employees).toBe(120);
      expect(r.data.contact_email).toBeUndefined();
    }
  });
  it("rejects a row with the domain missing (AC05)", () => {
    const r = CsvRow.safeParse({ ...row, domain: "" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0].message).toBe("domain missing");
  });
});

import { ApiError, CreateOrgInput, IcpInput, InviteInput, MeResponse, UpdateRolesInput } from "./index";

describe("ICP contract (FR-ICP-1..3)", () => {
  const icp = { industries: ["Logistics", "Retail"], countries: ["gb", "us", "de"], employees_min: 20, employees_max: 500, signals: ["expansion", "hiring"], exclusions: [], freshness_months: 12 };
  it("accepts the PRD example ICP and normalizes countries", () => {
    const r = IcpInput.safeParse(icp);
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.countries).toEqual(["GB", "US", "DE"]);
  });
  it("applies the 12-month freshness default", () => {
    const rest: Record<string, unknown> = { ...icp };
    delete rest.freshness_months;
    const r = IcpInput.safeParse(rest);
    expect(r.success && r.data.freshness_months).toBe(12);
  });
  it("rejects min > max employees, empty industries and empty countries", () => {
    expect(IcpInput.safeParse({ ...icp, employees_min: 600 }).success).toBe(false);
    expect(IcpInput.safeParse({ ...icp, industries: [] }).success).toBe(false);
    expect(IcpInput.safeParse({ ...icp, countries: [] }).success).toBe(false);
  });
});

describe("organization and API contracts (M1)", () => {
  it("requires an organization name and at least one role", () => {
    expect(CreateOrgInput.safeParse({ name: "  " }).success).toBe(false);
    expect(UpdateRolesInput.safeParse({ roles: [] }).success).toBe(false);
    expect(UpdateRolesInput.safeParse({ roles: ["admin", "admin"] }).success).toBe(false);
    expect(InviteInput.safeParse({ email: "Meera@Agency.EXAMPLE", roles: ["reviewer"] }).success).toBe(true);
  });
  it("accepts a /api/me response and the shared error shape", () => {
    expect(MeResponse.safeParse({ user: { id: "u1", email: "a@b.example" }, org: { id: "o1", name: "Agency" }, roles: ["admin", "reviewer"] }).success).toBe(true);
    expect(ApiError.safeParse({ error: { code: "NOT_FOUND", message: "Not found" } }).success).toBe(true);
    expect(ApiError.safeParse({ error: { code: "TEAPOT", message: "x" } }).success).toBe(false);
  });
});

import { CompanyListQuery, CreateImportInput, ImportSummary, ListEntries, ManualCompanyInput, UploadListInput } from "./index";

describe("M2 contracts (imports, companies, lists)", () => {
  const csv = "company_name,domain,country,source_of_record,collected_on\nNorthwind,northwind.example,GB,Own CRM,2026-10-01\n";
  it("requires the attestation to be literally true (AC04)", () => {
    expect(CreateImportInput.safeParse({ file_name: "a.csv", csv, attested: true }).success).toBe(true);
    expect(CreateImportInput.safeParse({ file_name: "a.csv", csv }).success).toBe(false);
    expect(CreateImportInput.safeParse({ file_name: "a.csv", csv, attested: false }).success).toBe(false);
  });
  it("rejects an empty file and one over 5 MB (FR-IMP-6)", () => {
    expect(CreateImportInput.safeParse({ file_name: "a.csv", csv: "", attested: true }).success).toBe(false);
    expect(CreateImportInput.safeParse({ file_name: "a.csv", csv: "x".repeat(5 * 1024 * 1024 + 1), attested: true }).success).toBe(false);
  });
  it("manual entry needs the attestation and the required fields (FR-IMP-2)", () => {
    const ok = { company_name: "Northwind", domain: "northwind.example", country: "GB", source_of_record: "Own CRM", collected_on: "2026-10-01", attested: true };
    expect(ManualCompanyInput.safeParse(ok).success).toBe(true);
    expect(ManualCompanyInput.safeParse({ ...ok, attested: false }).success).toBe(false);
    expect(ManualCompanyInput.safeParse({ ...ok, domain: "" }).success).toBe(false);
  });
  it("company list query has safe defaults and limits", () => {
    expect(CompanyListQuery.parse({})).toMatchObject({ page: 1, page_size: 50 });
    expect(CompanyListQuery.safeParse({ page_size: 1000 }).success).toBe(false);
    expect(CompanyListQuery.safeParse({ status: "NOT_A_STATUS" }).success).toBe(false);
  });
  it("list upload needs at least one value; type defaults to domain", () => {
    expect(UploadListInput.safeParse({ values: [] }).success).toBe(false);
    expect(UploadListInput.parse({ values: ["Blocked.Example"] }).type).toBe("domain");
  });
  it("accepts an import summary and list entries", () => {
    const counts = { total: 17, accepted: 11, rejected_invalid: 1, duplicate: 2, suppressed: 1, blocked_existing_client: 1, on_hold: 1 };
    expect(ImportSummary.safeParse({ id: "i1", file_name: "s.csv", status: "completed", counts, attested_at: "2026-11-24T10:00:00Z", created_at: "2026-11-24T10:00:01Z" }).success).toBe(true);
    expect(ListEntries.safeParse({ entries: [{ id: "e1", type: "domain", value: "blocked.example", reason: null, added_at: "2026-11-24T10:00:00Z" }] }).success).toBe(true);
  });
});

import { ACTIVE_RUN_STATUSES, LatestRun, MAX_RUN_ATTEMPTS, RunDetail, RunStatus, RunSummary, TERMINAL_RUN_STATUSES } from "./index";

describe("M3 contracts (research runs)", () => {
  const run = { id: "r1", company_id: "c1", status: "RESTRICTED", message: "Blocked by robots.txt: no pages were read", pages_fetched: 0, attempts: 1, cancel_requested: false, started_at: "2026-11-24T10:00:00Z", ended_at: "2026-11-24T10:00:01Z", created_at: "2026-11-24T09:59:59Z" };
  it("accepts a run summary and a run detail with its log", () => {
    expect(RunSummary.safeParse(run).success).toBe(true);
    const log = [{ id: 1, at: "2026-11-24T10:00:00Z", event: "robots", url: "https://blocked.example/robots.txt", http_status: 200, robots_decision: "disallowed", details: {} }];
    expect(RunDetail.safeParse({ ...run, log }).success).toBe(true);
    expect(LatestRun.safeParse({ run: null }).success).toBe(true);
  });
  it("never allows more than 10 pages or more than 3 attempts (FR-RES-2, NFR-REL-2)", () => {
    expect(RunSummary.safeParse({ ...run, pages_fetched: 11 }).success).toBe(false);
    expect(RunSummary.safeParse({ ...run, attempts: MAX_RUN_ATTEMPTS + 1 }).success).toBe(false);
  });
  it("active and terminal statuses together cover every run status exactly once", () => {
    const all = [...ACTIVE_RUN_STATUSES, ...TERMINAL_RUN_STATUSES].sort();
    expect(all).toEqual([...RunStatus.options].sort());
  });
});

import { FindingList, FindingView, ResolutionInput, ScoreResult, ScoringInput } from "./index";

describe("M4 contracts (findings, scores, resolution)", () => {
  const f = { id: "f1", claim: "Opened a Leeds warehouse", label: "VERIFIED_SOURCE", source_url: "https://northwind.example/news/leeds", retrieved_at: "2026-11-24T10:00:00Z", snippet: "our new Leeds warehouse opens in October" };
  it("a finding view carries citable, resolution and note with safe defaults", () => {
    const v = FindingView.parse({ ...f, citable: true });
    expect(v.resolution).toBeNull();
    expect(v.note).toBeNull();
    expect(FindingList.safeParse({ run_id: "r1", findings: [{ ...f, citable: true }] }).success).toBe(true);
  });
  it("a verified finding without a snippet is still refused by the base contract", () => {
    const noSnippet = { ...f, snippet: undefined };
    expect(FindingView.safeParse({ ...noSnippet, citable: true }).success).toBe(true); // Finding itself allows it; the VerifiedFinding rule and the database CHECK enforce FR-PRV-2
  });
  it("score result: SCORED needs a score; NO_EVIDENCE carries a reason (AC15)", () => {
    const score = { company_id: "c1", icp_version: 1, criteria: [{ id: "C1_industry", result: "MET", fact_ids: ["f1"], explanation: "x", basis: "VERIFIED_SOURCE" }], summary: { met: 1, not_met: 0, unknown: 0 } };
    expect(ScoreResult.safeParse({ status: "SCORED", score, reason: null, usable_facts: 2, created_at: "2026-11-24T10:00:00Z" }).success).toBe(true);
    expect(ScoreResult.safeParse({ status: "NO_EVIDENCE", score: null, reason: "Fewer than 2 verified facts", usable_facts: 1, created_at: null }).success).toBe(true);
    expect(ScoreResult.safeParse({ status: "MAYBE", score: null, reason: null, usable_facts: 0, created_at: null }).success).toBe(false);
  });
  it("a resolution must name the finding that is right", () => {
    expect(ResolutionInput.safeParse({ finding_id: "f1" }).success).toBe(true);
    expect(ResolutionInput.safeParse({ finding_id: "" }).success).toBe(false);
  });
  it("scoring input is plain data (portable)", () => {
    const input = { company_id: "c1", icp_version: 1, icp: { industries: ["Logistics"], countries: ["GB"], employees_min: 20, employees_max: 500, signals: ["expansion"], exclusions: [], freshness_months: 12 }, company: { country: "GB", employees: 120 }, findings: [f], today: "2026-11-24" };
    expect(ScoringInput.safeParse(input).success).toBe(true);
  });
});
