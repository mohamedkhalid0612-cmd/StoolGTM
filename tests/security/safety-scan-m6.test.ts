/**
 * Fixture tests for safety-scan rules S29 to S32 (Milestone 6, WS-SEC): the read-only guard, the append-only audit log, personal data in the M6 files, and what the privacy code may delete.
 * Each case writes files into a temporary project and runs scripts/safety-scan/scan.mjs there (the way tests/security/safety-scan-cr018.test.ts does). For every rule: a conforming source passes
 * (positive control), a violation fails naming the rule and the file, and the message never prints a line of the file. The last group runs the scan on this repository.
 * Privacy rule: the fixtures hold made-up words only.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCAN = resolve(process.cwd(), "scripts", "safety-scan", "scan.mjs");
const dirs: string[] = [];

interface Hit { rule: string; file: string; detail: string }
interface Result { code: number | null; out: string; hits: Hit[] }

function run(files: Record<string, string>): Result {
  const dir = mkdtempSync(join(tmpdir(), "scan-m6-"));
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
const m6 = (r: Result): Hit[] => r.hits.filter((h) => /^S(29|30|31|32) /.test(h.rule));
const rulesOf = (r: Result, file?: string): string[] => m6(r).filter((h) => !file || h.file === file).map((h) => h.rule);
const clean = (r: Result): string => (m6(r).length === 0 ? "" : r.out);

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const R = {
  entry: "S29 read-only guard at the entry point",
  wrap: "S29 write routes use handle(",
  guarded: "S29 write routes use a guarded entry point",
  audit: "S30 audit log is append-only",
  personal: "S31 no personal data in an audit row, a log line or an error (M6)",
  store: "S32 erase and retention reach the database only through a store",
  lists: "S32 suppression and client lists are never deleted by cleanup",
} as const;

// ---------------------------------------------------------------------------------------------------------------------
// S29
// ---------------------------------------------------------------------------------------------------------------------
const GOVERNANCE = { "lib/contracts/governance.ts": "export const CAP_DEFAULTS = {};\n" };
const GUARD = { "lib/server/read-only-guard.ts": `export function assertOrgWritable(readOnly: boolean): void { if (readOnly) throw new Error("ORG_READ_ONLY"); }\n` };
const AUTH_OK = { "lib/server/auth.ts": `import { assertOrgWritable } from "./read-only-guard";\nexport async function requireRole() { assertOrgWritable(false); return {}; }\nexport async function requireUser() { return requireRole(); }\n` };
const DEVICE_OK = { "lib/server/companion-auth.ts": `import { assertOrgWritable } from "./read-only-guard";\nexport async function requireDevice() { assertOrgWritable(false); return {}; }\n` };
const ROUTE_OK = `import { requireRole } from "@/lib/server/auth";\nimport { handle, json } from "@/lib/server/http";\nexport const POST = handle(async () => { await requireRole("admin"); return json({}); });\n`;

describe("S29 the read-only guard", () => {
  it("passes a project whose entry points reach ORG_READ_ONLY and whose write routes use them", () => {
    const r = run({ ...GOVERNANCE, ...GUARD, ...AUTH_OK, ...DEVICE_OK, "app/api/things/route.ts": ROUTE_OK });
    expect(clean(r)).toBe("");
  });

  it("does nothing in a project without the M6 contract (an older project has no cancelled state)", () => {
    const r = run({ "app/api/things/route.ts": `export async function POST() { return new Response("x"); }\n`, "lib/server/auth.ts": "export const x = 1;\n" });
    expect(clean(r)).toBe("");
  });

  it("fails when the person entry point never reaches ORG_READ_ONLY, naming the file", () => {
    const r = run({ ...GOVERNANCE, "lib/server/auth.ts": `export async function requireRole() { return {}; }\n`, ...DEVICE_OK, ...GUARD });
    expect(rulesOf(r, "lib/server/auth.ts")).toContain(R.entry);
    expect(r.out).not.toContain("requireRole() {");
  });

  it("fails when the device entry point is not guarded", () => {
    const r = run({ ...GOVERNANCE, ...GUARD, ...AUTH_OK, "lib/server/companion-auth.ts": `export async function requireDevice() { return {}; }\n` });
    expect(rulesOf(r, "lib/server/companion-auth.ts")).toContain(R.entry);
  });

  it("fails a write route that is not wrapped by handle(", () => {
    const r = run({ ...GOVERNANCE, ...GUARD, ...AUTH_OK, ...DEVICE_OK, "app/api/things/route.ts": `import { requireRole } from "@/lib/server/auth";\nexport async function POST() { await requireRole("admin"); return new Response("x"); }\n` });
    expect(rulesOf(r, "app/api/things/route.ts")).toContain(R.wrap);
  });

  it("fails a write route that calls no guarded entry point", () => {
    const r = run({ ...GOVERNANCE, ...GUARD, ...AUTH_OK, ...DEVICE_OK, "app/api/things/route.ts": `import { handle, json } from "@/lib/server/http";\nexport const DELETE = handle(async () => json({}));\n` });
    expect(rulesOf(r, "app/api/things/route.ts")).toContain(R.guarded);
  });

  it("lets a read route be unguarded and a listed route (the tick) skip the entry points", () => {
    const r = run({
      ...GOVERNANCE, ...GUARD, ...AUTH_OK, ...DEVICE_OK,
      "app/api/things/route.ts": `import { handle, json } from "@/lib/server/http";\nexport const GET = handle(async () => json({}));\n`,
      "app/api/autopilot/tick/route.ts": `import { handle, json } from "@/lib/server/http";\nexport const POST = handle(async () => json({}));\n`,
    });
    expect(clean(r)).toBe("");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// S30
// ---------------------------------------------------------------------------------------------------------------------
describe("S30 the audit log is append-only", () => {
  it("passes inserts and reads of audit_events", () => {
    const r = run({
      "lib/server/audit-x.ts": `export const a = (db: any) => db.from("audit_events").insert({ action: "X" });\nexport const b = (db: any) => db.from("audit_events").select("id");\n`,
      "supabase/migrations/20261218000000_x.sql": `grant select, insert on public.audit_events to service_role;\n`,
    });
    expect(clean(r)).toBe("");
  });

  it.each([
    ["an update chain", `export const a = (db: any) => db.from("audit_events").update({ action: "Y" }).eq("id", 1);\n`],
    ["a delete chain", `export const a = (db: any) => db.from("audit_events")\n  .delete()\n  .eq("id", 1);\n`],
    ["an upsert chain", `export const a = (db: any) => db.from("audit_events").upsert({ id: 1 });\n`],
    ["a raw update", "export const a = 'update public.audit_events set action = 1';\n"],
    ["a raw delete", "export const a = 'delete from audit_events where id = 1';\n"],
    ["a PATCH request", `export const a = (h: any) => h.service("PATCH", "/audit_events?id=eq.1", {});\n`],
    ["a DELETE request", `export const a = (h: any) => h.service("DELETE", "/audit_events?id=eq.1");\n`],
  ])("fails %s in code", (_label, code) => {
    const r = run({ "lib/server/some-service.ts": code });
    expect(rulesOf(r, "lib/server/some-service.ts")).toContain(R.audit);
  });

  it("does not read test files (a test may try an update to prove the database refuses it)", () => {
    const r = run({ "tests/security/x.test.ts": `export const a = (h: any) => h.service("PATCH", "/audit_events?id=eq.1", {});\n` });
    expect(clean(r)).toBe("");
  });

  it.each([
    ["an update", "update public.audit_events set action = 'x';"],
    ["a delete", "delete from public.audit_events where id = 1;"],
    ["a truncate", "truncate table public.audit_events;"],
    ["a grant of update", "grant update on public.audit_events to service_role;"],
    ["a grant of all", "grant all on public.audit_events to authenticated;"],
    ["a disabled trigger", "alter table public.audit_events disable trigger audit_events_no_update_delete;"],
    ["a dropped trigger never created again", "drop trigger if exists audit_events_no_update_delete on public.audit_events;"],
  ])("fails %s in a migration", (_label, sql) => {
    const r = run({ "supabase/migrations/20261218000000_x.sql": `${sql}\n` });
    expect(rulesOf(r, "supabase/migrations/20261218000000_x.sql")).toContain(R.audit);
  });

  it("allows a trigger that is dropped and created again in the same file (the idempotent pattern)", () => {
    const r = run({ "supabase/migrations/20261218000000_x.sql": `drop trigger if exists t on public.audit_events;\ncreate trigger t before update or delete on public.audit_events for each row execute function f();\nrevoke update, delete, truncate on public.audit_events from service_role;\n` });
    expect(rulesOf(r)).not.toContain(R.audit);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// S31
// ---------------------------------------------------------------------------------------------------------------------
describe("S31 no personal data in an audit row, a log line or an error (M6 files)", () => {
  it("passes ids, fixed words and counts", () => {
    const r = run({
      "lib/server/privacy-service.ts": `export async function erase(store: any, orgId: string, contactId: string, rows: unknown[]) {\n  await store.audit({ orgId, action: "CONTACT_ERASED", targetType: "contact", targetId: contactId, details: { tasks: rows.length } });\n  throw new Error("Contact not found (name unknown)");\n}\n`,
    });
    expect(clean(r)).toBe("");
  });

  it.each([
    ["a name in an audit row", `store.audit({ orgId, action: "X", details: { name: c.name } });`],
    ["an email in an audit row", `store.audit({ orgId, action: "X", details: { email } });`],
    ["a headline in a log line", `console.warn("erase failed", headline);`],
    ["a text in an error", `throw new ApiError("CONFLICT", text);`],
    ["a profile link in an error", `throw new Error(\`bad \${profile_url}\`);`],
  ])("fails %s", (_label, line) => {
    const r = run({ "lib/server/retention-service.ts": `export async function f(store: any, orgId: string, c: any, email: string, headline: string, text: string, profile_url: string) {\n  ${line}\n}\n` });
    expect(rulesOf(r, "lib/server/retention-service.ts")).toContain(R.personal);
    expect(r.out).not.toContain("c.name");
  });

  it("does not read a file outside the M6 list (S24 covers the reply and companion files)", () => {
    const r = run({ "lib/server/other-service.ts": `export const f = (store: any, name: string) => store.audit({ details: { name } });\n` });
    expect(rulesOf(r)).not.toContain(R.personal);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// S32
// ---------------------------------------------------------------------------------------------------------------------
describe("S32 what the privacy code may delete", () => {
  it("passes a service that deletes only through a store port", () => {
    const r = run({
      "lib/server/retention-service.ts": `export async function runRetention(store: { removeOldFindings(orgId: string, n: number): Promise<number> }, orgId: string) { return store.removeOldFindings(orgId, 100); }\n`,
      "app/api/privacy/retention/route.ts": `import { handle, json } from "@/lib/server/http";\nexport const POST = handle(async () => json({}));\n`,
    });
    expect(clean(r)).toBe("");
  });

  it.each([
    ["a Supabase import", `import { createClient } from "@supabase/supabase-js";\nexport const x = createClient;\n`],
    ["a .from( call", `export const f = (db: any) => db.from("findings").select("id");\n`],
    ["a .delete( call", `export const f = (m: Map<string, number>) => m.delete("a");\n`],
    ["a DELETE method string", `export const m = "DELETE";\n`],
  ])("fails %s in the retention service", (_label, code) => {
    const r = run({ "lib/server/retention-service.ts": code });
    expect(rulesOf(r, "lib/server/retention-service.ts")).toContain(R.store);
  });

  it("fails an erase route that reaches the database itself", () => {
    const r = run({ "app/api/privacy/erase-contact/route.ts": `export const POST = async (db: any) => db.rpc("x");\n` });
    expect(rulesOf(r, "app/api/privacy/erase-contact/route.ts")).toContain(R.store);
  });

  it("fails code of a privacy store that deletes the suppression list or the client list", () => {
    const r = run({
      "lib/server/privacy-store.ts": `export const a = (db: any, orgId: string) => db.from("suppression_entries").delete().eq("org_id", orgId);\n`,
      "lib/server/retention-store.ts": `export const b = (db: any, orgId: string) => db.from("client_entries")\n  .delete().eq("org_id", orgId);\n`,
    });
    expect(rulesOf(r, "lib/server/privacy-store.ts")).toContain(R.lists);
    expect(rulesOf(r, "lib/server/retention-store.ts")).toContain(R.lists);
  });

  it("allows reading and inserting the suppression list in a privacy store (objection adds to it)", () => {
    const r = run({ "lib/server/privacy-store.ts": `export const a = (db: any, orgId: string) => db.from("suppression_entries").insert({ org_id: orgId });\nexport const b = (db: any) => db.from("suppression_entries").select("id");\n` });
    expect(rulesOf(r)).not.toContain(R.lists);
  });

  it("fails an M6 migration that deletes from the suppression or client list without the reviewed marker, and accepts it with the marker", () => {
    const bad = run({ "supabase/migrations/20261218030000_be_m6_privacy.sql": `delete from public.suppression_entries where org_id = '00000000-0000-0000-0000-000000000000';\n` });
    expect(rulesOf(bad, "supabase/migrations/20261218030000_be_m6_privacy.sql")).toContain(R.lists);
    const bad2 = run({ "supabase/migrations/20261218030000_be_m6_privacy.sql": `delete from client_entries where true;\n` });
    expect(rulesOf(bad2)).toContain(R.lists);
    const ok = run({ "supabase/migrations/20261218030000_be_m6_privacy.sql": `-- m6-org-deletion-reviewed\ndelete from public.client_entries where org_id = '00000000-0000-0000-0000-000000000000';\n` });
    expect(rulesOf(ok)).not.toContain(R.lists);
  });

  it("does not read a migration outside the M6 range for this rule", () => {
    const r = run({ "supabase/migrations/20261101000000_old.sql": `delete from public.client_entries where true;\n` });
    expect(rulesOf(r)).not.toContain(R.lists);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// This repository
// ---------------------------------------------------------------------------------------------------------------------
describe("this repository", () => {
  it("passes S29 to S32 (a failure here is the work of whoever changed the named file, and it is reported, never hidden)", () => {
    const r = spawnSync(process.execPath, [SCAN], { cwd: process.cwd(), encoding: "utf8" });
    const out = `${r.stdout}${r.stderr}`;
    const lines = out.split(/\r?\n/).filter((l) => /^ {2}\[S(29|30|31|32) /.test(l));
    expect(lines.join("\n")).toBe("");
  });

  it("names the new rules in its summary line", () => {
    const r = spawnSync(process.execPath, [SCAN], { cwd: process.cwd(), encoding: "utf8" });
    expect(`${r.stdout}${r.stderr}`).toContain("Milestone 6 rules S29–S32");
  });
});
