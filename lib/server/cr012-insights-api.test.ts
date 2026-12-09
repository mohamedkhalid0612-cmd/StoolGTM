/**
 * CR-012 AI box API half (kickoff decisions 8 and 9, AC69). Offline: fake store and a local stand-in for the AI half (setInsightsAi).
 * Only the 503 test resolves a provider; the joined AI half (mock, development queue, rules answer) is tested in
 * cr012-insights-join.test.ts. No queue, no network, no real AI.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AskInsightPending,
  FACT_IDS,
  FactSheet,
  GenerateOffersResponse,
  INSIGHT_ASKS_PER_DAY,
  INSIGHTS_PROMPT_VERSION,
  InsightAnswer,
  InsightUsage,
  type CompanyStatus,
  type FactId,
  type InsightAction,
  type RunStatus,
} from "@/lib/contracts";
import { GET as getAsk, POST as postAsk } from "@/app/api/insights/ask/route";
import { GET as getTask } from "@/app/api/insights/ask/[taskId]/route";
import { POST as postGenerate } from "@/app/api/offers/generate/route";
import { POST as postSelect } from "@/app/api/offers/select/route";
import { AiTaskPending } from "@/lib/ai/icp";
import { analyze, bodyOf } from "@/lib/domain/icp-analysis";
import { usagePeriod } from "@/lib/domain/run";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";
import { setInsightsAi, type InsightsAi, type InsightsAiInput, type InsightsAiResult } from "./insights-ai";
import { setOffersAi, type OffersAi } from "./offers-ai";
import { standInCheckOffer, standInMockGenerate, standInVerify } from "./offers-testkit";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const REVIEWER = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const STRANGER = "33333333-0000-4000-8000-000000000001";
const TASK_ID = "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const STARTED = "INSIGHTS_ASK_STARTED";
const DAY = 24 * 60 * 60 * 1000;

let store: FakeStore;
let calls: { input: InsightsAiInput; counted: number }[] = [];
let respond: (input: InsightsAiInput) => InsightsAiResult | Promise<InsightsAiResult>;

const reply = (fact_ids: FactId[] = ["companies_total"], next_steps: InsightAction[] = [], over: Partial<InsightsAiResult> = {}): InsightsAiResult => ({
  reply: { answer: "Here is what your numbers show.", fact_ids, next_steps },
  source: "ai",
  rejections: [],
  prompt_version: INSIGHTS_PROMPT_VERSION,
  ...over,
});
/** The stand-in AI half records the sheet it was given and how many questions were already counted when it was asked. */
const ai: InsightsAi = {
  provider: "mock",
  async answer(input) {
    calls.push({ input, counted: store.audits.filter((a) => a.orgId === currentOrg && a.action === STARTED).length });
    return respond(input);
  },
};
let currentOrg = ORG;
const offersAi: OffersAi = { async generate(input) { return { offers: standInMockGenerate(input).offers, warnings: [] }; }, verify: standInVerify, check: (offer, icp) => standInCheckOffer(offer, icp) };

const as = (id: string | null, org = ORG) => {
  currentOrg = org;
  setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
};
const post = (body: unknown) => new Request("http://x/api/insights/ask", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const ask = (body: unknown = { preset: "WHAT_NEXT" }) => postAsk(post(body));
const askOk = async (body?: unknown) => {
  const res = await ask(body);
  expect(res.status).toBe(200);
  return InsightAnswer.parse(await res.json());
};
const usage = async () => {
  const res = await getAsk();
  expect(res.status).toBe(200);
  return InsightUsage.parse(await res.json());
};
const task = (taskId: string) => getTask(new Request("http://x"), { params: Promise.resolve({ taskId }) });
const audits = (action: string, orgId = ORG) => store.audits.filter((a) => a.action === action && a.orgId === orgId);
const sheetOf = (i = 0): FactSheet => FactSheet.parse(calls[i]!.input.sheet);
const valueOf = (sheet: FactSheet, id: FactId) => sheet.facts.find((f) => f.id === id)?.value;

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.addMember(ORG, REVIEWER, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  calls = [];
  respond = () => reply();
  setInsightsAi(ai);
  as(ADMIN);
});
afterEach(() => {
  setDeps(null);
  setInsightsAi(null);
  setOffersAi(null);
  delete process.env.AI_PROVIDER;
  delete process.env.ANTHROPIC_API_KEY;
});

describe("AC69: no provider → 503", () => {
  it("answers 503 AI_NOT_CONFIGURED before anything is counted or written, whatever AI_PROVIDER says (anthropic stays off, P-23)", async () => {
    setInsightsAi(null);
    for (const provider of [undefined, "anthropic", "something-else"]) {
      if (provider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = provider;
      process.env.ANTHROPIC_API_KEY = "not-a-real-key";
      const res = await ask();
      expect(res.status).toBe(503);
      expect((await res.json()).error.code).toBe("AI_NOT_CONFIGURED");
    }
    expect(store.audits).toHaveLength(0);
    expect((await usage()).asks_used).toBe(0);
  });
});

describe("AC69: 20 questions per organisation per 24 hours, counted before the AI is asked", () => {
  it("the 21st question is refused with 429; the AI is not asked and the refused question writes nothing", async () => {
    for (let i = 0; i < INSIGHT_ASKS_PER_DAY; i++) {
      const out = await askOk(i % 2 === 0 ? { preset: "WHERE_STUCK" } : { question: `Question number ${i}?` });
      expect(out.asks_used).toBe(i + 1);
      expect(out.asks_limit).toBe(INSIGHT_ASKS_PER_DAY);
      expect(calls[i]!.counted).toBe(i + 1); // the question was counted BEFORE the AI was asked
    }
    const before = JSON.stringify(store);
    const res = await ask({ preset: "WHAT_NEXT" });
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.error.code).toBe("RATE_LIMITED");
    expect(body.error.message).toMatch(/asked 20 questions in the last 24 hours/);
    expect(calls).toHaveLength(INSIGHT_ASKS_PER_DAY);
    expect(JSON.stringify(store)).toBe(before); // nothing written
    expect(audits(STARTED)).toHaveLength(INSIGHT_ASKS_PER_DAY);
    expect(await usage()).toEqual({ asks_used: INSIGHT_ASKS_PER_DAY, asks_limit: INSIGHT_ASKS_PER_DAY });
  });

  it("a question whose AI step fails still counts, and the failure is audited", async () => {
    respond = () => {
      throw new Error("provider down");
    };
    const res = await ask();
    expect(res.status).toBe(500);
    expect((await res.json()).error.message).toBe("We could not get an answer. Please try again.");
    expect(audits(STARTED)).toHaveLength(1);
    expect(audits("INSIGHTS_ASK_FAILED")).toHaveLength(1);
    expect(audits("INSIGHTS_ASK_ANSWERED")).toHaveLength(0);
    expect((await usage()).asks_used).toBe(1);
  });

  it("questions sent at the same time never get past the limit: the count after the audit refuses them", async () => {
    for (let i = 0; i < INSIGHT_ASKS_PER_DAY - 1; i++) await store.audit({ orgId: ORG, actor: ADMIN, action: STARTED, details: { preset: "WHAT_NEXT", own_question: false } });
    const results = await Promise.all([ask(), ask({ preset: "WHAT_CHANGED" }), ask({ question: "Where are we stuck?" })]);
    const passed = results.filter((r) => r.status === 200).length;
    for (const r of results) expect([200, 429]).toContain(r.status);
    expect(passed).toBeLessThanOrEqual(1);
    expect(calls).toHaveLength(passed);
  });

  it("another organisation's questions are not counted, and its usage is its own", async () => {
    as(ADMIN_B, ORG_B);
    for (let i = 0; i < INSIGHT_ASKS_PER_DAY; i++) await askOk();
    expect((await ask()).status).toBe(429);
    as(ADMIN);
    expect((await usage()).asks_used).toBe(0);
    expect((await askOk()).asks_used).toBe(1);
  });
});

describe("AC69: the question text is in no table and no audit row", () => {
  const MARKER = "Which zebra-marker-7781 companies should we call first?";

  it("the question reaches the AI half only; the audit rows say only which kind of question it was", async () => {
    const out = await askOk({ question: MARKER });
    expect(calls[0]!.input.question).toBe(MARKER);
    expect(calls[0]!.input.preset).toBeNull();
    expect(JSON.stringify(store)).not.toContain("zebra-marker-7781");
    expect(JSON.stringify(out)).not.toContain("zebra-marker-7781");
    expect(audits(STARTED)[0]!.details).toEqual({ preset: null, own_question: true });
    expect(audits("INSIGHTS_ASK_ANSWERED")[0]!.details).toEqual({ preset: null, own_question: true, provider: "mock", source: "ai" });
  });

  it("nor when the AI step fails or waits in the development queue", async () => {
    respond = () => {
      throw new Error(`failed on ${MARKER}`);
    };
    expect((await ask({ question: MARKER })).status).toBe(500);
    respond = () => {
      throw new AiTaskPending(TASK_ID);
    };
    expect((await ask({ question: MARKER })).status).toBe(202);
    expect(JSON.stringify(store)).not.toContain("zebra-marker-7781");
    expect(audits("INSIGHTS_ASK_FAILED")[0]!.details).toEqual({ preset: null, own_question: true, provider: "mock" });
  });

  it("a preset is recorded by name", async () => {
    await askOk({ preset: "WHAT_CHANGED" });
    expect(calls[0]!.input.question).toBeNull();
    expect(calls[0]!.input.preset).toBe("WHAT_CHANGED");
    expect(audits(STARTED)[0]!.details).toEqual({ preset: "WHAT_CHANGED", own_question: false });
  });
});

describe("AC69: every number shown comes from the fact sheet", () => {
  it("numbers_used is filled in by the server from the cited fact ids (in order, once each), with code-written labels and links", async () => {
    store.holds.push({ id: "h1", org_id: ORG, company_id: "c1", reason: "MANUAL", note: "private note", placed_by: ADMIN, placed_at: "2026-11-01T00:00:00.000Z", prior_status: "IMPORTED", released_at: null, released_by: null });
    respond = () => reply(["holds_open", "companies_total", "holds_open"], ["IMPORT_COMPANIES"]);
    const out = await askOk();
    const sheet = sheetOf();
    expect(out.numbers_used.map((f) => f.id)).toEqual(["holds_open", "companies_total"]);
    for (const f of out.numbers_used) expect(f).toEqual(sheet.facts.find((x) => x.id === f.id));
    expect(out.numbers_used[0]).toMatchObject({ label: "Open holds", value: 1, unit: "holds", href: "/holds" });
    expect(out).toMatchObject({ next_steps: ["IMPORT_COMPANIES"], source: "ai", provider: "mock", prompt_version: INSIGHTS_PROMPT_VERSION, as_of: sheet.as_of });
  });

  it("a reply citing a fact that is not on the sheet is never shown (500, failure audited)", async () => {
    respond = () => reply(["company_names" as FactId]);
    expect((await ask()).status).toBe(500);
    expect(audits("INSIGHTS_ASK_FAILED")).toHaveLength(1);
    expect(audits("INSIGHTS_ASK_ANSWERED")).toHaveLength(0);
  });

  it("a next step the person cannot take, or whose precondition fails, is never shown", async () => {
    as(REVIEWER);
    respond = () => reply(["companies_total"], ["IMPORT_COMPANIES"]); // reviewers do not import
    expect((await ask()).status).toBe(500);
    as(ADMIN);
    respond = () => reply(["shortlist_waiting"], ["CONFIRM_SHORTLIST"]); // no shortlist is waiting
    expect((await ask()).status).toBe(500);
    expect(audits("INSIGHTS_ASK_FAILED")).toHaveLength(2);
  });

  it("the rules answer after a second guard rejection is passed on labelled as such, and the reasons are audited (codes only)", async () => {
    respond = () => reply(["companies_total"], [], { source: "rules", rejections: ["UNCITED_NUMBER", "CAPABILITY_CLAIM"] });
    const out = await askOk();
    expect(out.source).toBe("rules");
    expect(audits("INSIGHTS_ASK_ANSWERED")[0]!.details).toEqual({ preset: "WHAT_NEXT", own_question: false, provider: "mock", source: "rules", rejections: ["UNCITED_NUMBER", "CAPABILITY_CLAIM"] });
  });
});

describe("fact sheet: the organisation's own numbers, never names, notes, emails or page text", () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  let seq = 0;
  const company = (orgId: string, status: CompanyStatus, createdAt = ago(DAY)) => {
    const id = `c${(++seq).toString().padStart(7, "0")}-0000-4000-8000-000000000000`;
    store.companies.push({ org_id: orgId, id, name: `Secret Clinic ${seq} Ltd`, domain: `secret-clinic-${seq}.example`, company_number: null, country: "GB", employees: 12, status, hold_reason: null, possible_duplicate_of: null, created_at: createdAt, source_of_record: "test", collected_on: "2026-11-01", notes: "private note about the owner" });
    return id;
  };
  const run = (orgId: string, status: RunStatus, attempts: number, endedAt: string | null) =>
    store.runs.push({ org_id: orgId, id: `r${++seq}`, company_id: "c", status, message: "page text should never appear", pages_fetched: 0, attempts, cancel_requested: false, partial: false, started_at: null, ended_at: endedAt, created_at: ago(40 * DAY) });
  const importJob = (orgId: string, status: "completed" | "failed" | "processing", createdAt: string) =>
    store.importJobs.push({ org_id: orgId, id: `i${++seq}`, file_name: "crm-export-secret.csv", status, counts: { total: 1, accepted: 1, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 }, attested_at: createdAt, created_at: createdAt });
  const hold = (orgId: string, released: boolean) =>
    store.holds.push({ id: `h${++seq}`, org_id: orgId, company_id: "c", reason: "MANUAL", note: "private hold note", placed_by: ADMIN, placed_at: "2026-11-01T00:00:00.000Z", prior_status: "IMPORTED", released_at: released ? ago(DAY) : null, released_by: released ? ADMIN : null });

  const criteria = { industries: ["Dental clinics"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12, niche: "Dental clinics", employees_min: 10, employees_max: 200 };
  const profile = {
    offering: [{ text: "Bookkeeping for small clinics", label: "FROM_YOU" as const }],
    customer_type: { value: "B2B" as const, label: "FROM_YOU" as const },
    pain_points: [{ text: "Late month-end accounts", label: "FROM_YOU" as const }],
    desired_outcomes: [{ text: "Accounts ready by the 5th", label: "FROM_YOU" as const }],
    buying_triggers: [],
    decision_roles: [],
    objections: [],
    purchasing: [{ text: "From 300 per month", label: "FROM_YOU" as const }],
  };

  async function seedOrgA() {
    company(ORG, "IMPORTED", ago(3 * DAY));
    company(ORG, "IMPORTED", ago(10 * DAY));
    company(ORG, "RESEARCHED", ago(40 * DAY));
    company(ORG, "FAILED", ago(2 * DAY));
    company(ORG, "NEEDS_RESOLUTION", ago(50 * DAY));
    company(ORG, "ON_HOLD", ago(1 * DAY));
    run(ORG, "QUEUED", 0, null);
    run(ORG, "RESEARCHING", 1, null);
    run(ORG, "RESEARCHED", 1, ago(2 * DAY));
    run(ORG, "NEEDS_RESOLUTION", 1, ago(3 * DAY));
    run(ORG, "CANCELLED", 1, ago(1 * DAY)); // not a result
    run(ORG, "FAILED", 1, ago(5 * DAY)); // can be tried again
    run(ORG, "FAILED", 3, ago(6 * DAY)); // attempts used up
    run(ORG, "FAILED", 1, ago(40 * DAY)); // outside 30 days, still retryable
    run(ORG, "RESEARCHED", 1, ago(45 * DAY)); // outside 30 days
    hold(ORG, false);
    hold(ORG, false);
    hold(ORG, true);
    importJob(ORG, "completed", ago(5 * DAY));
    importJob(ORG, "completed", ago(40 * DAY));
    importJob(ORG, "failed", ago(1 * DAY));
    store.usage.set(`${ORG}|${usagePeriod(new Date())}|research_runs`, 7);
    store.caps.set(ORG, { research_runs_per_month: 50 });
    const analysis = analyze(bodyOf({ criteria, profile, evidence: [] }));
    const r = await store.insertIcpVersion(ORG, 1, criteria, ADMIN, { source: "manual", evidence: [], profile, analysis, complete: true });
    if (!r.ok) throw new Error("seed failed");
    // a selected offer, through the real offers routes (stand-in AI half)
    setOffersAi(offersAi);
    const gen = GenerateOffersResponse.parse(await (await postGenerate(new Request("http://x", { method: "POST", body: "{}" }))).json());
    const picked = gen.offers[0]!;
    expect((await postSelect(new Request("http://x", { method: "POST", body: JSON.stringify({ offer_id: picked.id, confirm: true }) }))).status).toBe(200);
    // two company searches today and a shortlist of three, one removed
    for (let i = 0; i < 2; i++) await store.audit({ orgId: ORG, actor: ADMIN, action: "DISCOVERY_RUN_STARTED" });
    const dr = await store.insertDiscoveryRun(ORG, { icpVersion: 1, offerId: picked.id, createdBy: ADMIN, signals: [] });
    const fit = [{ criterion: "industry" as const, value: "dental", matched: true, via: "snippet" as const }];
    const cand = (rank: number) => ({ rank, name: `Shortlisted Secret ${rank}`, domain: `shortlist-secret-${rank}.example`, country: "GB", source_url: `https://shortlist-secret-${rank}.example/`, quote: "A quote copied from a search result page", fit, fit_score: 1, matched_count: 1, checked_count: 1 });
    await store.finishDiscoveryRun(ORG, dr.id, { status: "SHORTLISTED", queries: [], counts: { raw: 3, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: 3 }, message: null, candidates: [cand(1), cand(2), cand(3)] });
    const [first] = await store.listCandidates(ORG, dr.id);
    await store.setCandidateRemoved(ORG, dr.id, first!.id, true);
    return { analysis };
  }

  function seedOrgB() {
    for (let i = 0; i < 9; i++) company(ORG_B, "FAILED", ago(DAY));
    run(ORG_B, "FAILED", 1, ago(DAY));
    run(ORG_B, "QUEUED", 0, null);
    hold(ORG_B, false);
    importJob(ORG_B, "completed", ago(DAY));
    store.usage.set(`${ORG_B}|${usagePeriod(new Date())}|research_runs`, 300);
  }

  it("counts only the asking organisation's rows, with the windows and rules of each fact", async () => {
    const { analysis } = await seedOrgA();
    seedOrgB();
    as(ADMIN);
    await askOk();
    const sheet = sheetOf();
    const expected: Partial<Record<FactId, number | boolean | null>> = {
      companies_total: 6,
      companies_imported: 2,
      companies_researched: 1,
      companies_failed: 1,
      companies_needs_resolution: 1,
      companies_on_hold: 1,
      companies_queued: 0,
      companies_added_7d: 3,
      companies_added_30d: 4,
      research_running: 2,
      research_finished_30d: 2,
      research_failed_30d: 2,
      research_retryable: 2,
      research_used_this_month: 7,
      research_limit_per_month: 50,
      holds_open: 2,
      imports_completed_30d: 1,
      icp_complete: true,
      icp_confidence: analysis.confidence.score,
      offers_selected: 1,
      searches_used_24h: 2,
      searches_limit_24h: 25,
      shortlist_size_latest: 2,
      shortlist_waiting: true,
    };
    for (const [id, v] of Object.entries(expected)) expect([id, valueOf(sheet, id as FactId)]).toEqual([id, v]);
    expect(sheet.facts.map((f) => f.id)).toEqual([...FACT_IDS]);
    const text = JSON.stringify(sheet);
    for (const secret of ["Secret", "secret-clinic", "private", "page text", "crm-export", "Dental", "Bookkeeping", "quote"]) expect(text).not.toContain(secret);
  });

  it("the shortlist is no longer waiting once it is out of date (the ICP changed)", async () => {
    await seedOrgA();
    const r = await store.insertIcpVersion(ORG, 2, { ...criteria, industries: ["Vets"] }, ADMIN, { source: "manual", evidence: [], profile, complete: true });
    if (!r.ok) throw new Error("seed failed");
    as(ADMIN);
    await askOk();
    expect(valueOf(sheetOf(), "shortlist_waiting")).toBe(false);
    expect(valueOf(sheetOf(), "offers_selected")).toBe(0); // the selection belongs to version 1
  });

  it("a new organisation: zeros, no ICP, no search yet", async () => {
    await askOk();
    const sheet = sheetOf();
    expect(valueOf(sheet, "companies_total")).toBe(0);
    expect(valueOf(sheet, "icp_complete")).toBe(false);
    expect(valueOf(sheet, "icp_confidence")).toBeNull();
    expect(valueOf(sheet, "shortlist_size_latest")).toBeNull();
    expect(valueOf(sheet, "research_limit_per_month")).toBe(500);
  });
});

describe("roles and access", () => {
  it("every role can ask and read the count; the AI half gets the asker's roles", async () => {
    for (const [user, roles] of [[ADMIN, ["admin"]], [RESEARCHER, ["researcher"]], [REVIEWER, ["reviewer"]]] as const) {
      as(user);
      await askOk();
      expect(calls.at(-1)!.input.roles).toEqual(roles);
      expect((await usage()).asks_limit).toBe(INSIGHT_ASKS_PER_DAY);
    }
    expect(audits("ROLE_DENIED")).toHaveLength(0);
    expect((await usage()).asks_used).toBe(3); // one organisation, one count
  });

  it("401 when signed out, 404 ORG_NOT_FOUND without an organisation; nothing is counted", async () => {
    as(null);
    expect((await ask()).status).toBe(401);
    expect((await getAsk()).status).toBe(401);
    expect((await task(TASK_ID)).status).toBe(401);
    as(STRANGER);
    const res = await ask();
    expect(res.status).toBe(404);
    expect((await res.json()).error.code).toBe("ORG_NOT_FOUND");
    expect((await getAsk()).status).toBe(404);
    expect(calls).toHaveLength(0);
    expect(store.audits.filter((a) => a.action.startsWith("INSIGHTS_"))).toHaveLength(0);
  });

  it("validation: one preset or one question of up to 300 characters; a refused body counts nothing", async () => {
    for (const body of [{}, { preset: "WHAT_NEXT", question: "and this?" }, { question: "x".repeat(301) }, { question: "   " }, { preset: "SEND_EMAILS" }, { preset: "WHAT_NEXT", org_id: ORG_B }, "{not json"]) {
      const res = await ask(body);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe("VALIDATION_FAILED");
    }
    expect((await ask({ question: "x".repeat(300) })).status).toBe(200);
    expect(audits(STARTED)).toHaveLength(1);
  });
});

describe("development queue", () => {
  it("202 waiting_for_ai with the task id; the question is counted and nothing else is audited yet", async () => {
    respond = () => {
      throw new AiTaskPending(TASK_ID);
    };
    const res = await ask();
    expect(res.status).toBe(202);
    const pending = AskInsightPending.parse(await res.json());
    expect(pending).toMatchObject({ status: "waiting_for_ai", task_id: TASK_ID, asks_used: 1, asks_limit: INSIGHT_ASKS_PER_DAY });
    expect(audits(STARTED)).toHaveLength(1);
    expect(audits("INSIGHTS_ASK_ANSWERED")).toHaveLength(0);
    expect(audits("INSIGHTS_ASK_FAILED")).toHaveLength(0);
  });

  it("GET /api/insights/ask/[taskId] is 404 for an unknown or malformed id", async () => {
    for (const id of [TASK_ID, "not-a-uuid"]) {
      const res = await task(id);
      expect(res.status).toBe(404);
      expect((await res.json()).error.code).toBe("NOT_FOUND");
    }
  });
});
