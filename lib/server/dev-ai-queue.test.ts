import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IcpTaskStatus } from "@/lib/contracts";
import { GET as getTask } from "@/app/api/icp/generate/[taskId]/route";
import { POST as postGenerate } from "@/app/api/icp/generate/route";
import { GET as getIcp } from "@/app/api/icp/route";
import { createMockIcpGenerator } from "@/lib/ai/icp-mock";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import { DevQueueDisabledError, isTaskId, listTasks, queueRoot, resultFile } from "./dev-ai-queue";
import { setDeps } from "./deps";
import { fakeDeps, FakeStore } from "./fake-store";
import { createQueueIcpGenerator, resolveIcpDeps, setIcpDeps } from "./icp-deps";

const ORG = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ADMIN = "11111111-0000-4000-8000-000000000001";
const RESEARCHER = "11111111-0000-4000-8000-000000000002";
const ADMIN_B = "22222222-0000-4000-8000-000000000001";
const instant = { now: () => Date.now(), sleep: async () => {} };

let store: FakeStore;
let dir: string;
const as = (id: string | null) => setDeps(fakeDeps(store, id ? { id, email: `${id}@example.test` } : null));
const post = (body?: unknown) => new Request("http://x/api/icp/generate", { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
const taskCtx = (taskId: string) => ({ params: Promise.resolve({ taskId }) });
const get = (id: string) => getTask(new Request("http://x"), taskCtx(id));

/** Queue mode wiring for tests: mock website reader, task queue instead of an AI answer. */
function wireQueue(who: { orgId: string; userId: string }) {
  setIcpDeps({
    fetch: createMockRobotsFetch(),
    fetchPage: createMockPageFetcher().fetchPage,
    generator: createQueueIcpGenerator({ ...who, website: "brightpath.example" }, dir),
    assertPublicHost: async () => {},
    clock: instant,
  });
}

async function startTask(): Promise<string> {
  as(ADMIN);
  wireQueue({ orgId: ORG, userId: ADMIN });
  const res = await postGenerate(post({ website_url: "brightpath.example" }));
  expect(res.status).toBe(202);
  return (await res.json()).task_id as string;
}

async function goodAnswer() {
  return createMockIcpGenerator().propose({ siteDomain: "brightpath.example", pages: [], today: "2026-11-24" });
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "dev-ai-"));
  process.env.DEV_AI_DIR = dir;
  store = new FakeStore();
  store.addOrg(ORG, "Org A");
  store.addOrg(ORG_B, "Org B");
  store.addMember(ORG, ADMIN, ["admin"]);
  store.addMember(ORG, RESEARCHER, ["researcher"]);
  store.addMember(ORG_B, ADMIN_B, ["admin"]);
});
afterEach(() => {
  setDeps(null);
  setIcpDeps(null);
  delete process.env.DEV_AI_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("development AI queue (CR-004): the full loop", () => {
  it("creates a pending task with a readable prompt file and saves nothing yet", async () => {
    const id = await startTask();
    expect(existsSync(path.join(dir, "tasks", `${id}.json`))).toBe(true);
    const prompt = readFileSync(path.join(dir, "tasks", `${id}.prompt.md`), "utf8");
    expect(prompt).toContain("untrusted website text");
    expect(prompt).toContain(resultFile(dir, id));
    expect(prompt).toContain("brightpath.example");
    expect(listTasks(dir)[0]).toMatchObject({ status: "pending", domain: "brightpath.example", prompt_version: "icp-v3" });
    expect((await (await getIcp()).json()).current).toBeNull();
    expect(store.audits.some((a) => a.action === "ICP_AUTO_GENERATED")).toBe(false);
  });

  it("reports waiting until Claude Code writes the answer", async () => {
    const id = await startTask();
    const s = IcpTaskStatus.parse(await (await get(id)).json());
    expect(s.status).toBe("waiting_for_ai");
  });

  it("verifies the answer with the production code, saves ICP v1 for the right organization, logs it, and is idempotent", async () => {
    const id = await startTask();
    writeFileSync(resultFile(dir, id), JSON.stringify(await goodAnswer()));
    const done = IcpTaskStatus.parse(await (await get(id)).json());
    expect(done.status).toBe("done");
    if (done.status !== "done") throw new Error("unreachable");
    expect(done.icp.version).toBe(1);
    expect(done.icp.source).toBe("website");
    expect(done.icp.evidence.filter((e) => e.basis === "stated")).toHaveLength(9);
    expect(done.icp.evidence.some((e) => e.basis === "inferred")).toBe(false);
    expect(done.pages_read).toBeGreaterThanOrEqual(3);

    const again = IcpTaskStatus.parse(await (await get(id)).json()); // polling again must not create version 2
    expect(again.status === "done" && again.icp.version).toBe(1);
    expect((await (await getIcp()).json()).versions).toHaveLength(1);
    expect(store.audits.filter((a) => a.action === "ICP_AUTO_GENERATED")).toHaveLength(1);

    const log = readFileSync(path.join(dir, "logs", "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(log.map((e) => e.event)).toEqual(["task_created", "task_finalized"]);
    expect(log[1]).toMatchObject({ stated: 9, inferred: 0, prompt_version: "icp-v3" });
  });

  it("a value whose quote is not on the page is dropped, never kept as a guess (the answer is untrusted)", async () => {
    const id = await startTask();
    const a = (await goodAnswer()) as { industries: { snippet: string }[] };
    a.industries[0].snippet = "A sentence Claude Code made up that the website never said.";
    writeFileSync(resultFile(dir, id), JSON.stringify(a));
    const done = IcpTaskStatus.parse(await (await get(id)).json());
    expect(done.status).toBe("done");
    if (done.status !== "done") throw new Error("unreachable");
    expect(done.icp.criteria.industries).not.toContain("Logistics");
    expect(done.icp.evidence.every((e) => e.basis === "stated")).toBe(true);
  });

  it("a broken or wrong-shaped answer is moved aside, reported as the last error, and can be rewritten", async () => {
    const id = await startTask();
    writeFileSync(resultFile(dir, id), "{ not json");
    let s = IcpTaskStatus.parse(await (await get(id)).json());
    expect(s.status === "waiting_for_ai" && s.last_error).toContain("not valid JSON");
    expect(readdirSync(path.join(dir, "results")).some((n) => n.includes("rejected-1"))).toBe(true);

    writeFileSync(resultFile(dir, id), JSON.stringify({ summary: "x" }));
    s = IcpTaskStatus.parse(await (await get(id)).json());
    expect(s.status).toBe("waiting_for_ai");

    writeFileSync(resultFile(dir, id), JSON.stringify(await goodAnswer()));
    expect((await (await get(id)).json()).status).toBe("done");
    expect(listTasks(dir)[0].attempts).toBe(2);
  });

  it("an answer that says the site does not tell who the customers are ends the task as failed and is audited", async () => {
    const id = await startTask();
    const a = (await goodAnswer()) as Record<string, unknown>;
    writeFileSync(resultFile(dir, id), JSON.stringify({ ...a, industries: [] }));
    const s = IcpTaskStatus.parse(await (await get(id)).json());
    expect(s.status === "failed" && s.error.code).toBe("ICP_NOT_ENOUGH_INFO");
    expect(store.audits.map((e) => e.action)).toContain("ICP_GENERATION_FAILED");
    expect((await (await getIcp()).json()).current).toBeNull();
  });
});

describe("development AI queue: safety", () => {
  it("another organization's task is 404 and audited; a researcher is 403; no session is 401", async () => {
    const id = await startTask();
    as(ADMIN_B);
    expect((await get(id)).status).toBe(404);
    expect(store.audits.some((a) => a.action === "CROSS_ORG_ACCESS_DENIED" && a.targetType === "ai_task")).toBe(true);
    as(RESEARCHER);
    expect((await get(id)).status).toBe(403);
    as(null);
    expect((await get(id)).status).toBe(401);
  });

  it("task ids that are not UUIDs (path traversal) are 404", async () => {
    as(ADMIN);
    for (const bad of ["../secrets", "..%2F..%2F.env", "not-a-uuid"]) expect((await get(bad)).status).toBe(404);
    expect(isTaskId("../x")).toBe(false);
  });

  it("the queue and the claude-code provider are refused in production", () => {
    expect(() => queueRoot({ NODE_ENV: "production" })).toThrowError(DevQueueDisabledError);
    const ctx = { orgId: ORG, userId: ADMIN, website: "brightpath.example" };
    expect(() => resolveIcpDeps(ctx, { NODE_ENV: "production", AI_PROVIDER: "claude-code", FIRECRAWL_API_KEY: "x" })).toThrowError(/not set up/);
  });

  it("claude-code needs the website reader key; unknown providers are not configured", () => {
    const ctx = { orgId: ORG, userId: ADMIN, website: "brightpath.example" };
    expect(() => resolveIcpDeps(ctx, { NODE_ENV: "development", AI_PROVIDER: "claude-code" })).toThrowError(/website reader/);
    expect(() => resolveIcpDeps(ctx, { NODE_ENV: "development" })).toThrowError(/not set up/);
    expect(() => resolveIcpDeps(ctx, { NODE_ENV: "development", AI_PROVIDER: "anthropic", FIRECRAWL_API_KEY: "x" })).toThrowError(/not set up/); // key missing
  });

  it("production mode (anthropic) answers in one call: no task is created", async () => {
    as(ADMIN);
    setIcpDeps({
      fetch: createMockRobotsFetch(),
      fetchPage: createMockPageFetcher().fetchPage,
      generator: createMockIcpGenerator(),
      assertPublicHost: async () => {},
      clock: instant,
    });
    const res = await postGenerate(post({ website_url: "brightpath.example" }));
    expect(res.status).toBe(201);
    expect(listTasks(dir)).toHaveLength(0);
  });
});

describe("CLI scripts/ai-tasks.mjs", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/ai-tasks.mjs", ...args], { encoding: "utf8", env: { ...process.env, DEV_AI_DIR: dir, NODE_ENV: "development" } });

  it("lists pending tasks, shows where to read and write, checks the answer shape, and summarizes results", async () => {
    const id = await startTask();
    expect(run("list").stdout).toContain(id);
    const shown = run("show", "latest").stdout;
    expect(shown).toContain(`${id}.prompt.md`);
    expect(shown).toContain(`${id}.json`);

    const bad = path.join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ summary: "x" }));
    expect(run("submit", id, bad).status).toBe(1);
    const good = path.join(dir, "good.json");
    writeFileSync(good, JSON.stringify(await goodAnswer()));
    expect(run("submit", id, good).status).toBe(0);
    expect(existsSync(resultFile(dir, id))).toBe(true);

    await get(id); // the app finalizes
    const ev = run("eval").stdout;
    expect(ev).toContain("prompt icp-v3: 1 tasks | done 1");
    expect(ev).toContain("avg verified values per ICP 9.0");
  });
});
