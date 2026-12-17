/**
 * Fixture tests for safety-scan rule S23 (CR-018 phase F1, WS-SEC): the Autopilot's SYSTEM approval stays one narrow path.
 *
 * Until CR-018 only a person approved a draft. With Autopilot ON the system approves through exactly one path:
 *   the tick (lib/server/autopilot-tick-service.ts) -> releaseDraftByAutopilot (lib/server/draft-autopilot.ts) -> approveLoaded (lib/server/draft-service.ts, the step a person's click also runs).
 * S23 fails the scan when that path widens. The cases (a) to (g) follow the rule's own header in scripts/safety-scan/scan.mjs; (h) (the places that may write the state APPROVED are not widened) is pinned at the end.
 * Each case writes files into a temporary project and runs scripts/safety-scan/scan.mjs there (the same way as tests/security/safety-scan-cr016.test.ts); the last group runs it on this repository.
 * For every rule: a conforming source passes (positive control), a violation fails naming the rule and the file, and the message never prints a line of the file.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

interface Hit { rule: string; file: string; detail: string }
interface Result { code: number | null; out: string; hits: Hit[] }

function run(files: Record<string, string>): Result {
  const dir = mkdtempSync(join(tmpdir(), "scan-cr018-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  const hits: Hit[] = [];
  for (const line of out.split(/\r?\n/)) {
    const m = /^ {2}\[(.+?)\] (.+?): (.*)$/.exec(line);
    if (m) hits.push({ rule: m[1], file: m[2], detail: m[3] });
  }
  return { code: r.status, out, hits };
}
const rulesOf = (r: Result, file: string): string[] => r.hits.filter((h) => h.file === file).map((h) => h.rule);
const s23 = (r: Result): Hit[] => r.hits.filter((h) => h.rule.startsWith("S23 "));
const clean = (r: Result): string => (r.code === 0 ? "" : r.out);

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const R = {
  approveLoaded: "S23 approval step only in the draft files",
  release: "S23 only the tick releases a draft",
  actor: "S23 system actor only in the Autopilot files",
  entry: "S23 tick entry points only in the runner files",
  via: "S23 approved_via autopilot written only in the draft files",
  approverMissing: "S23 system approver file",
  approverQuiet: "S23 system approver prints nothing",
  draftRoute: "S23 draft routes never reach the system path",
  autopilotRoute: "S23 Autopilot routes never approve",
  secret: "S23 tick route checks the secret in constant time",
  noBody: "S23 tick route reads no body or URL",
} as const;

const APPROVER = "lib/server/draft-autopilot.ts";
const TICK_ROUTE = "app/api/autopilot/tick/route.ts";
const RUNNER = "lib/server/autopilot-runner.ts";

/** A small project that has exactly the shape the rule wants. Every case starts from it, so a failing case fails for ONE reason. */
const BASE: Record<string, string> = {
  "lib/server/actor.ts": `export const autopilotContext = (org: { id: string; name: string }) => ({ autopilot: true, org, roles: ["admin"] });
export const runAsAutopilot = <T,>(fn: () => Promise<T>): Promise<T> => fn();
export const autopilotAuditStore = <T,>(store: T): T => store;
export const autopilotActingStore = <T,>(ctx: unknown, store: T): T => store;
`,
  "lib/server/draft-service.ts": `export async function approveLoaded(ctx: unknown, store: unknown, id: string, record: { by: string | null; via: string | null }) {
  return { moved: { id, approved_via: record.via ? record.via : null } };
}
export async function approveDraft(ctx: { user: { id: string } }, id: string) {
  return approveLoaded(ctx, null, id, { by: ctx.user.id, via: null });
}
`,
  [APPROVER]: `import { autopilotActingStore, runAsAutopilot } from "./actor";
import { approveLoaded } from "./draft-service";
export async function releaseDraftByAutopilot(ctx: unknown, store: unknown, id: string) {
  return runAsAutopilot(() => approveLoaded(ctx, autopilotActingStore(ctx, store), id, { by: null, via: "autopilot" }));
}
export const released = { approved_via: "autopilot" };
`,
  "lib/server/autopilot-tick-service.ts": `import { autopilotAuditStore, autopilotContext, runAsAutopilot } from "./actor";
import { releaseDraftByAutopilot } from "./draft-autopilot";
export const actAsSystemFor = <T,>(store: unknown, orgId: string, fn: (ctx: unknown, system: unknown) => Promise<T>): Promise<T> =>
  runAsAutopilot(() => fn(autopilotContext({ id: orgId, name: "" }), autopilotAuditStore(store)));
export async function runAutopilotTick(orgId?: string) {
  const ctx = autopilotContext({ id: orgId ?? "o", name: "Org" });
  return runAsAutopilot(() => releaseDraftByAutopilot(ctx, null, "d"));
}
`,
  [RUNNER]: `import { createHash, timingSafeEqual } from "node:crypto";
import { runAutopilotTick } from "./autopilot-tick-service";
const digest = (v: string) => createHash("sha256").update(v, "utf8").digest();
export function checkTickSecret(authorization: string | null, env: Record<string, string | undefined> = process.env): void {
  const secret = (env.AUTOPILOT_TICK_SECRET ?? "").trim();
  const given = authorization ?? "";
  if (secret.length < 16 || !timingSafeEqual(digest(given), digest(secret))) throw new Error("no");
}
export function tickFromClaim(store: unknown, orgId: string): void {
  void runAutopilotTick(orgId);
}
`,
  "lib/server/companion-result-service.ts": `import { actAsSystemFor } from "./autopilot-tick-service";
export const readConversation = (store: unknown, orgId: string) => actAsSystemFor(store, orgId, async (ctx, system) => ({ ctx, system }));
`,
  "lib/server/deps.ts": `import { autopilotAuditStore } from "./actor";
export const depsOf = (store: unknown, active: boolean) => (active ? { store: autopilotAuditStore(store) } : { store });
`,
  "lib/server/outreach-service.ts": `import { autopilotActingStore } from "./actor";
export const recordOutcomeMarked = (ctx: unknown, store: unknown) => autopilotActingStore(ctx, store);
`,
  "lib/server/reply-service.ts": `import { autopilotActingStore } from "./actor";
export const readReply = (ctx: unknown, store: unknown) => autopilotActingStore(ctx, store);
`,
  "lib/server/companion-claim-service.ts": `import { tickFromClaim } from "./autopilot-runner";
export const claim = (store: unknown, orgId: string) => tickFromClaim(store, orgId);
`,
  "instrumentation.ts": `export async function register(): Promise<void> {
  const { startAutopilotTimer } = await import("./lib/server/autopilot-runner");
  startAutopilotTimer();
}
`,
  [TICK_ROUTE]: `import { checkTickSecret } from "@/lib/server/autopilot-runner";
import { runAutopilotTick } from "@/lib/server/autopilot-tick-service";
export const POST = async (req: Request) => {
  checkTickSecret(req.headers.get("authorization"));
  return Response.json(await runAutopilotTick());
};
`,
  "app/api/autopilot/settings/route.ts": `import { getSettings } from "@/lib/server/autopilot-settings-service";
export const GET = async () => Response.json(await getSettings());
`,
  "lib/server/autopilot-settings-service.ts": `export const getSettings = async () => ({ enabled: false });
`,
  "app/api/drafts/[id]/approve/route.ts": `import { approveDraft } from "@/lib/server/draft-service";
export const POST = async (req: Request, ctx: { params: { id: string } }) => Response.json(await approveDraft({ user: { id: "u" } }, ctx.params.id));
`,
  "lib/server/draft-store.ts": `export const mapRow = (r: { approved_via?: string | null }) => ({ approved_via: r.approved_via === "autopilot" || r.approved_via === "person" ? r.approved_via : null });
`,
  "lib/domain/draft-facts.ts": `export const viewOf = (row: { approved_via?: string | null; approved_at?: string | null }) => ({ approved_via: row.approved_via === "autopilot" ? "autopilot" : row.approved_at ? "person" : null });
`,
  "lib/contracts/draft.ts": `import { z } from "zod";
export const ApprovedVia = z.enum(["person", "autopilot"]);
export const View = z.object({ approved_via: z.enum(["person", "autopilot"]).nullable().optional() });
`,
};

/** The base project with some files replaced (a string) or removed (null). */
function scan(overrides: Record<string, string | null> = {}): Result {
  const files: Record<string, string> = { ...BASE };
  for (const [path, content] of Object.entries(overrides)) {
    if (content === null) delete files[path];
    else files[path] = content;
  }
  return run(files);
}

/** Every file of `cases` (path -> source) is added to the base project in ONE scan; returns the scan. */
function scanEach(cases: ReadonlyArray<readonly [string, string]>, dir = "lib/server"): { r: Result; paths: string[] } {
  const overrides: Record<string, string> = {};
  const paths = cases.map((_, i) => `${dir}/probe-${i}.ts`);
  cases.forEach(([, code], i) => { overrides[paths[i]] = code; });
  return { r: scan(overrides), paths };
}
function expectEach(cases: ReadonlyArray<readonly [string, string]>, rule: string): void {
  const { r, paths } = scanEach(cases);
  expect(r.code, r.out).toBe(1);
  cases.forEach(([name], i) => expect(rulesOf(r, paths[i]), name).toContain(rule));
}
function expectNone(cases: ReadonlyArray<readonly [string, string]>, rule: string): void {
  const { r, paths } = scanEach(cases);
  cases.forEach(([name], i) => expect(rulesOf(r, paths[i]), name).not.toContain(rule));
  expect(s23(r).filter((h) => paths.includes(h.file)), r.out).toEqual([]);
}

// ---------------------------------------------------------------------------------------------------------------------
// The positive control and the pass line
// ---------------------------------------------------------------------------------------------------------------------

describe("S23: the conforming shape passes", () => {
  it("a project with the system approval path exactly as designed passes, and the pass line names S23", () => {
    const r = scan();
    expect(r.code, clean(r)).toBe(0);
    expect(r.out).toMatch(/Safety scan passed: \d+ files checked against rules S1–S14, S18–S20, S21, S22, S23 and S24–S28\./);
    expect(s23(r)).toEqual([]);
  });
  it("a project with no Autopilot code at all passes (the approver file is required only where there is Autopilot code)", () => {
    const projects: Array<Record<string, string>> = [{ "lib/a.ts": `export const a = 1;` }, {}, { "app/api/drafts/[id]/approve/route.ts": `export const POST = async () => Response.json({ ok: true });` }, { "lib/server/draft-service.ts": `export const a = 1;` }];
    for (const files of projects) {
      const r = run(files);
      expect(r.code, clean(r)).toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The allow-lists: pinned word for word, and checked by behaviour
// ---------------------------------------------------------------------------------------------------------------------

/**
 * THE ALLOW-LISTS OF S23, pinned. They are the whole point of the rule: each list is the set of files that may take part in the system approval path. If a new file needs to name one of
 * these identifiers (or write approved_via = "autopilot"), the path has WIDENED: a person from WS-SEC reviews why, then edits BOTH the lists in scripts/safety-scan/scan.mjs and this table in the same
 * change. A list that grows without this table changing fails this test, on purpose.
 */
const EXPECTED_ALLOWED = {
  approveLoaded: ["lib/server/draft-service.ts", "lib/server/draft-autopilot.ts"],
  releaseDraftByAutopilot: ["lib/server/draft-autopilot.ts", "lib/server/autopilot-tick-service.ts"],
  autopilotContext: ["lib/server/actor.ts", "lib/server/draft-autopilot.ts", "lib/server/autopilot-tick-service.ts"],
  runAsAutopilot: ["lib/server/actor.ts", "lib/server/draft-autopilot.ts", "lib/server/autopilot-tick-service.ts"],
  actAsSystemFor: ["lib/server/autopilot-tick-service.ts", "lib/server/companion-result-service.ts"],
  autopilotActingStore: ["lib/server/actor.ts", "lib/server/draft-autopilot.ts", "lib/server/outreach-service.ts", "lib/server/reply-service.ts"],
  autopilotAuditStore: ["lib/server/actor.ts", "lib/server/autopilot-tick-service.ts", "lib/server/deps.ts"],
  tickEntryPoints: ["lib/server/autopilot-tick-service.ts", "lib/server/autopilot-runner.ts", "lib/server/companion-claim-service.ts", "instrumentation.ts", "app/api/autopilot/tick/route.ts"],
  approvedViaLiteral: ["lib/server/draft-autopilot.ts", "lib/server/draft-store.ts", "lib/server/store.ts", "lib/server/fake-store.ts", "lib/server/supabase-store.ts", "lib/server/draft-service.ts", "lib/domain/draft-facts.ts"],
  approvedViaLiteralPrefixes: ["lib/contracts/"],
  viaLiteral: ["lib/server/draft-autopilot.ts"],
  viaLiteralPrefixes: ["lib/contracts/"],
};

describe("S23: the allow-lists are pinned (widening the path needs an edit here, with a reason)", () => {
  it("the lists in scan.mjs equal the table in this test, word for word", () => {
    const src = readFileSync(SCAN, "utf8");
    const m = /\/\/ S23-ALLOW-LIST-BEGIN\r?\nconst S23_ALLOWED = (\{[\s\S]*?\});\r?\n\/\/ S23-ALLOW-LIST-END/.exec(src);
    expect(m, "the S23 allow-list literal (between the S23-ALLOW-LIST markers) is missing from scan.mjs").not.toBeNull();
    expect(JSON.parse(m![1])).toEqual(EXPECTED_ALLOWED);
  });
  it("the pinned lists name no test file, mock, companion file, tests/ file or safety-scan file (those are out of scope, not allowed)", () => {
    for (const [key, list] of Object.entries(EXPECTED_ALLOWED)) {
      for (const f of list) {
        expect(f, key).not.toMatch(/\.test\.|^tests\/|^companion\/|^lib\/ui\/mocks\/|^scripts\/safety-scan\//);
      }
    }
  });

  /** A spread of paths: every allowed file of every list, and the places a widening would most likely go. */
  const PROBES = [
    "lib/server/draft-service.ts", "lib/server/draft-autopilot.ts", "lib/server/autopilot-tick-service.ts", "lib/server/autopilot-runner.ts", "lib/server/companion-claim-service.ts",
    "lib/server/actor.ts", "instrumentation.ts", "app/api/autopilot/tick/route.ts", "app/api/autopilot/settings/route.ts", "app/api/autopilot/held/route.ts",
    "lib/server/companion-result-service.ts", "lib/server/deps.ts", "lib/server/outreach-service.ts", "lib/server/reply-service.ts", "lib/server/reply-answer-service.ts", "lib/server/http.ts",
    "app/api/drafts/[id]/approve/route.ts", "app/api/drafts/generate/route.ts", "app/api/companies/[id]/research/route.ts", "app/api/linkedin/tasks/route.ts",
    "lib/server/autopilot-settings-service.ts", "lib/server/autopilot-core.ts", "lib/server/autopilot-held-service.ts", "lib/server/autopilot-store.ts",
    "lib/server/draft-store.ts", "lib/server/store.ts", "lib/server/fake-store.ts", "lib/server/supabase-store.ts", "lib/server/draft-companion.ts", "lib/server/linkedin-queue-service.ts",
    "lib/server/followup-service.ts", "lib/domain/draft-gate.ts", "lib/domain/draft-facts.ts", "lib/contracts/autopilot.ts", "lib/contracts/draft.ts", "lib/ui/autopilot.ts",
    "components/autopilot/AutopilotView.tsx", "components/approvals/ApprovalView.tsx", "scripts/tool.mjs", "supabase/functions/x/index.ts", "middleware.ts", "src/other.ts",
  ];
  const probe = (code: (path: string) => string, rule: string, allowed: (path: string) => boolean): void => {
    const files: Record<string, string> = {};
    for (const p of PROBES) files[p] = code(p);
    const r = run(files);
    for (const p of PROBES) expect(rulesOf(r, p).includes(rule), `${rule} on ${p} (allowed: ${allowed(p)})`).toBe(!allowed(p));
  };

  it("approveLoaded: allowed exactly in the two draft files, refused in every other probe path", () => {
    probe(() => `export const x = approveLoaded;`, R.approveLoaded, (p) => EXPECTED_ALLOWED.approveLoaded.includes(p));
  });
  it("releaseDraftByAutopilot: allowed exactly in its definition file and the tick service", () => {
    probe(() => `export const x = releaseDraftByAutopilot;`, R.release, (p) => EXPECTED_ALLOWED.releaseDraftByAutopilot.includes(p));
  });
  it("autopilotContext and runAsAutopilot: allowed exactly in actor.ts, the approver and the tick service", () => {
    probe(() => `export const x = autopilotContext;`, R.actor, (p) => EXPECTED_ALLOWED.autopilotContext.includes(p));
    probe(() => `export const x = runAsAutopilot;`, R.actor, (p) => EXPECTED_ALLOWED.runAsAutopilot.includes(p));
  });
  it("actAsSystemFor, autopilotActingStore and autopilotAuditStore (the hand-overs of the system actor and of its audit mark): each allowed exactly in its own list, refused in every other probe path", () => {
    for (const name of ["actAsSystemFor", "autopilotActingStore", "autopilotAuditStore"] as const) {
      probe(() => `export const x = ${name};`, R.actor, (p) => EXPECTED_ALLOWED[name].includes(p));
      probe(() => `import { ${name} } from "./actor";\nexport const y = ${name}(1, 2);`, R.actor, (p) => EXPECTED_ALLOWED[name].includes(p));
    }
  });
  it("runAutopilotTick and tickFromClaim: allowed exactly in the tick entry-point files, and those files are refused for every identifier of a), b) and c)", () => {
    probe(() => `export const x = runAutopilotTick;`, R.entry, (p) => EXPECTED_ALLOWED.tickEntryPoints.includes(p));
    probe(() => `export const x = tickFromClaim;`, R.entry, (p) => EXPECTED_ALLOWED.tickEntryPoints.includes(p));
    // the entry-point files are NOT allowed to name the approval step, the approver or the system actor
    const entryFiles = ["lib/server/autopilot-runner.ts", "lib/server/companion-claim-service.ts", "instrumentation.ts", "app/api/autopilot/tick/route.ts"];
    for (const [name, rule] of [["approveLoaded", R.approveLoaded], ["releaseDraftByAutopilot", R.release], ["autopilotContext", R.actor], ["runAsAutopilot", R.actor], ["actAsSystemFor", R.actor], ["autopilotActingStore", R.actor], ["autopilotAuditStore", R.actor]] as const) {
      const r = scan(Object.fromEntries(entryFiles.map((file) => [file, `${BASE[file] ?? ""}\nexport const leak = ${name};`])));
      for (const file of entryFiles) expect(rulesOf(r, file), `${name} in ${file}`).toContain(rule);
    }
  });
  it('approved_via = "autopilot": allowed exactly in the approver, the draft store, the three stores, the draft service, draft-facts and lib/contracts/', () => {
    probe(() => `export const row = { approved_via: "autopilot" };`, R.via, (p) => EXPECTED_ALLOWED.approvedViaLiteral.includes(p) || EXPECTED_ALLOWED.approvedViaLiteralPrefixes.some((x) => p.startsWith(x)));
    probe(() => `export const row = { approvedVia: 'autopilot' };`, R.via, (p) => EXPECTED_ALLOWED.approvedViaLiteral.includes(p) || EXPECTED_ALLOWED.approvedViaLiteralPrefixes.some((x) => p.startsWith(x)));
  });
  it('the shared step\'s via: "autopilot": allowed exactly in the approver and lib/contracts/', () => {
    probe(() => `export const rec = { by: null, via: "autopilot" };`, R.via, (p) => EXPECTED_ALLOWED.viaLiteral.includes(p) || EXPECTED_ALLOWED.viaLiteralPrefixes.some((x) => p.startsWith(x)));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// a) b) c) the identifiers
// ---------------------------------------------------------------------------------------------------------------------

describe("S23 a) b) c): the identifiers of the system path appear only where they are allowed", () => {
  const SHAPES: ReadonlyArray<readonly [string, (name: string) => string]> = [
    ["a call", (n) => `export const x = () => ${n}(1, 2);`],
    ["a reference", (n) => `export const x = ${n};`],
    ["a named import", (n) => `import { ${n} } from "./somewhere";\nexport const y = 1;`],
    ["an aliased import", (n) => `import { ${n} as other } from "./somewhere";\nexport const y = other;`],
    ["a re-export", (n) => `export { ${n} } from "./somewhere";`],
    ["a method call", (n) => `import * as m from "./somewhere";\nexport const x = () => m.${n}(1);`],
    ["a destructuring", (n) => `export const { ${n} } = await import("./somewhere");`],
    ["a string", (n) => `export const x = "${n}";`],
    ["a template literal", (n) => "export const x = `calling ${1} " + n + "`;"],
    ["a definition", (n) => `export async function ${n}() { return 1; }`],
    ["a declaration with a type", (n) => `export const ${n}: () => void = () => {};`],
  ];
  const IDENTIFIERS: ReadonlyArray<readonly [string, string]> = [
    ["approveLoaded", R.approveLoaded],
    ["releaseDraftByAutopilot", R.release],
    ["autopilotContext", R.actor],
    ["runAsAutopilot", R.actor],
    ["actAsSystemFor", R.actor],
    ["autopilotActingStore", R.actor],
    ["autopilotAuditStore", R.actor],
    ["runAutopilotTick", R.entry],
    ["tickFromClaim", R.entry],
  ];

  it("fails in a file outside the list, in every shape (a call, a reference, an import, an alias, a re-export, a method, a destructuring, a string, a template, a definition)", () => {
    for (const [name, rule] of IDENTIFIERS) {
      expectEach(SHAPES.map(([shape, code]) => [`${name}: ${shape}`, code(name)] as const), rule);
    }
  });
  it("fails in the places a widening would go: a human route, a screen, another service, a script, an Edge Function, a root file", () => {
    const paths = ["app/api/drafts/[id]/approve/route.ts", "app/api/companies/[id]/research/route.ts", "components/approvals/ApprovalView.tsx", "lib/server/followup-service.ts", "lib/server/linkedin-queue-service.ts", "lib/domain/draft-gate.ts", "scripts/tool.mjs", "supabase/functions/x/index.ts", "middleware.ts", "src/other.ts", "lib/ui/autopilot.ts"];
    for (const [name, rule] of IDENTIFIERS) {
      const r = scan(Object.fromEntries(paths.map((path) => [path, `${BASE[path] ?? ""}\nexport const leak = ${name};`])));
      expect(r.code, name).toBe(1);
      for (const path of paths) expect(rulesOf(r, path), `${name} in ${path}`).toContain(rule);
    }
  });
  it("passes in a comment, in a longer or shorter name, in a test file, in tests/, in lib/ui/mocks and in companion/", () => {
    const names = IDENTIFIERS.map(([n]) => n);
    const code = [
      `// ${names.join(", ")} appear only in this comment`,
      `/* ${names.join(" ")} */`,
      `/**\n * ${names.map((n) => `\`${n}\``).join(" and ")}: prose in a doc comment.\n */`,
      `export const ok = [${names.map((n) => `${n}Rows`).join(", ")}, ${names.map((n) => `my${n}`).join(", ")}, ${names.map((n) => `$${n}`).join(", ")}];`,
    ].join("\n");
    const r = scan({ "lib/server/other-service.ts": code, "components/Box.tsx": code });
    expect(r.code, clean(r)).toBe(0);
    const all = `export const x = [${names.join(", ")}];\nexport const row = { approved_via: "autopilot", via: "autopilot" };`;
    const r2 = scan({
      "lib/server/other-service.test.ts": all, "lib/server/other-service.test.tsx": all, "components/Box.test.tsx": all, "tests/support/helper.ts": all, "tests/security/some.test.ts": all,
      "lib/ui/mocks/drafts.ts": all, "companion/src/a.mjs": all, "scripts/safety-scan/extra.mjs": all,
    });
    expect(r2.code, clean(r2)).toBe(0);
    expect(s23(r2)).toEqual([]);
  });
  it("is not fooled by a comment opener inside a string: the name after it is still seen", () => {
    expectEach([
      ["glob then name", `const g = "src/**/*.ts";\nexport const x = approveLoaded;\nconst h = "*/";`],
      ["url then name", `const u = "https://example.com/a";\nexport const x = approveLoaded;`],
    ], R.approveLoaded);
  });
});

describe("S23 c): a new file that hands itself the system actor, or forges the audit mark of the system, fails (CR-018 F2 to F4 review)", () => {
  // deliberately bad: each of these is the way a later change would start to act as the system, or to make a person's row look like the system's, without passing the tick
  const BAD: ReadonlyArray<readonly [string, string, string]> = [
    ["a new service runs its own code as the system", "lib/server/new-reply-feature.ts", `import { actAsSystemFor } from "./autopilot-tick-service";\nexport const run = (store: unknown, org: string) => actAsSystemFor(store, org, async (ctx) => ctx);`],
    ["a new service forges the audit mark", "lib/server/new-audit-helper.ts", `import { autopilotAuditStore } from "./actor";\nexport const forge = (store: unknown) => autopilotAuditStore(store);`],
    ["a new service marks a store as acting for the system", "lib/server/new-outcome-feature.ts", `import { autopilotActingStore } from "./actor";\nexport const mark = (ctx: unknown, store: unknown) => autopilotActingStore(ctx, store);`],
    ["a route runs a person's request as the system", "app/api/replies/x/route.ts", `import { actAsSystemFor } from "@/lib/server/autopilot-tick-service";\nexport const POST = async () => Response.json(await actAsSystemFor(null, "o", async () => 1));`],
    ["a screen takes the audit wrapper", "components/replies/Leak.tsx", `import { autopilotAuditStore } from "@/lib/server/actor";\nexport const Leak = () => autopilotAuditStore(null);`],
  ];
  it("each bad file fails with the rule, naming the file and the identifier, and prints no line of the file; the conforming project (which uses the three helpers in the listed files) passes", () => {
    const base = scan();
    expect(base.code, clean(base)).toBe(0);
    for (const [name, path, code] of BAD) {
      const r = scan({ [path]: code });
      expect(r.code, `${name}: ${r.out}`).toBe(1);
      const hit = r.hits.find((h) => h.file === path && h.rule === R.actor);
      expect(hit, name).toBeDefined();
      expect(hit!.detail, name).toMatch(/names (?:actAsSystemFor|autopilotActingStore|autopilotAuditStore)/);
      expect(r.out, name).not.toContain("async (ctx) => ctx");
      expect(r.out, name).not.toContain("Response.json");
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// d) approved_via = "autopilot"
// ---------------------------------------------------------------------------------------------------------------------

describe('S23 d): the value "autopilot" is written to approved_via only in the reviewed files', () => {
  it("fails for every way to give approved_via (or approvedVia, or the shared step's via) the value autopilot", () => {
    expectEach([
      ["double quotes", `export const a = { approved_via: "autopilot" };`],
      ["single quotes", `export const a = { approved_via: 'autopilot' };`],
      ["camel case", `export const a = { approvedVia: "autopilot" };`],
      ["assignment", `export const f = (x: Record<string, unknown>) => { x.approved_via = "autopilot"; };`],
      ["bracket assignment", `export const f = (x: Record<string, unknown>) => { x["approved_via"] = "autopilot"; };`],
      ["quoted key", `export const a = { "approved_via": "autopilot" };`],
      ["quoted key, single quotes", `export const a = { 'approved_via': 'autopilot' };`],
      ["ternary, first branch", `export const a = (c: boolean) => ({ approved_via: c ? "autopilot" : null });`],
      ["ternary, second branch", `export const a = (c: boolean) => ({ approved_via: c ? null : 'autopilot' });`],
      ["parenthesised ternary", `export const a = (c: boolean) => ({ approved_via: (c ? "autopilot" : null) });`],
      ["nullish default", `export const a = (c: string | null) => ({ approved_via: c ?? "autopilot" });`],
      ["or default", `export const a = (c: string | null) => ({ approved_via: c || "autopilot" });`],
      ["with as const", `export const a = { approved_via: "autopilot" as const };`],
      ["template literal", "export const a = { approved_via: `autopilot` };"],
      ["value on the next line", `export const a = {\n  approved_via:\n    "autopilot",\n};`],
      ["multi-line ternary", `export const a = (c: boolean) => ({\n  approved_via: c\n    ? "autopilot"\n    : null,\n});`],
      ["a variable of that name", `export const approved_via = "autopilot";`],
      ["after a spread", `export const a = (r: object) => ({ ...r, approved_via: "autopilot" });`],
      ["inside Object.assign", `export const a = (r: object) => Object.assign(r, { approved_via: "autopilot" });`],
      ["inside a call argument", `export const a = (r: object) => update(r, { approved_via: "autopilot", approved_at: "now" });`],
      ["the draft-facts view mapping", `export const v = (row: { approved_via?: string | null; approved_at?: string | null }) => ({ approved_via: row.approved_via === "autopilot" ? "autopilot" : row.approved_at ? "person" : null });`],
      ["the shared step's via field", `export const r = { by: null, via: "autopilot", consentConfirmed: false };`],
      ["via assignment", `export const f = (r: Record<string, unknown>) => { r.via = 'autopilot'; };`],
    ], R.via);
  });
  it("passes (positive controls) for everything that is not a write: a comparison, a type, an enum list, a comment, another property, a sentence, a ternary that only READS the property", () => {
    expectNone([
      ["comparison ===", `export const f = (r: { approved_via?: string | null }) => r.approved_via === "autopilot";`],
      ["comparison !==", `export const f = (r: { approved_via?: string | null }) => r.approved_via !== "autopilot";`],
      ["comparison ==", `export const f = (r: { approved_via?: string | null }) => r.approved_via == "autopilot";`],
      ["comparison in a filter", `export const f = (rows: Array<{ approved_via?: string | null }>) => rows.filter((d) => d.approved_via === "autopilot");`],
      ["comparison, camel case", `export const f = (r: { approvedVia?: string }) => r.approvedVia === 'autopilot';`],
      ["optional property in a type", `export interface V { approved_via?: "person" | "autopilot" | null }`],
      ["property in a type", `export interface V { approved_via: "person" | "autopilot" | null }`],
      ["literal first in a union", `export interface V { approved_via: "autopilot" | "person" | null }`],
      ["alias with one literal", `export type T = { approved_via: "autopilot" | null };`],
      ["zod enum list", `export const S = z.object({ approved_via: z.enum(["person", "autopilot"]).nullable().optional() });`],
      ["zod enum with one value", `export const E = z.enum(["autopilot"]);\nexport const S = { approved_via: E };`],
      ["line comment", `// approved_via: "autopilot" is written by the approver only\nexport const a = 1;`],
      ["block comment", `/* approved_via = 'autopilot' */\nexport const a = 1;`],
      ["doc comment", `/**\n * Who approved: approved_via: "autopilot" (the gate) or null.\n */\nexport const a = 1;`],
      ["a person's approval", `export const a = { approved_via: "person" };`],
      ["null", `export const a = { approved_via: null };`],
      ["a variable", `export const a = (v: string | null) => ({ approved_via: v });`],
      ["another property with the same value", `export const m = { mode: "autopilot", actor_kind: "autopilot", kind: 'autopilot' };`],
      ["a longer property name", `export const m = { approved_via_note: "autopilot", approvedViaX: "autopilot" };`],
      ["a sentence in a string", `export const t = 'the column approved_via: "autopilot" is written by the system only';`],
      ["a property read inside a ternary", `export const l = (r: { approved_via?: string | null }) => (r.approved_via ? r.approved_via : "autopilot");`],
      ["a conditional on a variable of that name", `export const l = (approved_via: string | null, c: boolean) => (c ? approved_via : "autopilot");`],
      ["the store mapping", `export const mapRow = (r: { approved_via?: string | null }) => ({ approved_via: r.approved_via === "autopilot" || r.approved_via === "person" ? r.approved_via : null });`],
      ["an unrelated via", `export const x = { via: "snippet" };\nexport const y = { via: "homepage" as const };\nexport const z = (r: { via?: string }) => r.via === "autopilot";`],
    ], R.via);
  });
  it("is the same rule for a person-written file in the screens: a component that builds an autopilot approval is refused, one that compares is not", () => {
    const r = scan({
      "components/approvals/Bad.tsx": `export const Bad = () => { const d = { approved_via: "autopilot" }; return <p>{d.approved_via}</p>; };`,
      "components/approvals/Good.tsx": `export const Good = ({ d }: { d: { approved_via?: string | null } }) => <p>{d.approved_via === "autopilot" ? "Approved by Autopilot" : "Approved by a person"}</p>;`,
    });
    expect(rulesOf(r, "components/approvals/Bad.tsx")).toContain(R.via);
    expect(rulesOf(r, "components/approvals/Good.tsx")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// e) the system approver file
// ---------------------------------------------------------------------------------------------------------------------

describe("S23 e): the system approver exists where there is Autopilot code, and prints nothing", () => {
  it("fails when lib/server/draft-autopilot.ts is missing while other Autopilot code exists", () => {
    const r = scan({ [APPROVER]: null });
    expect(r.code).toBe(1);
    expect(rulesOf(r, APPROVER)).toContain(R.approverMissing);
    expect(s23(r).find((h) => h.rule === R.approverMissing)!.detail).toMatch(/does not exist/);
  });
  it("fails when only the Autopilot routes, or only the actor, or only one named identifier exists without the approver file", () => {
    const projects: Array<Record<string, string>> = [
      { [TICK_ROUTE]: BASE[TICK_ROUTE] },
      { "lib/server/actor.ts": BASE["lib/server/actor.ts"] },
      { "lib/server/autopilot-core.ts": `export const a = 1;` },
      { "app/api/autopilot/status/route.ts": `export const GET = async () => Response.json({});` },
      { "lib/server/draft-service.ts": BASE["lib/server/draft-service.ts"] },
    ];
    for (const files of projects) {
      const r = run(files);
      expect(rulesOf(r, APPROVER), Object.keys(files).join()).toContain(R.approverMissing);
    }
  });
  it("fails when the approver was moved: the new file is refused by a) and the old path is reported as missing", () => {
    const r = scan({ [APPROVER]: null, "lib/server/autopilot-release.ts": BASE[APPROVER] });
    expect(rulesOf(r, "lib/server/autopilot-release.ts")).toEqual(expect.arrayContaining([R.approveLoaded]));
    expect(rulesOf(r, APPROVER)).toContain(R.approverMissing);
  });
  it("fails for every console call, and for a write to stdout or stderr, in the approver", () => {
    for (const line of ["console.log(1);", "console.warn(\"x\");", "console.error(e);", "console.info(1);", "console.debug(1);", "console[\"log\"](1);", "const c = console; c.log(1);", "process.stdout.write(\"x\");", "process.stderr.write(\"x\");"]) {
      const r = scan({ [APPROVER]: `${BASE[APPROVER]}\nexport const noisy = () => { ${line} };` });
      expect(rulesOf(r, APPROVER), line).toContain(R.approverQuiet);
    }
  });
  it("passes when the approver only mentions the word in a comment, and for a console call in any other file", () => {
    const r = scan({
      [APPROVER]: `// No console output here (console.log is not used).\n/* console.warn would leak a draft */\n${BASE[APPROVER]}`,
      "lib/server/autopilot-core.ts": `export const note = () => { console.warn("Autopilot: a step failed"); };`,
    });
    expect(r.code, clean(r)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// f) the routes
// ---------------------------------------------------------------------------------------------------------------------

describe("S23 f): the human routes never reach the system path; the Autopilot routes never approve", () => {
  const FORBIDDEN_IMPORTS = [
    `import { releaseDraftByAutopilot } from "@/lib/server/draft-autopilot";`,
    `import { autopilotContext } from "@/lib/server/actor";`,
    `import { uid } from "@/lib/server/actor.ts";`,
    `import { runAutopilotTick } from "@/lib/server/autopilot-tick-service";`,
    `import { getAutopilotSettings } from "@/lib/server/autopilot-settings-service";`,
    `import { x } from "@/lib/server/autopilot-core";`,
    `import { x } from "../../../../lib/server/actor";`,
    `import "@/lib/server/autopilot-runner";`,
    `export { x } from "@/lib/server/autopilot-store";`,
    `const m = require("@/lib/server/draft-autopilot");`,
    `const m = await import("@/lib/server/actor");`,
    `import { x } from '@/lib/server/draft-autopilot.js';`,
  ];
  it("fails for a draft route that imports the system actor, the tick, the approver or any autopilot-* module, however the path is written", () => {
    const overrides: Record<string, string> = {};
    const paths: string[] = [];
    FORBIDDEN_IMPORTS.forEach((line, i) => {
      const p = i % 2 === 0 ? `app/api/drafts/x${i}/route.ts` : `app/api/companies/[id]/drafts/x${i}/route.ts`;
      paths.push(p);
      overrides[p] = `${line}\nexport const GET = async () => Response.json({});`;
    });
    const r = scan(overrides);
    expect(r.code).toBe(1);
    paths.forEach((p, i) => expect(rulesOf(r, p), FORBIDDEN_IMPORTS[i]).toContain(R.draftRoute));
  });
  it("passes (positive controls) for a draft route with its normal imports, for text that only looks like an import, and for a route outside the draft routes", () => {
    const r = scan({
      "app/api/drafts/generate/route.ts": `import { requestDraft } from "@/lib/server/draft-service";\nimport { handle, json } from "@/lib/server/http";\nimport { requireRole } from "@/lib/server/auth";\nexport const POST = async () => Response.json({});`,
      "app/api/drafts/[id]/copy/route.ts": `// Not imported from "@/lib/server/actor" and never from "@/lib/server/draft-autopilot".\nconst s = "lib/server/actor";\nexport const POST = async () => Response.json({ s });`,
      "app/api/companies/[id]/drafts/route.ts": `import { listDrafts } from "@/lib/server/draft-service";\nexport const GET = async () => Response.json(await listDrafts());`,
      "app/api/companies/[id]/research/route.ts": `import { x } from "@/lib/server/actor";\nexport const POST = async () => Response.json({ x });`,
      "app/api/autopilot/held/route.ts": `import { listHeld } from "@/lib/server/autopilot-held-service";\nexport const GET = async () => Response.json(await listHeld());`,
      "lib/server/autopilot-held-service.ts": `export const listHeld = async () => [];`,
    });
    expect(rulesOf(r, "app/api/drafts/generate/route.ts")).toEqual([]);
    expect(rulesOf(r, "app/api/drafts/[id]/copy/route.ts")).toEqual([]);
    expect(rulesOf(r, "app/api/companies/[id]/drafts/route.ts")).toEqual([]);
    expect(rulesOf(r, "app/api/companies/[id]/research/route.ts")).not.toContain(R.draftRoute);
    expect(rulesOf(r, "app/api/autopilot/held/route.ts")).toEqual([]);
  });
  it("fails for an Autopilot route that imports the draft service or names approveDraft or approveLoaded", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["draft service import", `import { listDrafts } from "@/lib/server/draft-service";\nexport const GET = async () => Response.json(await listDrafts());`],
      ["draft service, relative", `import { listDrafts } from "../../../../lib/server/draft-service";\nexport const GET = async () => Response.json(await listDrafts());`],
      ["draft service, require", `const s = require("@/lib/server/draft-service");\nexport const GET = async () => Response.json(s);`],
      ["approveDraft", `export const POST = async (f: (a: number) => unknown) => Response.json(await approveDraft(1));\ndeclare const approveDraft: (a: number) => unknown;`],
      ["approveLoaded", `export const POST = async () => Response.json(await approveLoaded());\ndeclare const approveLoaded: () => unknown;`],
      ["approveDraft as a property", `export const POST = async (s: { approveDraft(): unknown }) => Response.json(await s.approveDraft());`],
    ];
    const overrides: Record<string, string> = {};
    const paths = cases.map((_, i) => `app/api/autopilot/probe${i}/route.ts`);
    cases.forEach(([, code], i) => { overrides[paths[i]] = code; });
    const r = scan(overrides);
    expect(r.code).toBe(1);
    cases.forEach(([name], i) => expect(rulesOf(r, paths[i]), name).toContain(R.autopilotRoute));
  });
  it("passes for the Autopilot routes of the design: settings, held, status, control, summary, tick", () => {
    const r = scan({
      "app/api/autopilot/held/route.ts": `import { listAutopilotHeld } from "@/lib/server/autopilot-held-service";\nexport const GET = async () => Response.json(await listAutopilotHeld());`,
      "app/api/autopilot/status/route.ts": `import { getAutopilotStatus } from "@/lib/server/autopilot-status-service";\nexport const GET = async () => Response.json(await getAutopilotStatus());`,
      "app/api/autopilot/control/route.ts": `import { controlAutopilot } from "@/lib/server/autopilot-settings-service";\nexport const POST = async () => Response.json(await controlAutopilot());`,
      "lib/server/autopilot-held-service.ts": `export const listAutopilotHeld = async () => [];`,
      "lib/server/autopilot-status-service.ts": `export const getAutopilotStatus = async () => ({});`,
    });
    expect(r.code, clean(r)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// g) the tick route
// ---------------------------------------------------------------------------------------------------------------------

describe("S23 g): the tick route compares the secret in constant time and reads no body and no URL", () => {
  const route = (body: string, imports = `import { runAutopilotTick } from "@/lib/server/autopilot-tick-service";`) => `${imports}\n${body}`;
  const OWN = `import { timingSafeEqual } from "node:crypto";`;
  const HELPER = `import { checkTickSecret } from "@/lib/server/autopilot-runner";`;

  it("passes for the secret check done in the route itself with timingSafeEqual", () => {
    const r = scan({ [TICK_ROUTE]: route(`export const POST = async (req: Request) => {\n  const given = Buffer.from(req.headers.get("authorization") ?? "");\n  const secret = Buffer.from(process.env.AUTOPILOT_TICK_SECRET ?? "");\n  if (given.length !== secret.length || !timingSafeEqual(given, secret)) return new Response(null, { status: 401 });\n  return Response.json(await runAutopilotTick());\n};`, `${OWN}\nimport { runAutopilotTick } from "@/lib/server/autopilot-tick-service";`) });
    expect(r.code, clean(r)).toBe(0);
  });
  it("passes for the secret check done by checkTickSecret of the runner (which uses timingSafeEqual), imported by an alias path or a relative path", () => {
    for (const imp of [HELPER, `import { checkTickSecret } from "@/lib/server/autopilot-runner.ts";`, `import { checkTickSecret } from "../../../../lib/server/autopilot-runner";`]) {
      const r = scan({ [TICK_ROUTE]: route(`export const POST = async (req: Request) => {\n  checkTickSecret(req.headers.get("authorization"));\n  return Response.json(await runAutopilotTick());\n};`, `${imp}\nimport { runAutopilotTick } from "@/lib/server/autopilot-tick-service";`) });
      expect(r.code, `${imp}: ${clean(r)}`).toBe(0);
    }
  });
  it("passes when the route reads only the Authorization header, uses NextResponse.json or Response.json, and names its parameter anything", () => {
    for (const body of [
      `export const POST = async (request: Request) => {\n  checkTickSecret(request.headers.get("authorization"));\n  return Response.json(await runAutopilotTick());\n};`,
      `import { NextResponse } from "next/server";\nexport const POST = async (r: Request) => {\n  checkTickSecret(r.headers.get("authorization"));\n  return NextResponse.json(await runAutopilotTick());\n};`,
      `export async function POST(incoming: Request) {\n  checkTickSecret(incoming.headers.get("authorization"));\n  return Response.json({ ok: true, ran: await runAutopilotTick() });\n}`,
      `export const POST = async (req: Request) => {\n  checkTickSecret(req.headers.get("authorization")); // never req.json() and never searchParams\n  return Response.json(await runAutopilotTick());\n};`,
    ]) {
      const r = scan({ [TICK_ROUTE]: route(body, `${HELPER}\nimport { runAutopilotTick } from "@/lib/server/autopilot-tick-service";`) });
      expect(r.code, `${body}: ${clean(r)}`).toBe(0);
    }
  });
  it("passes when the project has no tick route at all", () => {
    expect(scan({ [TICK_ROUTE]: null }).code).toBe(0);
  });

  it("fails when the secret is not compared with timingSafeEqual", () => {
    const cases: Array<readonly [string, Record<string, string | null>]> = [
      ["a plain comparison", { [TICK_ROUTE]: route(`export const POST = async (req: Request) => {\n  if (req.headers.get("authorization") !== "Bearer " + process.env.AUTOPILOT_TICK_SECRET) return new Response(null, { status: 401 });\n  return Response.json(await runAutopilotTick());\n};`) }],
      ["no check at all", { [TICK_ROUTE]: route(`export const POST = async () => Response.json(await runAutopilotTick());`) }],
      ["the word only in a comment", { [TICK_ROUTE]: route(`// would use timingSafeEqual\nexport const POST = async (req: Request) => {\n  if (req.headers.get("authorization") === "x") return Response.json(await runAutopilotTick());\n  return new Response(null, { status: 401 });\n};`) }],
      ["the word only in a string", { [TICK_ROUTE]: route(`export const NOTE = "timingSafeEqual";\nexport const POST = async () => Response.json(await runAutopilotTick());`) }],
      ["the helper is called but compares with ===", { [RUNNER]: BASE[RUNNER].replace("timingSafeEqual(digest(given), digest(secret))", "digest(given) === digest(secret)").replace("import { createHash, timingSafeEqual }", "import { createHash }") }],
      ["the helper only imports timingSafeEqual without calling it", { [RUNNER]: BASE[RUNNER].replace("!timingSafeEqual(digest(given), digest(secret))", "false") }],
      ["the helper is imported from another module", { [TICK_ROUTE]: route(`export const POST = async (req: Request) => {\n  checkTickSecret(req.headers.get("authorization"));\n  return Response.json(await runAutopilotTick());\n};`, `import { checkTickSecret } from "@/lib/server/some-other-module";\nimport { runAutopilotTick } from "@/lib/server/autopilot-tick-service";`), "lib/server/some-other-module.ts": `export const checkTickSecret = (a: string | null) => a === "x";` }],
      ["the runner does not define checkTickSecret", { [RUNNER]: BASE[RUNNER].replace("export function checkTickSecret", "export function somethingElse") }],
    ];
    for (const [name, overrides] of cases) {
      const r = scan(overrides);
      expect(r.code, name).toBe(1);
      expect(rulesOf(r, TICK_ROUTE), name).toContain(R.secret);
    }
  });
  it("fails when the route reads the body or the URL, in every way", () => {
    const readers = [
      "const b = await req.json();",
      "const b = await req.formData();",
      "const b = await req.text();",
      "const b = await req.arrayBuffer();",
      "const b = await req.blob();",
      "const b = req.body;",
      "const b = req.url;",
      "const b = req.nextUrl;",
      "const b = req?.json();",
      "const b = await req.clone().json();",
      "const u = new URL(req.url);",
      "const { searchParams } = new URL(\"http://x\");",
      "const org = req.nextUrl.searchParams.get(\"org\");",
      "const s = searchParams;",
    ];
    for (const read of readers) {
      const r = scan({ [TICK_ROUTE]: route(`export const POST = async (req: Request) => {\n  checkTickSecret(req.headers.get("authorization"));\n  ${read}\n  return Response.json(await runAutopilotTick());\n};`, `${HELPER}\nimport { runAutopilotTick } from "@/lib/server/autopilot-tick-service";`) });
      expect(r.code, read).toBe(1);
      expect(rulesOf(r, TICK_ROUTE), read).toContain(R.noBody);
    }
    for (const [name, param] of [["request", "request"], ["a typed parameter", "incoming: Request"], ["a NextRequest parameter", "r: NextRequest"], ["underscore", "_req"]] as const) {
      const v = param.split(":")[0];
      const r = scan({ [TICK_ROUTE]: route(`export const POST = async (${param.includes(":") ? param : `${param}: Request`}) => {\n  checkTickSecret(${v}.headers.get("authorization"));\n  const b = await ${v}.json();\n  return Response.json(await runAutopilotTick(b.org));\n};`, `${HELPER}\nimport { runAutopilotTick } from "@/lib/server/autopilot-tick-service";`) });
      expect(rulesOf(r, TICK_ROUTE), name).toContain(R.noBody);
    }
  });
  it("applies only to the tick route: another Autopilot route may read its body and URL", () => {
    const r = scan({ "app/api/autopilot/settings/route.ts": `import { saveSettings } from "@/lib/server/autopilot-settings-service";\nexport const PUT = async (req: Request) => Response.json(await saveSettings(await req.json(), new URL(req.url).searchParams));` });
    expect(r.code, clean(r)).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The messages
// ---------------------------------------------------------------------------------------------------------------------

describe("S23: a message names the rule, the file and the reason, and never prints a line of the file", () => {
  it("one violation of each rule: the output has the S23 rule id, the file path and a plain-words reason, and none of the marker text that sits on the offending line", () => {
    const files: Record<string, string> = {
      "lib/server/leak-a.ts": `export const LEAKCHECK_A = approveLoaded;`,
      "lib/server/leak-b.ts": `export const LEAKCHECK_B = releaseDraftByAutopilot;`,
      "lib/server/leak-c.ts": `export const LEAKCHECK_C = autopilotContext;`,
      "lib/server/leak-c2.ts": `export const LEAKCHECK_C2 = tickFromClaim;`,
      "lib/server/leak-c3.ts": `export const LEAKCHECK_C3 = actAsSystemFor;`,
      "lib/server/leak-c4.ts": `export const LEAKCHECK_C4 = autopilotAuditStore;`,
      "lib/server/leak-d.ts": `export const LEAKCHECK_D = { approved_via: "autopilot" };`,
      [APPROVER]: `${BASE[APPROVER]}\nexport const LEAKCHECK_E = () => console.log("LEAKCHECK_E_TEXT");`,
      "app/api/drafts/leak-f/route.ts": `import { x as LEAKCHECK_F } from "@/lib/server/actor";\nexport const GET = async () => Response.json({ LEAKCHECK_F });`,
      "app/api/autopilot/leak-f2/route.ts": `export const POST = async () => Response.json(await approveDraft("LEAKCHECK_F2"));`,
      [TICK_ROUTE]: `import { runAutopilotTick } from "@/lib/server/autopilot-tick-service";\nexport const POST = async (req: Request) => Response.json(await runAutopilotTick((await req.json()).LEAKCHECK_G));`,
    };
    const r = scan(files);
    expect(r.code).toBe(1);
    expect(r.out).not.toMatch(/LEAKCHECK/);
    const hits = s23(r);
    for (const rule of [R.approveLoaded, R.release, R.actor, R.entry, R.via, R.approverQuiet, R.draftRoute, R.autopilotRoute, R.secret, R.noBody]) {
      expect(hits.some((h) => h.rule === rule), rule).toBe(true);
    }
    for (const h of hits) {
      expect(h.rule, h.detail).toMatch(/^S23 [a-z]/i);
      expect(h.file, h.rule).toMatch(/^[\w./[\]-]+$/);
      expect(h.detail.length, h.rule).toBeGreaterThan(25);
      expect(h.detail, h.rule).not.toMatch(/\bLEAKCHECK/);
    }
    // a located finding says where, by line number, and not by quoting
    expect(hits.find((h) => h.rule === R.approveLoaded)!.detail).toMatch(/\(line \d+\)$/);
  });
  it("the failure output starts with the standard header and counts the violations", () => {
    const r = scan({ "lib/server/other.ts": `export const x = approveLoaded;` });
    expect(r.out).toMatch(/^Safety scan FAILED: \d+ violation\(s\)/);
    expect(r.hits.filter((h) => h.rule === R.approveLoaded)).toHaveLength(1);
  });
  it("reports one finding per file and rule, not one per use", () => {
    const r = scan({ "lib/server/other.ts": `export const a = approveLoaded;\nexport const b = approveLoaded;\nexport const c = approveLoaded(1);` });
    expect(r.hits.filter((h) => h.rule === R.approveLoaded && h.file === "lib/server/other.ts")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// h) the places that may write the state APPROVED are not widened
// ---------------------------------------------------------------------------------------------------------------------

describe("S23 h): the rules that keep the state APPROVED human-only stay as they are", () => {
  it("S18 still refuses an automatic-approval name in the new files (the approver and the tick service are not exempt)", () => {
    for (const path of [APPROVER, "lib/server/autopilot-tick-service.ts", "lib/server/actor.ts"]) {
      const r = scan({ [path]: `${BASE[path]}\nexport const autoApproveDraft = 1;` });
      expect(rulesOf(r, path), path).toContain("S18 no bulk or automatic approval code");
    }
  });
  it("S18 still refuses any new route whose path says approving, bulk, batch or automatic, also under app/api/autopilot", () => {
    for (const path of ["app/api/autopilot/approve/route.ts", "app/api/autopilot/held-approvals/route.ts", "app/api/autopilot/bulk/route.ts", "app/api/autopilot/auto-approve/route.ts"]) {
      const r = scan({ [path]: `export const POST = async () => Response.json({ ok: true });` });
      expect(r.code, path).toBe(1);
      expect(r.hits.some((h) => h.file === path && /^S18 /.test(h.rule)), path).toBe(true);
    }
  });
  it("S19 still refuses the state SENT in the new server files", () => {
    for (const path of [APPROVER, "lib/server/autopilot-tick-service.ts", "lib/server/actor.ts"]) {
      const r = scan({ [path]: `${BASE[path]}\nexport const s = "SENT";` });
      expect(rulesOf(r, path), path).toContain("S19 nothing moves a draft to SENT");
    }
  });
  it("tests/security/drafts-m5.test.ts keeps the MAY_APPROVE list of files that may name APPROVED or call an approve function exactly as it was (the system approver is inside it by its name, lib/server/draft-)", () => {
    // If this fails someone widened the list of files that may approve: the same review as for the S23 allow-lists applies, and this line is edited in the same change.
    const src = readFileSync(resolve(process.cwd(), "tests", "security", "drafts-m5.test.ts"), "utf8");
    expect(src).toContain(String.raw`const MAY_APPROVE = /^(lib\/contracts\/|lib\/domain\/draft-|lib\/server\/draft-|lib\/server\/(store|fake-store|supabase-store)\.ts$|app\/api\/drafts\/|app\/\(ui\)\/|components\/|lib\/ui\/)/;`);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// The real repository
// ---------------------------------------------------------------------------------------------------------------------

describe("the real repository", () => {
  it("passes the whole scan with no S23 finding, and the pass line names S23", () => {
    const r = spawnSync(process.execPath, [SCAN], { cwd: process.cwd(), encoding: "utf8" });
    const out = `${r.stdout}${r.stderr}`;
    expect(r.status, out).toBe(0);
    expect(out).not.toMatch(/\[S23 /);
    expect(out).toMatch(/Safety scan passed: \d+ files checked against rules S1–S14, S18–S20, S21, S22, S23 and S24–S28\./);
  });
  it("the files of the system approval path exist where S23 expects them", () => {
    const expected = new Set<string>();
    for (const list of Object.values(EXPECTED_ALLOWED)) for (const f of list) if (!f.endsWith("/")) expected.add(f);
    const missing = [...expected].filter((f) => {
      try {
        readFileSync(resolve(process.cwd(), f), "utf8");
        return false;
      } catch {
        return true;
      }
    });
    expect(missing).toEqual([]);
  });
});
