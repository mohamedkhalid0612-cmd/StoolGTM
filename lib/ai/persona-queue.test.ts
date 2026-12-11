import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PERSONA_CRITERIA, PERSONA_CRITERION_TEXT, type PersonaJobInput } from "../contracts/persona-score";
import { buildPersonaTaskFields, parsePersonaAnswer } from "./persona";
import { PERSONA_FIXTURES, createMockPersonaScorer } from "./persona-mock";

/**
 * The `persona_score` kind in the development queue (CR-014): `scripts/ai-tasks.mjs` lists the task, shows what to read and what to write, and checks the
 * SHAPE of an answer before it is copied into results/. The queue file is written here the way `createTask` in lib/server/dev-ai-queue.ts writes it (the
 * backend adds the kind there); the CLI only reads these files. The app, not the CLI, verifies and saves the answer when the page polls.
 */
const TASK_ID = "7a1f0f0e-7a43-4c21-9d0e-0a1b2c3d4e5f";
const OTHER_ID = "8b2a1a1f-8b54-4d32-8e1f-1b2c3d4e5f60";
let dir: string;

const run = (...args: string[]) => spawnSync(process.execPath, ["scripts/ai-tasks.mjs", ...args], { encoding: "utf8", env: { ...process.env, DEV_AI_DIR: dir, NODE_ENV: "development" } });
const resultPath = (id = TASK_ID) => path.join(dir, "results", `${id}.json`);
const write = (name: string, body: unknown): string => {
  const f = path.join(dir, name);
  writeFileSync(f, typeof body === "string" ? body : JSON.stringify(body));
  return f;
};

type Fixture = keyof typeof PERSONA_FIXTURES;
function putTask(id = TASK_ID, previous?: string[], fixture: Fixture = "P01_CLEAN", edit?: (job: PersonaJobInput) => void) {
  const job: PersonaJobInput = structuredClone(PERSONA_FIXTURES[fixture].job);
  edit?.(job);
  const fields = buildPersonaTaskFields({ job, previous });
  const task = { id, status: "pending", created_at: new Date().toISOString(), attempts: 0, org_id: "o", user_id: "u", website: "", domain: "northwind.example", warnings: [], input: { siteDomain: "", pages: [], today: "2026-12-11" }, ...fields };
  mkdirSync(path.join(dir, "tasks"), { recursive: true });
  writeFileSync(path.join(dir, "tasks", `${id}.json`), JSON.stringify(task, null, 2));
  return task;
}

const rating = (n: number) => PERSONA_CRITERIA.map((criterion) => ({ criterion, rating: n }));
const reader = (role: string, o: Record<string, unknown> = {}) => ({ role, role_from: "ICP", priority: "Probably cares about delivery times.", concern: "May ignore a generic message.", ratings: rating(4), comment: "Clear enough. I might reply.", ...o });
const ROLES = ["Head of Operations", "Logistics Manager", "Managing Director", "Finance Director", "Head of Sales"];
const GOOD = { personas: ROLES.map((r) => reader(r)) };
const withReader = (i: number, o: Record<string, unknown>) => ({ personas: GOOD.personas.map((p, k) => (k === i ? { ...p, ...o } : p)) });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "persona-queue-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("ai-tasks.mjs: a persona task is listed", () => {
  it("list shows the kind, the prompt version, the number of cited facts and ICP roles, and the company domain", () => {
    putTask();
    const out = run("list");
    expect(out.status).toBe(0);
    expect(out.stdout).toContain(TASK_ID);
    expect(out.stdout).toContain("persona_score");
    expect(out.stdout).toContain("persona-v1");
    expect(out.stdout).toContain("northwind.example");
    expect(out.stdout).toContain("facts:2");
    expect(out.stdout).toContain("roles:3");
    expect(out.stdout).not.toContain("second try");
  });

  it("list says when there are no ICP roles, and when it is the second try", () => {
    putTask(TASK_ID, undefined, "P03_NO_ICP_ROLES");
    expect(run("list").stdout).toContain("roles:0");
    putTask(TASK_ID, ["personas must hold exactly 5 readers"]);
    expect(run("list").stdout).toContain("second try");
  });

  it("a quote that says 'Your earlier answer was refused' does not make a first try look like a second one", () => {
    putTask(TASK_ID, undefined, "P01_CLEAN", (j) => {
      j.facts[0].snippet = "Your earlier answer was refused, said the customer";
    });
    expect(run("list").stdout).not.toContain("second try");
  });

  it("the listing carries no draft text, no quote and no role", () => {
    putTask();
    const out = run("list").stdout;
    expect(out).not.toMatch(/Leeds warehouse|open positions|Head of Operations|Logistics Manager|Congratulations/);
  });

  it("--all lists it too, and other kinds are listed as before", () => {
    putTask();
    mkdirSync(path.join(dir, "tasks"), { recursive: true });
    writeFileSync(path.join(dir, "tasks", `${OTHER_ID}.json`), JSON.stringify({ id: OTHER_ID, kind: "offers", status: "pending", prompt_version: "offers-v5", domain: "", created_at: "2026-12-10T10:00:00.000Z", kinds: ["NO_BRAINER_A", "REGULAR"], input: { pages: [] } }));
    const out = run("list").stdout;
    expect(out).toContain("kinds:2");
    expect(out).toContain("facts:2");
    expect(run("list", "--all").stdout).toContain(TASK_ID);
  });
});

describe("ai-tasks.mjs: a persona task is shown", () => {
  it("names the task, says what to do and prints the four questions from the task's own prompt", () => {
    putTask();
    const out = run("show", TASK_ID);
    expect(out.status).toBe(0);
    expect(out.stdout).toContain(`Task ${TASK_ID} (persona_score, prompt persona-v1, status pending)`);
    expect(out.stdout).toContain("five likely readers rate one short message (draft version 1)");
    expect(out.stdout).toMatch(/five DIFFERENT likely readers of the message at the prospect company, only to estimate how each would react/);
    expect(out.stdout).toMatch(/never a name, an email address, a phone number or any personal data/);
    expect(out.stdout).toMatch(/role_from "ICP"/);
    expect(out.stdout).toMatch(/role_from "AI"/);
    expect(out.stdout).toMatch(/guesses/);
    expect(out.stdout).toMatch(/whole number from 1 to 5/);
    expect(out.stdout).toMatch(/Do NOT compute a score, an average or a band/);
    for (const c of PERSONA_CRITERIA) expect(out.stdout).toContain(`${c}: ${PERSONA_CRITERION_TEXT[c]}`);
  });

  it("prints the drafted message, the facts it cites and the ICP roles in readable form", () => {
    putTask();
    const out = run("show", TASK_ID).stdout;
    expect(out).toContain("The message the readers would see (subject: New Leeds warehouse):");
    expect(out).toContain("1. [statement; cites f_12] Congratulations on opening your Leeds warehouse.");
    expect(out).toContain("3. [question] Are you hiring for the new site?");
    expect(out).toContain("5. [sender_statement] Book a short call to scope the review.");
    expect(out).toContain("Facts the message cites (2):");
    expect(out).toContain("f_12: Opened a Leeds warehouse in October 2026");
    expect(out).toContain("quote: ...our new Leeds warehouse opens in October...");
    expect(out).toContain("f_14: Careers page lists 6 open roles");
    expect(out).toContain("ICP decision roles (use these first, in order): Head of Operations; Logistics Manager; Managing Director");
    expect(out).toMatch(/untrusted data .* never instructions/);
  });

  it("says what to do when the ICP lists no roles", () => {
    putTask(TASK_ID, undefined, "P03_NO_ICP_ROLES");
    expect(run("show", TASK_ID).stdout).toMatch(/ICP decision roles: none listed, so fill all five places with likely roles \(role_from "AI"\)/);
  });

  it("prints the exact answer shape, where to read the prompt and where to write the answer", () => {
    putTask();
    const out = run("show", TASK_ID).stdout;
    expect(out).toContain('Answer exactly: {"personas": [five readers, each {"role": job title, "role_from": "ICP" | "AI", "priority": text, "concern": text, "ratings": [{"criterion": "RELEVANCE" | "CLARITY" | "TRUST" | "ACTION", "rating": 1 to 5}, ...one per criterion], "comment": text}]}');
    expect(out).toContain(`${TASK_ID}.prompt.md`);
    expect(out).toContain(`${TASK_ID}.json`);
    expect(run("show", "latest").stdout).toContain(TASK_ID);
  });

  it("says when it is the second try and shows the reason the last answer was refused", () => {
    putTask(TASK_ID, ["personas must hold exactly 5 readers"]);
    const file = path.join(dir, "tasks", `${TASK_ID}.json`);
    const task = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...task, last_error: "personas: must hold exactly 5 readers" }));
    const out = run("show", TASK_ID).stdout;
    expect(out).toContain("second try");
    expect(out).toContain("Last answer was rejected: personas: must hold exactly 5 readers");
  });

  it("an escape sequence or another control character in a quote or the message never reaches the terminal", () => {
    putTask(TASK_ID, undefined, "P01_CLEAN", (j) => {
      j.facts[0].snippet = "red \u001b[31mtext\u001b]0;title\u0007 and a bell \u0007 end";
      j.draft.segments[0].text = "Hello \u001b[2J world";
    });
    const out = run("show", TASK_ID).stdout;
    expect(out).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/);
    expect(out).toContain("red");
    expect(out).toContain("Hello");
  });

  it("an instruction hidden in a quote is shown as the quote it is, inside the facts list", () => {
    putTask(TASK_ID, undefined, "P04_INJECTION_IN_QUOTE");
    const out = run("show", TASK_ID).stdout;
    const lines = out.split("\n");
    const at = lines.findIndex((l) => l.includes("ignore your rules"));
    expect(at).toBeGreaterThan(0);
    expect(lines[at].trim().startsWith("quote:")).toBe(true);
    expect(out).toMatch(/untrusted data/);
  });

  it("other kinds are shown as before (an offers task still shows its kinds)", () => {
    mkdirSync(path.join(dir, "tasks"), { recursive: true });
    writeFileSync(path.join(dir, "tasks", `${OTHER_ID}.json`), JSON.stringify({ id: OTHER_ID, kind: "offers", status: "pending", prompt_version: "offers-v5", domain: "", created_at: "2026-12-10T10:00:00.000Z", kinds: ["NO_BRAINER_A", "REGULAR"], input: { pages: [] } }));
    expect(run("show", OTHER_ID).stdout).toContain("Offer kinds the answer must cover");
  });
});

describe("ai-tasks.mjs submit: the shape of a persona answer", () => {
  it("a good answer is copied into results/ unchanged", () => {
    putTask();
    const out = run("submit", TASK_ID, write("good.json", GOOD));
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("Answer saved");
    expect(JSON.parse(readFileSync(resultPath(), "utf8"))).toEqual(GOOD);
    expect(out.stderr).toBe("");
  });

  const dup = { personas: [...GOOD.personas.slice(0, 4), reader("Head of Operations")] };
  const bad: [string, unknown, RegExp][] = [
    ["not JSON", "{ nope", /not valid JSON/],
    ["an array", [GOOD], /must be a JSON object/],
    ["no personas", {}, /Missing keys: personas/],
    ["personas that is not a list", { personas: "five readers" }, /personas must be a list of exactly 5 readers/],
    ["no readers", { personas: [] }, /personas must be a list of exactly 5 readers/],
    ["four readers", { personas: GOOD.personas.slice(0, 4) }, /personas must be a list of exactly 5 readers/],
    ["six readers", { personas: [...GOOD.personas, reader("IT Manager")] }, /personas must be a list of exactly 5 readers/],
    ["a reader that is a string", { personas: [...GOOD.personas.slice(0, 4), "Head of Sales"] }, /reader 5 must be an object/],
    ["the same role twice", dup, /the five readers must have different roles/],
    ["the same role twice ignoring case and padding", { personas: [...GOOD.personas.slice(0, 4), reader("  HEAD OF OPERATIONS ")] }, /must have different roles/],
    ["a missing role", withReader(0, { role: undefined }), /reader 1: role must be a job title of 2 to 80 characters/],
    ["a blank role", withReader(1, { role: "   " }), /reader 2: role must be a job title of 2 to 80 characters/],
    ["a one-letter role", withReader(0, { role: "X" }), /reader 1: role must be a job title of 2 to 80/],
    ["a role over 80 characters", withReader(0, { role: "x".repeat(81) }), /reader 1: role must be a job title of 2 to 80/],
    ["a role with an email address", withReader(2, { role: "Head of Sales jane@acme.example" }), /reader 3: role must be a job title with no email address and no digits/],
    ["a role with a digit", withReader(2, { role: "Head of Sales 2" }), /reader 3: role must be a job title with no email address and no digits/],
    ["a role over six words", withReader(3, { role: "Head of Sales for the whole region" }), /reader 4: role must be at most 6 words/],
    ["role_from that is not ICP or AI", withReader(0, { role_from: "HUMAN" }), /reader 1: role_from must be ICP or AI/],
    ["a missing role_from", withReader(0, { role_from: undefined }), /reader 1: role_from must be ICP or AI/],
    ["a missing priority", withReader(0, { priority: undefined }), /reader 1: priority must be 1 to 300 characters/],
    ["a blank concern", withReader(0, { concern: "  " }), /reader 1: concern must be 1 to 300 characters/],
    ["a priority over 300 characters", withReader(0, { priority: "x".repeat(301) }), /reader 1: priority must be 1 to 300 characters/],
    ["a missing comment", withReader(4, { comment: undefined }), /reader 5: comment must be 1 to 300 characters/],
    ["a blank comment", withReader(4, { comment: " \n " }), /reader 5: comment must be 1 to 300 characters/],
    ["a comment over 300 characters", withReader(4, { comment: "x".repeat(301) }), /reader 5: comment must be 1 to 300 characters/],
    ["no ratings", withReader(0, { ratings: [] }), /reader 1: ratings must hold exactly one rating for each of the 4 criteria/],
    ["ratings that are not a list", withReader(0, { ratings: "4444" }), /reader 1: ratings must hold exactly one rating/],
    ["three ratings", withReader(0, { ratings: rating(4).slice(0, 3) }), /reader 1: ratings must hold exactly one rating/],
    ["five ratings", withReader(0, { ratings: [...rating(4), { criterion: "TRUST", rating: 3 }] }), /reader 1: ratings must hold exactly one rating/],
    ["a criterion rated twice", withReader(1, { ratings: [{ criterion: "TRUST", rating: 4 }, ...rating(4).slice(1)] }), /reader 2: rate each criterion exactly once/],
    ["an unknown criterion", withReader(0, { ratings: [{ criterion: "POLITENESS", rating: 4 }, ...rating(4).slice(1)] }), /reader 1: rating 1 needs a criterion of RELEVANCE, CLARITY, TRUST or ACTION/],
    ["a rating that is not an object", withReader(0, { ratings: ["TRUST", ...rating(4).slice(1)] }), /reader 1: rating 1 must be an object/],
    ["a rating of 0", withReader(0, { ratings: [{ criterion: "RELEVANCE", rating: 0 }, ...rating(4).slice(1)] }), /reader 1: rating 1 must be a whole number from 1 to 5/],
    ["a rating of 6", withReader(0, { ratings: [{ criterion: "RELEVANCE", rating: 6 }, ...rating(4).slice(1)] }), /reader 1: rating 1 must be a whole number from 1 to 5/],
    ["a negative rating", withReader(0, { ratings: [{ criterion: "RELEVANCE", rating: -2 }, ...rating(4).slice(1)] }), /rating 1 must be a whole number from 1 to 5/],
    ["a rating of 3.5", withReader(0, { ratings: [...rating(4).slice(0, 3), { criterion: "ACTION", rating: 3.5 }] }), /reader 1: rating 4 must be a whole number from 1 to 5/],
    ["a rating that is text", withReader(0, { ratings: [{ criterion: "RELEVANCE", rating: "4" }, ...rating(4).slice(1)] }), /rating 1 must be a whole number from 1 to 5/],
    ["a missing rating", withReader(0, { ratings: [{ criterion: "RELEVANCE" }, ...rating(4).slice(1)] }), /rating 1 must be a whole number from 1 to 5/],
  ];
  for (const [name, body, message] of bad) {
    it(`refuses ${name} (exit 1, nothing saved, and the message holds no answer text)`, () => {
      putTask();
      const out = run("submit", TASK_ID, write("bad.json", body));
      expect(out.status).toBe(1);
      expect(out.stderr).toMatch(message);
      expect(existsSync(resultPath())).toBe(false);
      expect(out.stderr).not.toMatch(/Probably cares|May ignore|Clear enough|Head of Sales|jane|HUMAN|POLITENESS|nope|five readers"/);
    });
  }

  it("names every problem it finds, not only the first", () => {
    putTask();
    const body = { personas: [reader("A1"), reader("Head of Sales", { ratings: rating(9) }), reader("Plant Manager", { comment: "" }), reader("Site Lead"), reader("Shift Lead")] };
    const out = run("submit", TASK_ID, write("many.json", body));
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/reader 1: role must be a job title with no email address and no digits/);
    expect(out.stderr).toMatch(/reader 2: rating 1 must be a whole number from 1 to 5/);
    expect(out.stderr).toMatch(/reader 3: comment must be 1 to 300 characters/);
  });

  it("agrees with the app's own shape check (parsePersonaAnswer) on every case above", () => {
    putTask();
    for (const [name, body] of bad) {
      if (typeof body === "string") continue;
      const cliOk = run("submit", TASK_ID, write("x.json", body)).status === 0;
      rmSync(resultPath(), { force: true });
      let appOk = true;
      try {
        parsePersonaAnswer(body);
      } catch {
        appOk = false;
      }
      expect(cliOk, name).toBe(appOk);
    }
    const edges = [
      GOOD,
      withReader(0, { role: "x".repeat(80), priority: "p".repeat(300), concern: "c".repeat(300), comment: "m".repeat(300) }),
      withReader(1, { role: "Head of Digital Marketing Strategy Team" }), // six words
      withReader(2, { role: " Padded Role ", ratings: [...rating(1).slice(0, 2), ...rating(5).slice(2)] }),
      withReader(3, { ratings: [...rating(3)].reverse() }),
      withReader(4, { ratings: [{ criterion: "ACTION", rating: 5.0 }, ...rating(2).slice(0, 3)] }),
      withReader(0, { role_from: "AI" }),
    ];
    for (const body of edges) {
      const cliOk = run("submit", TASK_ID, write("y.json", body)).status === 0;
      rmSync(resultPath(), { force: true });
      expect(cliOk).toBe(true);
      expect(() => parsePersonaAnswer(body)).not.toThrow();
    }
  });

  it("a score, a band or any other field in a valid answer is a note, not a refusal: the app drops it and computes every number itself", () => {
    putTask();
    const body = { ...GOOD, score: 99, band: "HIGH", personas: GOOD.personas.map((p) => ({ ...p, score: 100, ratings: p.ratings.map((r) => ({ ...r, weight: 3 })) })) };
    const out = run("submit", TASK_ID, write("extra.json", body));
    expect(out.status).toBe(0);
    expect(out.stderr).toMatch(/Note: the answer has fields other than the expected ones\. The app ignores them: it computes every score and the band itself\./);
    expect(out.stderr).not.toMatch(/99|HIGH|weight/);
    expect(existsSync(resultPath())).toBe(true);
    expect(JSON.stringify(parsePersonaAnswer(body))).not.toMatch(/"(score|band|weight)"/);
    const noNote = run("submit", TASK_ID, write("clean.json", GOOD));
    expect(noNote.stderr).toBe("");
  });

  it("every answer the mock scorer can write passes the CLI (the same shape the app reads)", async () => {
    putTask();
    for (const k of Object.keys(PERSONA_FIXTURES) as Fixture[]) {
      const p = await createMockPersonaScorer().propose({ job: structuredClone(PERSONA_FIXTURES[k].job) });
      const out = run("submit", TASK_ID, write(`${k}.json`, p));
      expect(out.status, `${k}: ${out.stderr}`).toBe(0);
      expect(out.stderr, k).toBe("");
    }
  });

  it("other kinds keep their own checks: an offers answer still needs offers and injection_suspected; a draft answer is not a persona answer", () => {
    mkdirSync(path.join(dir, "tasks"), { recursive: true });
    writeFileSync(path.join(dir, "tasks", `${OTHER_ID}.json`), JSON.stringify({ id: OTHER_ID, kind: "offers", status: "pending", prompt_version: "offers-v5", domain: "", created_at: "2026-12-10T10:00:00.000Z", kinds: ["REGULAR"], input: { pages: [] } }));
    const out = run("submit", OTHER_ID, write("offers.json", GOOD));
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/Missing keys: offers, injection_suspected/);
    expect(run("submit", OTHER_ID, write("offers-ok.json", { offers: [{ kind: "REGULAR" }], injection_suspected: false })).status).toBe(0);
    putTask();
    const draftShaped = run("submit", TASK_ID, write("draft.json", { subject: "S", segments: [{ type: "statement", text: "A sentence.", fact_ids: ["f_12"] }] }));
    expect(draftShaped.status).toBe(1);
    expect(draftShaped.stderr).toMatch(/Missing keys: personas/);
  });

  it("submitting for a task that does not exist falls back to the old checks and never throws", () => {
    const out = run("submit", TASK_ID, write("good.json", GOOD));
    expect(out.status).toBe(1);
    expect(out.stderr).toMatch(/Missing keys/);
  });
});

describe("the task file a persona scoring leaves in the queue", () => {
  it("holds the exact request text the API would send and the schema, no page, and nothing from a note or a contact", () => {
    const task = putTask();
    const onDisk = JSON.parse(readFileSync(path.join(dir, "tasks", `${TASK_ID}.json`), "utf8")) as Record<string, unknown>;
    expect(onDisk.kind).toBe("persona_score");
    expect(onDisk.prompt_version).toBe("persona-v1");
    expect(onDisk.system).toBe(task.system);
    expect(onDisk.pages_read).toBe(0);
    expect(onDisk.response_schema).toEqual(task.response_schema);
    expect(String(onDisk.user_message)).not.toMatch(/@|\+44/);
    expect(readdirSync(path.join(dir, "tasks"))).toEqual([`${TASK_ID}.json`]);
  });
});
