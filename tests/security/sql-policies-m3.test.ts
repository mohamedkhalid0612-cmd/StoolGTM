/**
 * Offline SQL review tests (WS-SEC M3): the migration text must match the "who writes what" rule in
 * lib/contracts/run.ts and project-docs/security/rls-matrix.md. No database needed.
 * Live proof: tests/security/rls-m3.test.ts. Requirements: NFR-SEC-1/2/3, FR-RES-1..3, FR-LOG-2, FR-DUP-5, NFR-REL-2.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { M3_QUEUE_FUNCTIONS, M3_TABLES, createdTables, hasExplicitGrant, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const migrations = readMigrations();
const secM3 = migrations.filter((m) => /_sec_m3_/.test(m.name));
const file = (part: string) => secM3.find((m) => m.name.includes(part))!.sql;
const policiesSql = file("rls_policies");
const grants = stripSqlComments(file("_grants"));
const guard = stripSqlComments(file("consistency_guard"));
const m3Policies = parsePolicies(policiesSql);
const m1Policies = parsePolicies(migrations.find((m) => m.name.includes("sec_m1_rls_policies"))!.sql);
const allM3Policies = [...m3Policies, ...m1Policies.filter((p) => p.table === "usage_counters")];

describe("sec M3 migrations: files", () => {
  it("use the WS-SEC block 20261126030000-20261126039999, policies before grants before guard", () => {
    // Three WS-SEC migrations plus the coordinator's follow-up that moves pg_net to the extensions schema (20261126030300, owner approved 2026-11-25).
    expect(secM3.length).toBe(4);
    for (const m of secM3) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261126030000);
      expect(ts).toBeLessThanOrEqual(20261126039999);
    }
    expect(secM3.map((m) => m.name)).toEqual([...secM3.map((m) => m.name)].sort());
  });
  it("create no tables (the schema is WS-BE's) and never disable RLS", () => {
    expect(createdTables(secM3.map((m) => m.sql).join("\n;\n"))).toEqual([]);
    for (const m of secM3) expect(stripSqlComments(m.sql)).not.toMatch(/disable\s+row\s+level\s+security/i);
  });
  it("name no anon or public role anywhere except in revokes", () => {
    for (const m of secM3) {
      const sql = stripSqlComments(m.sql).replace(/revoke[^;]*;/gi, "");
      expect(sql).not.toMatch(/\bto\s+(anon|public)\b/i);
    }
  });
  it("sort after the WS-BE and WS-AI M3 migrations they depend on", () => {
    for (const m of migrations.filter((x) => /_(be|ai)_m3_/.test(x.name))) expect(m.name < secM3[0].name, m.name).toBe(true);
  });
});

describe("M3 policies: users read, the server writes (ERR-CO-025)", () => {
  it("every M3 table has a select policy (usage_counters from sec M1)", () => {
    for (const t of M3_TABLES) expect(allM3Policies.filter((p) => p.table === t && p.command === "select").length, t).toBe(1);
  });
  it("there is NO insert, update, delete or all policy on any M3 table anywhere in the migrations", () => {
    const every = migrations.flatMap((m) => parsePolicies(m.sql));
    for (const t of M3_TABLES) {
      expect(every.filter((p) => p.table === t && p.command !== "select").map((p) => `${p.name}:${p.command}`), t).toEqual([]);
    }
  });
  it("are 'to authenticated' only, never always-true, scoped by private.current_org_id() with no role test", () => {
    for (const p of allM3Policies) {
      expect(p.roles, p.name).toEqual(["authenticated"]);
      expect(p.statement, p.name).not.toMatch(/\b(using|with check) \(\s*(true|1\s*=\s*1)\s*\)/i);
      expect(p.using, p.name).toMatch(/^org_id = \(select private\.current_org_id\(\)\)$/);
    }
  });
  it("sec M3 adds the three policies it owns and does not duplicate usage_counters", () => {
    expect(m3Policies.map((p) => p.table).sort()).toEqual(["findings", "research_runs", "run_log_entries"]);
    expect(policiesSql).not.toMatch(/on public\.usage_counters/i);
  });
  it("policies are idempotent (drop policy if exists before each create)", () => {
    for (const p of m3Policies) expect(stripSqlComments(policiesSql)).toMatch(new RegExp(`drop policy if exists ${p.name} on public\\.${p.table}`, "i"));
  });
});

describe("M3 grants (ERR-CO-009)", () => {
  it("every M3 table has an explicit grant in a sec M3 migration", () => {
    for (const t of M3_TABLES) expect(hasExplicitGrant(file("_grants"), t), t).toBe(true);
  });
  it("revokes everything from anon and authenticated first", () => {
    expect(grants).toMatch(/revoke all on[\s\S]*?public\.usage_counters\s+from anon, authenticated/i);
    for (const t of M3_TABLES) expect(grants.match(/revoke all on([\s\S]*?)from anon, authenticated/i)![1], t).toContain(`public.${t}`);
  });
  it("gives anon nothing", () => {
    expect(grants.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\banon\b/i);
  });
  it("authenticated gets SELECT only on the four tables: no insert, update, delete, truncate, references or trigger", () => {
    const toAuth = [...grants.matchAll(/grant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+authenticated/gi)];
    expect(toAuth.length).toBe(1);
    expect(toAuth[0][1].trim().toLowerCase()).toBe("select");
    for (const t of M3_TABLES) expect(toAuth[0][2]).toContain(`public.${t}`);
  });
  it("service_role has explicit access (select, insert, update, delete; never truncate) and sequence usage", () => {
    expect(grants).toMatch(/grant select, insert, update, delete on[\s\S]*?public\.usage_counters\s+to service_role/i);
    expect(grants).not.toMatch(/truncate/i);
    expect(grants).toMatch(/grant usage, select on all sequences in schema public to service_role/i);
  });
});

describe("M3 consistency guard (server writes cannot cross organizations)", () => {
  it("is a SECURITY DEFINER trigger function with a fixed search_path, locked to API roles", () => {
    expect(guard).toMatch(/security definer/i);
    expect(guard).toMatch(/set search_path = ''/i);
    expect(guard).toMatch(/revoke all on function private\.m3_check_org_consistency\(\) from public, anon, authenticated/i);
  });
  it("covers research_runs, run_log_entries and findings on insert (and relevant updates)", () => {
    for (const t of ["research_runs", "run_log_entries", "findings"]) {
      expect(guard, t).toMatch(new RegExp(`create trigger ${t}_org_consistency\\s+before insert or update[\\s\\S]*?on public\\.${t}`, "i"));
      expect(guard, t).toMatch(new RegExp(`drop trigger if exists ${t}_org_consistency on public\\.${t}`, "i"));
    }
  });
  it("compares organizations (and, for findings, company) and caps the size of a run-log line (FR-LOG-5 backstop)", () => {
    expect(guard).toContain("research_runs.org_id must equal the organization of the company");
    expect(guard).toContain("run_log_entries.org_id must equal the organization of the run");
    expect(guard).toContain("findings.run_id must belong to the same organization and company");
    expect(guard).toMatch(/length\(new\.event\) > 100/);
    expect(guard).toMatch(/length\(coalesce\(new\.url, ''\)\) > 2000/);
    expect(guard).toMatch(/length\(new\.details::text\) > 4000/);
  });
});

describe("M0 schema constraints the database tests rely on (FR-DUP-5, NFR-REL-2, FR-RES-6, FR-PRV-2)", () => {
  const m0 = stripSqlComments(migrations.find((m) => m.name.includes("be_m0_schema_draft"))!.sql);
  it("keeps the one-active-run partial unique index", () => {
    expect(m0).toMatch(/create unique index research_runs_one_active on public\.research_runs \(company_id\) where status in \('QUEUED', 'RESEARCHING'\)/);
  });
  it("keeps attempts 0..3 and pages_fetched 0..10", () => {
    expect(m0).toMatch(/pages_fetched integer not null default 0 check \(pages_fetched between 0 and 10\)/);
    expect(m0).toMatch(/attempts integer not null default 0 check \(attempts between 0 and 3\)/);
  });
  it("keeps the verified-finding provenance constraint and the 300-character snippet cap", () => {
    expect(m0).toMatch(/constraint verified_has_provenance check \(label <> 'VERIFIED_SOURCE' or \(source_url is not null and retrieved_at is not null and snippet is not null\)\)/);
    expect(m0).toMatch(/snippet text check \(snippet is null or length\(snippet\) <= 300\)/);
  });
});

// ---------- Review of the WS-AI queue migration and Edge Function (run when the files exist in the tree) ----------
const aiFile = migrations.find((m) => /_ai_m3_/.test(m.name));
describe.skipIf(!aiFile)("review: WS-AI research queue migration (service role only; NFR-SEC-1)", () => {
  const sql = stripSqlComments(aiFile?.sql ?? "");
  const stmts = sql.split(";").map((s) => s.replace(/\s+/g, " ").trim());
  it("every queue function is SECURITY DEFINER with a pinned empty search_path, so it cannot be hijacked", () => {
    for (const fn of M3_QUEUE_FUNCTIONS) {
      const re = new RegExp(`create or replace function public\\.${fn}\\(`, "i");
      const body = sql.split(/create or replace function/i).find((b) => new RegExp(`^\\s*public\\.${fn}\\(`, "i").test(b));
      expect(re.test(sql), `${fn} defined`).toBe(true);
      expect(body, fn).toMatch(/security definer/i);
      expect(body, fn).toMatch(/set search_path = ''/i);
    }
  });
  it("every queue function is revoked from public, anon and authenticated", () => {
    for (const fn of M3_QUEUE_FUNCTIONS) {
      expect(stmts.some((s) => new RegExp(`^revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated$`, "i").test(s)), fn).toBe(true);
    }
  });
  it("EXECUTE is granted to service_role only, and the wake function to nobody", () => {
    const grantsFn = stmts.filter((s) => /^grant\s+execute\b/i.test(s));
    for (const g of grantsFn) {
      expect(g, g).toMatch(/\bto service_role$/i);
      expect(g.replace(/^.*?\bto\b/i, "to"), g).not.toMatch(/\b(anon|authenticated|public)\b/i);
    }
    expect(grantsFn.some((g) => /research_wake_worker/.test(g))).toBe(false);
    for (const fn of M3_QUEUE_FUNCTIONS.filter((f) => f !== "research_wake_worker")) expect(grantsFn.some((g) => g.includes(fn)), fn).toBe(true);
  });
  it("closes the pgmq schema to anon and authenticated", () => {
    expect(sql).toMatch(/revoke all on all tables in schema pgmq from/i);
    expect(sql).toMatch(/revoke usage on schema pgmq from/i);
    for (const role of ["anon", "authenticated"]) expect(sql).toContain(`rolname = '${role}'`);
  });
  it("the queue message carries only the run id (no page text, no secrets)", () => {
    expect(sql).toMatch(/pgmq\.send\('research_jobs', jsonb_build_object\('run_id', p_run_id\)\)/);
  });
  it("the cron job only calls the wake function; the URL and secret come from the Vault, never from the file", () => {
    const sched = [...sql.matchAll(/cron\.schedule\([^$]*\$(\w*)\$([\s\S]*?)\$\1\$/gi)].map((m) => m[2].trim());
    expect(sched.length).toBeGreaterThan(0);
    for (const s of sched) expect(s).toMatch(/^select public\.research_wake_worker\(\);?$/);
    expect(sql).toMatch(/vault\.decrypted_secrets/);
    expect(sql).not.toMatch(/https?:\/\/[a-z0-9-]+\.supabase\.co/i);
    expect(sql).not.toMatch(/['"]x-worker-secret['"]\s*,\s*'[^']+'/i);
  });
  it("net.http_post is used only inside the wake function, with a short timeout", () => {
    const uses = [...sql.matchAll(/net\.http_post/g)].length;
    expect(uses).toBe(1);
    expect(sql).toMatch(/timeout_milliseconds := \d{3,5}/);
  });
  it("never grants anything to anon or public and never changes RLS or roles", () => {
    expect(sql.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public)\b/i);
    expect(sql).not.toMatch(/alter\s+role|bypassrls|create\s+role|superuser/i);
  });
});

const fnDir = join(process.cwd(), "supabase", "functions");
function functionFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? functionFiles(join(dir, e.name)) : /\.(ts|js|mjs)$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));
}
const fnFiles = functionFiles(fnDir);
describe.skipIf(fnFiles.length === 0)("review: Edge Function code (secrets, service role, wake secret; NFR-SEC-1)", () => {
  const code = fnFiles.map((f) => ({ f, text: readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[\s;,{(])\/\/[^\n]*/gm, "$1") }));
  const all = code.map((c) => c.text).join("\n");
  it("reads every key from the function environment, never a literal, and never a NEXT_PUBLIC variable", () => {
    expect(all).not.toMatch(/NEXT_PUBLIC_/);
    expect(all).not.toMatch(/(sb_secret_|eyJhbGci|sk-ant-|\bfc-[A-Za-z0-9]{20})/);
    if (/SERVICE_ROLE|SUPABASE_SECRET_KEY/.test(all)) expect(all).toMatch(/Deno\.env\.get\(\s*["'](SUPABASE_SERVICE_ROLE_KEY|SUPABASE_SECRET_KEY)["']\s*\)/);
  });
  it("authenticates the caller with the worker secret and answers 401 or 403 without it", () => {
    expect(all).toMatch(/RESEARCH_WORKER_SECRET/);
    expect(all).toMatch(/x-worker-secret/i);
    expect(all).toMatch(/\b(401|403)\b/);
  });
  it("never logs or returns a secret, key, token or the Authorization header", () => {
    for (const m of all.matchAll(/console\.\w+\s*\(/g)) {
      let depth = 0;
      let i = m.index! + m[0].length - 1;
      const start = i;
      for (; i < all.length; i++) {
        if (all[i] === "(") depth++;
        if (all[i] === ")" && --depth === 0) break;
      }
      expect(all.slice(start, i), "console call").not.toMatch(/secret|service_role|serviceKey|apikey|api_key|token|authorization|Deno\.env/i);
    }
    for (const m of all.matchAll(/new Response\(([^)]*)\)/g)) expect(m[1], "response body").not.toMatch(/Deno\.env|secret|service/i);
  });
  it("sends no wildcard CORS header (this endpoint is called by the database, not by a browser)", () => {
    expect(all).not.toMatch(/Access-Control-Allow-Origin["']?\s*[:,]\s*["']\*/i);
  });
});

describe("rls-matrix.md documents the M3 policies", () => {
  const matrix = readFileSync(join(process.cwd(), "project-docs", "security", "rls-matrix.md"), "utf8");
  it("has an M3 section naming every M3 table, the migrations and the queue functions", () => {
    const section = matrix.split("## M3 tables")[1] ?? "";
    expect(matrix).toContain("sec_m3_");
    for (const t of M3_TABLES) expect(section, t).toContain(`\`${t}\``);
    for (const fn of M3_QUEUE_FUNCTIONS) expect(section, fn).toContain(fn);
  });
});
