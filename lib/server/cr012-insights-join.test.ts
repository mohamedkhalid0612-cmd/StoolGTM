/**
 * CR-012 AI box: the join of the API half and the AI half (kickoff decisions 8 and 9, AC69). Offline: fake store, the mock generator and
 * the file-based development queue in a temporary folder. No network, no paid API, no real AI.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AskInsightPending, CompanyStatus, FACT_IDS, FactSheet, INSIGHTS_PROMPT_VERSION, InsightAnswer, InsightTaskStatus, type FactId, type InsightPreset, type Role } from "@/lib/contracts";
import { GET as getTaskRoute } from "@/app/api/insights/ask/[taskId]/route";
import { POST as postAsk } from "@/app/api/insights/ask/route";
import { type InsightsGenerator, type InsightsPromptInput } from "@/lib/ai/insights";
import { INSIGHT_REJECTION_MESSAGES, checkInsightReply, insightNumbersIn } from "@/lib/ai/insights-guard";
import { UNSAFE_INSIGHT_REPLY, createMockInsightsGenerator, rulesInsightReply } from "@/lib/ai/insights-mock";
import { ROLE_SETS, TEST_FACT_LABELS, seeded } from "@/lib/ai/insights-testkit";
import { FACT_DEFINITIONS, buildFactSheet } from "@/lib/domain/insights-facts";
import { setDeps } from "./deps";
import { createTask, readTask, resultFile } from "./dev-ai-queue";
import { ApiError } from "./errors";
import { fakeDeps, FakeStore } from "./fake-store";
import { insightsAiAround, resolveInsightsAi, setInsightsAi } from "./insights-ai";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const REVIEWER = "11111111-0000-4000-8000-000000000003";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const DAY = 24 * 60 * 60 * 1000;
const MARKER = "zebra-marker-5521";

let store: FakeStore;
let dir: string;
let seq = 0;

const as = (id: string) => setDeps(fakeDeps(store, { id, email: `${id}@example.test` }));
const ask = (body: unknown) => postAsk(new Request("http://x/api/insights/ask", { method: "POST", body: JSON.stringify(body) }));
const poll = async (taskId: string) => {
  const res = await getTaskRoute(new Request("http://x"), { params: Promise.resolve({ taskId }) });
  return { status: res.status, body: (await res.json()) as unknown };
};
const audits = (action: string, orgId = ORG) => store.audits.filter((a) => a.action === action && a.orgId === orgId);
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const company = (orgId: string, status: CompanyStatus) => {
  const id = `c${(++seq).toString().padStart(7, "0")}-0000-4000-8000-000000000000`;
  store.companies.push({ org_id: orgId, id, name: `Secret Clinic ${seq} Ltd`, domain: `secret-clinic-${seq}.example`, company_number: null, country: "GB", employees: 12, status, hold_reason: null, possible_duplicate_of: null, created_at: ago(DAY), source_of_record: "test", collected_on: "2026-11-01", notes: "private note" });
};
const hold = (orgId: string) => store.holds.push({ id: `h${++seq}`, org_id: orgId, company_id: "c", reason: "MANUAL", note: "private hold note", placed_by: ADMIN, placed_at: "2026-11-01T00:00:00.000Z", prior_status: "IMPORTED", released_at: null, released_by: null });

/** Every file under the queue folder, as text (to prove the question is not kept). */
const queueText = (): string =>
  (readdirSync(dir, { recursive: true }) as string[])
    .map((n) => path.join(dir, n))
    .filter((f) => statSync(f).isFile())
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");

/** Each number in an answer is the value of a fact it shows, or a number in that fact's label. */
function numbersComeFromFacts(a: InsightAnswer): void {
  const known = new Set<string>();
  for (const f of a.numbers_used) {
    if (typeof f.value === "number") known.add(String(f.value));
    for (const n of insightNumbersIn(f.label)) known.add(n);
  }
  for (const n of insightNumbersIn(a.answer)) expect(known.has(n), `${n} in "${a.answer}"`).toBe(true);
}

beforeEach(() => {
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, REVIEWER, ["reviewer"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
  dir = mkdtempSync(path.join(tmpdir(), "stool-insights-"));
  process.env.DEV_AI_DIR = dir;
  setInsightsAi(null);
  // Org A: 3 not researched yet, 1 needs resolution, 1 open hold, no ICP yet
  for (let i = 0; i < 3; i++) company(ORG, "IMPORTED");
  company(ORG, "NEEDS_RESOLUTION");
  hold(ORG);
  as(ADMIN);
});
afterEach(() => {
  setDeps(null);
  setInsightsAi(null);
  delete process.env.AI_PROVIDER;
  delete process.env.DEV_AI_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("provider choice (decision 9, P-23)", () => {
  const code = (fn: () => unknown): string | null => {
    try {
      fn();
      return null;
    } catch (e) {
      return e instanceof ApiError ? e.code : "OTHER";
    }
  };
  const ctx = { orgId: ORG, userId: ADMIN };

  it("mock and claude-code answer in development; anthropic and anything else are not set up (503)", () => {
    expect(resolveInsightsAi(ctx, { AI_PROVIDER: "mock", NODE_ENV: "development" }).provider).toBe("mock");
    expect(resolveInsightsAi(ctx, { AI_PROVIDER: " Claude-Code ", NODE_ENV: "development", DEV_AI_DIR: dir }).provider).toBe("claude-code");
    expect(code(() => resolveInsightsAi(ctx, { AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "not-a-real-key", NODE_ENV: "development" }))).toBe("AI_NOT_CONFIGURED");
    expect(code(() => resolveInsightsAi(ctx, { NODE_ENV: "development" }))).toBe("AI_NOT_CONFIGURED");
    expect(code(() => resolveInsightsAi(ctx, { AI_PROVIDER: "openai", NODE_ENV: "development" }))).toBe("AI_NOT_CONFIGURED");
  });

  it("a production build refuses mock and claude-code unless STOOL_ALLOW_DEV_PROVIDERS=1; anthropic stays off even then", () => {
    for (const p of ["mock", "claude-code"]) {
      expect(code(() => resolveInsightsAi(ctx, { AI_PROVIDER: p, NODE_ENV: "production", DEV_AI_DIR: dir }))).toBe("AI_NOT_CONFIGURED");
      expect(resolveInsightsAi(ctx, { AI_PROVIDER: p, NODE_ENV: "production", STOOL_ALLOW_DEV_PROVIDERS: "1", DEV_AI_DIR: dir }).provider).toBe(p);
    }
    expect(code(() => resolveInsightsAi(ctx, { AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "not-a-real-key", NODE_ENV: "production", STOOL_ALLOW_DEV_PROVIDERS: "1" }))).toBe("AI_NOT_CONFIGURED");
  });
});

describe("AI_PROVIDER=mock through the route", () => {
  beforeEach(() => {
    process.env.AI_PROVIDER = "mock";
  });

  it("answers from the organisation's numbers, only with steps the person may take, and audits provider and source", async () => {
    const res = await ask({ preset: "WHERE_STUCK" });
    expect(res.status).toBe(200);
    const out = InsightAnswer.parse(await res.json());
    expect(out).toMatchObject({ source: "ai", provider: "mock", prompt_version: INSIGHTS_PROMPT_VERSION, asks_used: 1 });
    expect(out.answer).toContain("1 company needs resolution");
    expect(out.answer).toContain("3 imported companies have not been researched yet.");
    expect(out.answer).toContain("Your ICP is not finished yet");
    expect(out.next_steps).toEqual(["REVIEW_CONFLICTS", "REVIEW_HOLDS", "COMPLETE_ICP"]);
    expect(out.numbers_used.find((f) => f.id === "companies_imported")).toMatchObject({ label: "Not researched yet", value: 3 });
    numbersComeFromFacts(out);
    expect(audits("INSIGHTS_ASK_ANSWERED")[0]!.details).toEqual({ preset: "WHERE_STUCK", own_question: false, provider: "mock", source: "ai" });
  });

  it("a reviewer's own question gets a reviewer's steps; the question is kept nowhere", async () => {
    as(REVIEWER);
    const res = await ask({ question: `What about ${MARKER}?` });
    expect(res.status).toBe(200);
    const out = InsightAnswer.parse(await res.json());
    expect(out.next_steps.every((s) => ["REVIEW_CONFLICTS", "REVIEW_HOLDS", "REVIEW_RESEARCHED"].includes(s))).toBe(true);
    expect(out.next_steps).toContain("REVIEW_CONFLICTS");
    numbersComeFromFacts(out);
    expect(JSON.stringify(store)).not.toContain(MARKER);
    expect(JSON.stringify(out)).not.toContain(MARKER);
    expect(queueText()).toBe(""); // the mock writes no queue files
  });
});

describe("guard rejections: ask again once, then the rules answer, labelled as such", () => {
  /** A generator that records what it was asked and answers from a script. */
  const scripted = (answers: ((i: InsightsPromptInput) => unknown)[]) => {
    const seen: InsightsPromptInput[] = [];
    const gen: InsightsGenerator = { propose: async (i) => answers[Math.min(seen.push(i), answers.length) - 1]!(i) };
    return { seen, gen };
  };

  it("two rejected replies: the rules answer is shown (source rules), the reasons are audited, the unsafe text is shown nowhere", async () => {
    const capability = () => ({ answer: "Reach out to them now.", fact_ids: [], next_steps: [] });
    const { seen, gen } = scripted([() => ({ ...UNSAFE_INSIGHT_REPLY }), capability]);
    setInsightsAi(insightsAiAround(gen, "mock"));
    const res = await ask({ preset: "WHAT_NEXT" });
    expect(res.status).toBe(200);
    const out = InsightAnswer.parse(await res.json());
    const expected = rulesInsightReply(seen[0]!.sheet, ["admin"], "WHAT_NEXT");
    expect(out.source).toBe("rules");
    expect(out.answer).toBe(expected.answer);
    expect(out.numbers_used.map((f) => f.id)).toEqual(expected.fact_ids);
    expect(out.next_steps).toEqual(expected.next_steps);
    numbersComeFromFacts(out);
    expect(seen).toHaveLength(2);
    expect(seen[1]!.feedback).toBe(INSIGHT_REJECTION_MESSAGES.UNKNOWN_ACTION);
    expect(audits("INSIGHTS_ASK_ANSWERED")[0]!.details).toEqual({ preset: "WHAT_NEXT", own_question: false, provider: "mock", source: "rules", rejections: ["UNKNOWN_ACTION", "CAPABILITY_CLAIM"] });
    for (const text of ["9999", "example.com", "Reach out"]) {
      expect(JSON.stringify(out)).not.toContain(text);
      expect(JSON.stringify(store.audits)).not.toContain(text);
    }
  });

  it("a reply that passes on the second ask is shown as the AI's answer, with the first reason audited", async () => {
    setInsightsAi(insightsAiAround(createMockInsightsGenerator("unsafe_then_safe"), "mock"));
    const out = InsightAnswer.parse(await (await ask({ preset: "WHAT_CHANGED" })).json());
    expect(out.source).toBe("ai");
    expect(audits("INSIGHTS_ASK_ANSWERED")[0]!.details).toEqual({ preset: "WHAT_CHANGED", own_question: false, provider: "mock", source: "ai", rejections: ["UNKNOWN_ACTION"] });
  });

  it("the rules answer passes the guard on sheets built by the real fact-sheet builder", () => {
    const rand = seeded(9);
    const n = (max: number) => Math.floor(rand() * max);
    for (let i = 0; i < 400; i++) {
      const sheet = buildFactSheet(
        {
          companiesByStatus: Object.fromEntries(CompanyStatus.options.map((s) => [s, rand() < 0.4 ? 0 : n(60)])) as Record<CompanyStatus, number>,
          companiesAdded7d: n(20),
          companiesAdded30d: n(80),
          researchRunning: n(5),
          researchFinished30d: n(50),
          researchFailed30d: n(10),
          researchRetryable: n(4),
          researchUsedThisMonth: n(60),
          researchLimitPerMonth: 50,
          holdsOpen: n(3),
          importsCompleted30d: n(4),
          icpComplete: rand() < 0.7,
          icpConfidence: rand() < 0.3 ? null : n(101),
          offersSelected: n(3),
          searchesUsed24h: n(7),
          searchesLimit24h: 5,
          shortlistSizeLatest: rand() < 0.4 ? null : n(25),
          shortlistWaiting: rand() < 0.3,
        },
        new Date().toISOString(),
      );
      for (const roles of ROLE_SETS) {
        for (const preset of [...(["WHAT_NEXT", "WHAT_CHANGED", "WHERE_STUCK"] as InsightPreset[]), null]) {
          const r = checkInsightReply(rulesInsightReply(sheet, roles, preset), { sheet, roles });
          expect(r.ok, `${i} ${roles.join("+")} ${preset}`).toBe(true);
        }
      }
    }
  });

  it("the AI half's test labels are the server's labels (so the guard sees the same label numbers)", () => {
    for (const id of FACT_IDS) expect(TEST_FACT_LABELS[id], id).toEqual({ label: FACT_DEFINITIONS[id].label, unit: FACT_DEFINITIONS[id].unit });
  });
});

describe("AI_PROVIDER=claude-code: the development queue (kind insights)", () => {
  beforeEach(() => {
    process.env.AI_PROVIDER = "claude-code";
  });

  const startTask = async (body: unknown = { question: `Which ${MARKER} companies matter?` }) => {
    const res = await ask(body);
    expect(res.status).toBe(202);
    const pending = AskInsightPending.parse(await res.json());
    const task = readTask(dir, pending.task_id)!;
    return { id: pending.task_id, task, sheet: FactSheet.parse(task.insights!.sheet), pending };
  };
  const answerFile = (id: string, content: unknown) => writeFileSync(resultFile(dir, id), typeof content === "string" ? content : JSON.stringify(content));
  const valueOf = (sheet: FactSheet, id: FactId) => sheet.facts.find((f) => f.id === id)!.value;

  it("stores the fact sheet and who asked in the task (never in a table), and the question only in the request text while it waits", async () => {
    const { id, task, sheet, pending } = await startTask();
    expect(pending).toMatchObject({ status: "waiting_for_ai", asks_used: 1 });
    expect(task).toMatchObject({ kind: "insights", status: "pending", org_id: ORG, user_id: ADMIN, prompt_version: INSIGHTS_PROMPT_VERSION });
    expect(task.insights).toMatchObject({ roles: ["admin"], preset: null, own_question: true, rejections: [] });
    expect(valueOf(sheet, "companies_imported")).toBe(3);
    expect(task.user_message).toContain(MARKER);
    expect(JSON.stringify(task.insights)).not.toContain(MARKER);
    expect(JSON.stringify(store)).not.toContain(MARKER);
    expect(audits("INSIGHTS_ASK_STARTED")).toHaveLength(1);
    expect(audits("INSIGHTS_ASK_ANSWERED")).toHaveLength(0);
    expect(await poll(id)).toMatchObject({ status: 200, body: { status: "waiting_for_ai", task_id: id } });
  });

  it("checks the answer against the STORED sheet, then removes the question from the queue and audits once", async () => {
    const { id, sheet } = await startTask();
    company(ORG, "IMPORTED"); // the numbers move on after the question was asked
    const total = valueOf(sheet, "companies_total");
    expect(total).toBe(4);
    answerFile(id, { answer: `You have ${total} companies.`, fact_ids: ["companies_total"], next_steps: ["IMPORT_COMPANIES"] });
    const done = await poll(id);
    expect(done.status).toBe(200);
    const out = InsightTaskStatus.parse(done.body);
    expect(out).toMatchObject({ status: "done", answer: "You have 4 companies.", source: "ai", provider: "claude-code", next_steps: ["IMPORT_COMPANIES"], as_of: sheet.as_of, asks_used: 1 });
    if (out.status === "done") expect(out.numbers_used).toEqual([sheet.facts.find((f) => f.id === "companies_total")]);

    const task = readTask(dir, id)!;
    expect(task.status).toBe("done");
    expect(task.user_message).not.toContain(MARKER);
    expect(existsSync(resultFile(dir, id))).toBe(false);
    expect(queueText()).not.toContain(MARKER);
    expect(JSON.stringify(store)).not.toContain(MARKER);
    expect(audits("INSIGHTS_ASK_ANSWERED")).toHaveLength(1);
    expect(audits("INSIGHTS_ASK_ANSWERED")[0]!.details).toEqual({ preset: null, own_question: true, provider: "claude-code", source: "ai" });

    // asking again for the same task gives the same answer and writes nothing more
    const again = await poll(id);
    expect(again.body).toEqual(done.body);
    expect(audits("INSIGHTS_ASK_ANSWERED")).toHaveLength(1);
  });

  it("a rejected answer goes back with the guard's reason; a second rejection shows the rules answer", async () => {
    const { id, sheet } = await startTask({ preset: "WHAT_NEXT" });
    answerFile(id, { answer: "You have 9999 companies.", fact_ids: ["companies_total"], next_steps: [] });
    const first = await poll(id);
    // the code-written reason only: nothing from the reply is written to the task or the log
    expect(first.body).toMatchObject({ status: "waiting_for_ai", last_error: INSIGHT_REJECTION_MESSAGES.UNCITED_NUMBER });
    expect(readTask(dir, id)!.insights!.rejections).toEqual(["UNCITED_NUMBER"]);
    expect(existsSync(resultFile(dir, id))).toBe(false); // moved aside for a rewrite

    answerFile(id, "this is not JSON");
    const second = InsightTaskStatus.parse((await poll(id)).body);
    const expected = rulesInsightReply(sheet, ["admin"], "WHAT_NEXT");
    expect(second).toMatchObject({ status: "done", source: "rules", provider: "claude-code", answer: expected.answer, next_steps: expected.next_steps });
    expect(audits("INSIGHTS_ASK_ANSWERED")[0]!.details).toEqual({ preset: "WHAT_NEXT", own_question: false, provider: "claude-code", source: "rules", rejections: ["UNCITED_NUMBER", "NOT_JSON"] });
    expect(readdirSync(path.join(dir, "results")).filter((n) => n.startsWith(id))).toEqual([]); // rejected answers removed too
    expect(queueText()).not.toContain("9999");
  });

  it("another organisation's task is 404 and the attempt is audited; the task is untouched", async () => {
    const { id } = await startTask();
    answerFile(id, { answer: "You have 4 companies.", fact_ids: ["companies_total"], next_steps: [] });
    as(ADMIN_B);
    const res = await poll(id);
    expect(res.status).toBe(404);
    expect(audits("CROSS_ORG_ACCESS_DENIED", ORG_B)).toHaveLength(1);
    expect(readTask(dir, id)!.status).toBe("pending");
    expect(existsSync(resultFile(dir, id))).toBe(true);
  });

  it("an id that is not an insights task is 404", async () => {
    const offersId = "7a1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
    createTask(dir, { id: offersId, kind: "offers", prompt_version: "offers-v1", org_id: ORG, user_id: ADMIN, website: "", domain: "", system: "s", user_message: "u", response_schema: {}, input: { siteDomain: "", pages: [], today: "2026-12-09" }, pages_read: 0, warnings: [] });
    for (const taskId of [offersId, "0b1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b", "not-a-uuid"]) expect((await poll(taskId)).status).toBe(404);
  });

  it("the CLI lists and shows the task without the question, and checks the answer shape", async () => {
    const { id } = await startTask();
    const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/ai-tasks.mjs", ...args], { encoding: "utf8", env: { ...process.env, DEV_AI_DIR: dir, NODE_ENV: "development" } });
    const listed = run("list").stdout;
    expect(listed).toContain(id);
    expect(listed).toContain("insights");
    expect(listed).toContain("own question");
    const shown = run("show", id).stdout;
    expect(shown).toContain("a question typed by a person");
    expect(shown).toContain(`${id}.prompt.md`);
    expect(`${listed}${shown}`).not.toContain(MARKER);

    const bad = path.join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ answer: "You have 4 companies.", fact_ids: ["companies_total"], next_steps: [], note: "extra" }));
    expect(run("submit", id, bad).status).toBe(1);
    const good = path.join(dir, "good.json");
    writeFileSync(good, JSON.stringify({ answer: "You have 4 companies.", fact_ids: ["companies_total"], next_steps: [] }));
    expect(run("submit", id, good).status).toBe(0);
    expect(InsightTaskStatus.parse((await poll(id)).body)).toMatchObject({ status: "done", answer: "You have 4 companies." });
  });

  it("roles are stored with the task: a reviewer's task never shows an admin step", async () => {
    as(REVIEWER);
    const { id, task } = await startTask({ preset: "WHAT_NEXT" });
    expect(task.insights!.roles).toEqual(["reviewer"] as Role[]);
    answerFile(id, { answer: "Import more companies.", fact_ids: [], next_steps: ["IMPORT_COMPANIES"] });
    expect((await poll(id)).body).toMatchObject({ status: "waiting_for_ai", last_error: INSIGHT_REJECTION_MESSAGES.ACTION_NOT_ALLOWED });
  });
});
