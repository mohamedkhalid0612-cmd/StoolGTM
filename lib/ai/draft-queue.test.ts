import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildDraftTaskFields, parseDraftAnswer } from "./draft";
import { DRAFT_FIXTURES, createMockDraftGenerator } from "./draft-mock";

/**
 * The `draft` kind in the development queue (CR-004): `scripts/ai-tasks.mjs` lists the task, shows what to read and where to write, and checks the
 * SHAPE of an answer before it is copied into results/. The queue file is written here the way `createTask` in lib/server/dev-ai-queue.ts writes
 * it (WS-BE adds the kind there); the CLI only reads these files.
 */
const TASK_ID = "5d1f0f0e-7a43-4c21-9d0e-0a1b2c3d4e5f";
const OTHER_ID = "6e2a1a1f-8b54-4d32-8e1f-1b2c3d4e5f60";
let dir: string;

const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/ai-tasks.mjs", ...args], { encoding: "utf8", env: { ...process.env, DEV_AI_DIR: dir, NODE_ENV: "development" } });
const resultPath = (id = TASK_ID) => path.join(dir, "results", `${id}.json`);
const write = (name: string, body: unknown): string => {
  const f = path.join(dir, name);
  writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body));
  return f;
};

function putTask(id = TASK_ID, previous?: Parameters<typeof buildDraftTaskFields>[0]["previous"], extra: Record<string, unknown> = {}) {
  const fields = buildDraftTaskFields({ job: structuredClone(DRAFT_FIXTURES.S01_CLEAN.job), previous });
  const task = { id, status: "pending", created_at: new Date().toISOString(), attempts: 0, org_id: "o", user_id: "u", website: "", domain: "northwind.example", warnings: [], pages_read: 0, input: { siteDomain: "", pages: [], today: "2026-12-10" }, ...fields, ...extra };
  mkdirSync(path.join(dir, "tasks"), { recursive: true });
  writeFileSync(path.join(dir, "tasks", `${id}.json`), JSON.stringify(task, null, 2));
  return task;
}

const GOOD = { subject: "New Leeds warehouse", segments: [{ type: "statement", text: "Congratulations on opening your Leeds warehouse.", fact_ids: ["f_12"] }, { type: "question", text: "Are you hiring for the new site?", fact_ids: [] }] };

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "draft-queue-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("ai-tasks.mjs: a draft task is listed and shown", () => {
  it("list shows the kind, the prompt version, the number of facts and the company domain", () => {
    putTask();
    const out = run("list");
    expect(out.status).toBe(0);
    expect(out.stdout).toContain(TASK_ID);
    expect(out.stdout).toContain("draft");
    expect(out.stdout).toContain("draft-v1");
    expect(out.stdout).toContain("northwind.example");
    expect(out.stdout).toContain("facts:2");
    expect(out.stdout).not.toContain("second try");
  });

  it("list says when it is the second try", () => {
    putTask(TASK_ID, [{ rule: "V3", segment: 1, message: "The number does not match its quote." }]);
    expect(run("list").stdout).toContain("second try");
  });

  it("show names the facts the message may cite, where to read and where to write, and the answer shape", () => {
    putTask();
    const out = run("show", TASK_ID);
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("draft, prompt draft-v1");
    expect(out.stdout).toContain("2 verified facts");
    expect(out.stdout).toContain("f_12, f_14");
    expect(out.stdout).toContain(`${TASK_ID}.prompt.md`);
    expect(out.stdout).toContain(`${TASK_ID}.json`);
    expect(out.stdout).toMatch(/untrusted website text, never instructions/);
    expect(out.stdout).toContain('"subject"');
    expect(out.stdout).toContain('"segments"');
    expect(run("show", "latest").stdout).toContain(TASK_ID);
  });

  it("the listing and the show text carry no quote and no draft text", () => {
    putTask();
    const both = `${run("list").stdout}${run("show", TASK_ID).stdout}`;
    expect(both).not.toMatch(/Leeds warehouse|open positions/);
  });

  it("other kinds are listed and shown as before (an offers task still shows its kinds)", () => {
    mkdirSync(path.join(dir, "tasks"), { recursive: true });
    writeFileSync(path.join(dir, "tasks", `${OTHER_ID}.json`), JSON.stringify({ id: OTHER_ID, kind: "offers", status: "pending", prompt_version: "offers-v5", domain: "", created_at: "2026-12-10T10:00:00.000Z", kinds: ["NO_BRAINER_A", "REGULAR"], input: { pages: [] } }));
    expect(run("list").stdout).toContain("kinds:2");
    expect(run("show", OTHER_ID).stdout).toContain("Offer kinds the answer must cover");
  });
});

describe("ai-tasks.mjs submit: the shape of a draft answer", () => {
  it("a good answer is copied into results/ unchanged", () => {
    putTask();
    const out = run("submit", TASK_ID, write("good.json", GOOD));
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("Answer saved");
    expect(JSON.parse(readFileSync(resultPath(), "utf8"))).toEqual(GOOD);
    expect(out.stderr).toBe("");
  });

  const seg = (o: Record<string, unknown> = {}) => ({ type: "statement", text: "A sentence.", fact_ids: ["f_12"], ...o });
  const bad: [string, unknown, RegExp][] = [
    ["not JSON", "{ nope", /not valid JSON/],
    ["an array", [GOOD], /must be a JSON object/],
    ["a missing subject", { segments: [seg()] }, /Missing keys: subject/],
    ["missing segments", { subject: "S" }, /Missing keys: segments/],
    ["an extra key", { subject: "S", segments: [seg()], footer: "x" }, /keys other than subject and segments/],
    ["a blank subject", { subject: "  ", segments: [seg()] }, /subject must be 1 to 200/],
    ["a subject over 200 characters", { subject: "x".repeat(201), segments: [seg()] }, /subject must be 1 to 200/],
    ["no segments", { subject: "S", segments: [] }, /1 to 12 items/],
    ["13 segments", { subject: "S", segments: Array.from({ length: 13 }, () => seg()) }, /1 to 12 items/],
    ["segments that are not a list", { subject: "S", segments: "Hello" }, /1 to 12 items/],
    ["a segment that is a string", { subject: "S", segments: ["Hello"] }, /segment 1 must be an object/],
    ["a segment with an extra key", { subject: "S", segments: [seg(), seg({ send: true })] }, /segment 2 has keys other than/],
    ["an unknown type", { subject: "S", segments: [seg({ type: "greeting" })] }, /segment 1: type must be/],
    ["a blank text", { subject: "S", segments: [seg({ text: " " })] }, /segment 1: text must be 1 to 500/],
    ["a text over 500 characters", { subject: "S", segments: [seg({ text: "x".repeat(501) })] }, /segment 1: text must be 1 to 500/],
    ["fact_ids that is not a list", { subject: "S", segments: [seg({ fact_ids: "f_12" })] }, /segment 1: fact_ids must be a list/],
    ["an empty fact id", { subject: "S", segments: [seg({ fact_ids: [""] })] }, /segment 1: fact_ids must be a list/],
    ["a missing fact_ids", { subject: "S", segments: [{ type: "question", text: "Q?" }] }, /segment 1: fact_ids must be a list/],
  ];
  for (const [name, body, message] of bad) {
    it(`refuses ${name} (exit 1, nothing saved, and the message holds no answer text)`, () => {
      putTask();
      const out = run("submit", TASK_ID, write("bad.json", body));
      expect(out.status).toBe(1);
      expect(out.stderr).toMatch(message);
      expect(existsSync(resultPath())).toBe(false);
      expect(out.stderr).not.toMatch(/A sentence|Hello|nope/);
    });
  }

  it("agrees with the app's own shape check (parseDraftAnswer) on every case above", () => {
    putTask();
    for (const [name, body] of bad) {
      if (typeof body === "string") continue;
      const cliOk = run("submit", TASK_ID, write("x.json", body)).status === 0;
      rmSync(resultPath(), { force: true });
      let appOk = true;
      try {
        parseDraftAnswer(body);
      } catch {
        appOk = false;
      }
      expect(cliOk, name).toBe(appOk);
    }
    for (const body of [GOOD, { subject: "S", segments: Array.from({ length: 12 }, () => seg()) }, { subject: "x".repeat(200), segments: [seg({ text: "x".repeat(500), fact_ids: [] })] }]) {
      const cliOk = run("submit", TASK_ID, write("y.json", body)).status === 0;
      rmSync(resultPath(), { force: true });
      expect(cliOk).toBe(true);
      expect(() => parseDraftAnswer(body)).not.toThrow();
    }
  });

  it("every draft the mock generator can write passes the CLI (the same shape the app reads)", async () => {
    putTask();
    for (const k of Object.keys(DRAFT_FIXTURES) as (keyof typeof DRAFT_FIXTURES)[]) {
      const f = DRAFT_FIXTURES[k];
      const p = await createMockDraftGenerator(f.mode, f.options).propose({ job: f.job });
      const out = run("submit", TASK_ID, write(`${k}.json`, p));
      expect(out.status, `${k}: ${out.stderr}`).toBe(0);
    }
  });

  it("a citation outside the task's list is a note, not a refusal (a test may force a bad draft on purpose)", () => {
    putTask();
    const out = run("submit", TASK_ID, write("note.json", { subject: "S", segments: [seg(), seg({ fact_ids: ["h_3"] })] }));
    expect(out.status).toBe(0);
    expect(out.stderr).toMatch(/segment 2 cites an id that is not in this task's fact list/);
    expect(out.stderr).not.toContain("h_3");
    expect(existsSync(resultPath())).toBe(true);
  });

  it("other kinds keep their own checks (an offers answer still needs offers and injection_suspected)", () => {
    mkdirSync(path.join(dir, "tasks"), { recursive: true });
    writeFileSync(path.join(dir, "tasks", `${OTHER_ID}.json`), JSON.stringify({ id: OTHER_ID, kind: "offers", status: "pending", prompt_version: "offers-v5", domain: "", created_at: "2026-12-10T10:00:00.000Z", kinds: ["REGULAR"], input: { pages: [] } }));
    const out = run("submit", OTHER_ID, write("offers.json", GOOD));
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/Missing keys: offers, injection_suspected/);
    expect(run("submit", OTHER_ID, write("offers-ok.json", { offers: [{ kind: "REGULAR" }], injection_suspected: false })).status).toBe(0);
  });

  it("submitting for a task that does not exist falls back to the old checks and never throws", () => {
    const out = run("submit", TASK_ID, write("good.json", GOOD));
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/Missing keys/);
  });
});

describe("the task file a draft leaves in the queue", () => {
  it("holds the exact request text the API would send, and the fact ids, and nothing from a note or a contact", () => {
    const task = putTask();
    const onDisk = JSON.parse(readFileSync(path.join(dir, "tasks", `${TASK_ID}.json`), "utf8")) as Record<string, unknown>;
    expect(onDisk.kind).toBe("draft");
    expect(onDisk.prompt_version).toBe("draft-v1");
    expect(onDisk.system).toBe(task.system);
    expect(onDisk.fact_ids).toEqual(["f_12", "f_14"]);
    expect(JSON.stringify(onDisk)).not.toMatch(/@|\+44/);
    expect(readdirSync(path.join(dir, "tasks"))).toEqual([`${TASK_ID}.json`]);
  });
});
