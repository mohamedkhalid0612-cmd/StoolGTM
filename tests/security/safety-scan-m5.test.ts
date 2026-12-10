/**
 * Fixture tests for the M5 safety-scan rules (WS-SEC): S18 (no send route, no bulk or automatic approval, approve only per draft), S19 (nothing that can change a
 * draft names the state SENT) and S20 (lib/ai is a pure seam). Each case writes files into a temporary project and runs scripts/safety-scan/scan.mjs there.
 * Negative cases must fail naming the rule; the positive cases are the shapes the real code is expected to have, so a clean pass proves the rules do not
 * block the planned work. (S15 to S17 are the PRD's own fixture scenarios, which is why these rules start at S18.)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

function scanFiles(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "scan-m5-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  const r = spawnSync(process.execPath, [SCAN], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}
const scanFile = (path: string, content = "export const x = 1;") => scanFiles({ [path]: content });

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const ROUTE = `export async function POST() { return Response.json({ ok: true }); }`;

describe("S18 (M5): no send route, no bulk or automatic approval, approve only per draft", () => {
  it("fails for a send route, whatever it is called and whether or not it mentions the F1 switch", () => {
    for (const path of ["app/api/drafts/send/route.ts", "app/api/drafts/[id]/send/route.ts", "app/api/send/route.ts", "app/api/drafts/export-and-send/route.ts"]) {
      const r = scanFile(path, `// SEND_AFTER_APPROVAL_ENABLED is mentioned here on purpose\n${ROUTE}`);
      expect(r.code, path).toBe(1);
      expect(r.out, path).toContain("S18 no send route in M5");
    }
  });
  it("fails for a bulk, batch, mass, approve-all or automatic approval route", () => {
    for (const path of ["app/api/drafts/bulk-approve/route.ts", "app/api/drafts/approve-all/route.ts", "app/api/drafts/batch/route.ts", "app/api/drafts/auto-approve/route.ts", "app/api/drafts/mass/route.ts", "app/api/drafts/[id]/approve-many/route.ts", "app/api/drafts/bulk/route.ts"]) {
      const r = scanFile(path, ROUTE);
      expect(r.code, path).toBe(1);
      expect(r.out, path).toContain("S18 no bulk or automatic approval route");
    }
  });
  it("fails when approving is mentioned anywhere but app/api/drafts/[id]/approve", () => {
    for (const path of ["app/api/drafts/approve/route.ts", "app/api/offers/[id]/approve/route.ts", "app/api/approvals/route.ts", "app/api/drafts/[id]/approved/route.ts"]) {
      const r = scanFile(path, ROUTE);
      expect(r.code, path).toBe(1);
      expect(r.out, path).toContain("S18 approve only per draft");
    }
  });
  it("fails when the approve route reads a list of drafts", () => {
    for (const body of [`const { draft_ids } = await req.json();`, `const body = { draft_ids: [] };`, `const ids = []; `, `const x = { ids: [1] }`]) {
      const r = scanFile("app/api/drafts/[id]/approve/route.ts", `${ROUTE}\n${body}`);
      expect(r.code, body).toBe(1);
      expect(r.out).toContain("S18 approve only per draft");
    }
  });
  it("fails for code that approves many drafts or approves by itself, in any code file", () => {
    for (const [path, code] of [
      ["lib/server/draft-service.ts", `export async function approveAll(ids: string[]) {}`],
      ["lib/server/draft-service.ts", `export const approveMany = () => 1;`],
      ["lib/domain/draft-states.ts", `export function approveDrafts() {}`],
      ["components/approvals/Queue.tsx", `const approveSelected = () => 1; export default approveSelected;`],
      ["lib/server/jobs.ts", `export function bulkApproveNightly() {}`],
      ["supabase/functions/cron/index.ts", `const autoApprove = true;`],
      ["lib/ui/x.ts", `export const batchApprove = 1;`],
    ] as const) {
      const r = scanFile(path, code);
      expect(r.code, `${path}: ${code}`).toBe(1);
      expect(r.out).toContain("S18 no bulk or automatic approval code");
    }
  });
  it("passes for the planned routes, the per-draft approve route that takes only the path id, and the words in comments or strings", () => {
    const r = scanFiles({
      "app/api/drafts/queue/route.ts": `export async function GET() { return Response.json({}); }`,
      "app/api/drafts/generate/route.ts": ROUTE,
      "app/api/drafts/generate/[taskId]/route.ts": `export async function GET() { return Response.json({}); }`,
      "app/api/drafts/export/route.ts": `export async function POST(req: Request) { const { draft_ids } = await req.json(); return Response.json({ draft_ids }); }`,
      "app/api/drafts/[id]/route.ts": `export async function GET() { return Response.json({}); }\nexport async function PUT() { return Response.json({}); }`,
      "app/api/drafts/[id]/approve/route.ts": `export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) { const { id } = await ctx.params; const { consent_confirmed } = await req.json(); return Response.json({ id, consent_confirmed }); }`,
      "app/api/drafts/[id]/reject/route.ts": ROUTE,
      "app/api/drafts/[id]/revoke/route.ts": ROUTE,
      "app/api/drafts/[id]/copy/route.ts": ROUTE,
      "app/api/companies/[id]/drafts/route.ts": `export async function GET() { return Response.json({}); }`,
      "lib/server/draft-service.ts": `// there is no approveAll and no autoApprove: a person approves one draft at a time\nexport const note = "no bulk approve";`,
    });
    expect(r.out).toContain("Safety scan passed");
    expect(r.code).toBe(0);
  });
  it("does not look at test files", () => {
    expect(scanFile("app/api/drafts/[id]/approve/route.test.ts", `const ids = [];`).code).toBe(0);
    expect(scanFile("lib/server/draft-service.test.ts", `function approveAll() {}`).code).toBe(0);
  });
});

describe("S19 (M5): no code that can change a draft names the state SENT", () => {
  it("fails in routes, server and domain code, the AI library, research code, Edge Functions and scripts", () => {
    for (const [path, code] of [
      ["lib/server/draft-service.ts", `const next = "SENT";`],
      ["lib/domain/draft-states.ts", `export const TERMINAL = ["REJECTED", 'SENT'];`],
      ["app/api/drafts/[id]/copy/route.ts", "const s = `SENT`;"],
      ["lib/ai/draft.ts", `const state = "SENT";`],
      ["lib/research/x.ts", `if (s === "SENT") {}`],
      ["supabase/functions/cron/index.ts", `update({ state: "SENT" })`],
      ["scripts/tools.mjs", `export const S = "SENT";`],
    ] as const) {
      const r = scanFile(path, code);
      expect(r.code, `${path}: ${code}`).toBe(1);
      expect(r.out).toContain("S19 nothing moves a draft to SENT");
    }
  });
  it("passes in the contract, in a screen's status label, in a comment, in a longer word, and in a test file", () => {
    const r = scanFiles({
      "lib/contracts/status.ts": `export const DraftState = ["DRAFT_READY", "SENT"] as const;`,
      "components/ui/StatusBadge.tsx": `export const labels = { SENT: { label: "Sent" } }; export const s = "SENT";`,
      "lib/server/draft-service.ts": `// "SENT" is never written here\nexport const sentence = "SENTENCE"; export const a = "CONSENT_GATE_SHOWN";`,
      "lib/server/draft-service.test.ts": `expect(state).not.toBe("SENT");`,
      "tests/x.ts": `export const s = "SENT";`,
    });
    expect(r.out).toContain("Safety scan passed");
    expect(r.code).toBe(0);
  });
});

describe("S20 (M5): lib/ai imports no server code, no app code, no draft domain module and no database client", () => {
  const bad: [string, string][] = [
    ["the server store", `import { store } from "@/lib/server/store";`],
    ["a relative server import", `import { x } from "../server/store";`],
    ["a deeper relative server import", `import { x } from "../../server/auth";`],
    ["the app folder", `import { y } from "@/app/api/x";`],
    ["a relative app import", `import { y } from "../../app/api/x/route";`],
    ["a draft domain module", `import { validate } from "@/lib/domain/draft-validator";`],
    ["the Supabase client", `import { createClient } from "@supabase/supabase-js";`],
    ["the Supabase ssr client", `import { createServerClient } from "@supabase/ssr";`],
    ["a dynamic import", `const m = await import("@/lib/server/store");`],
    ["require", `const m = require("../server/store");`],
    ["a re-export", `export { store } from "../server/store";`],
  ];
  for (const [name, code] of bad) {
    it(`fails for ${name}`, () => {
      const r = scanFile("lib/ai/draft.ts", code);
      expect(r.code, code).toBe(1);
      expect(r.out).toContain("S20 lib/ai imports no server code");
    });
  }
  it("does not look outside lib/ai, at test files, or at a word in a comment", () => {
    expect(scanFile("lib/server/store.ts", `import { x } from "@supabase/supabase-js";`).code).toBe(0);
    expect(scanFile("lib/ai/draft.test.ts", `import { store } from "@/lib/server/store";`).code).toBe(0);
    expect(scanFile("lib/ai/draft.ts", `// never import from "../server/store" or "@supabase/supabase-js" here\nexport const x = 1;`).code).toBe(0);
  });
  it("passes for the imports the draft module is expected to have: the contracts, the injection detector, the client and prompts helpers, zod and the Anthropic SDK", () => {
    const r = scanFile(
      "lib/ai/draft.ts",
      `import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { DraftJobInput } from "../contracts/draft";
import { detectInjection } from "../research/injection";
import { AI_MODEL } from "./client";
import { DATA_BLOCK_TAG } from "./prompts";
import { citableFacts } from "@/lib/research/scoring";
export const x = [Anthropic, z, DraftJobInput, detectInjection, AI_MODEL, DATA_BLOCK_TAG, citableFacts];`,
    );
    expect(r.out).toContain("Safety scan passed");
    expect(r.code).toBe(0);
  });
});

describe("the scan still names every rule it enforces", () => {
  it("prints S1 to S14 and S18 to S20 on a pass", () => {
    const r = scanFile("lib/x.ts");
    expect(r.out).toContain("S1–S14");
    expect(r.out).toContain("S18–S20");
  });
});
