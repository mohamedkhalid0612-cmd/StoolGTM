/**
 * Offline SQL review tests (WS-SEC M4c, CR-007): icp_versions.profile, analysis and complete are written by the server only.
 * Source of truth: project-docs/m4c-kickoff.md decision 1 and lib/contracts/icp.ts. No database needed.
 * Live proof: tests/security/rls-m4c.test.ts (skips without credentials).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const migrations = readMigrations();
const secM4c = migrations.filter((m) => /_sec_m4c_/.test(m.name));
const grantsSql = secM4c.find((m) => m.name.includes("icp_grants"))!.sql;
const guardSql = secM4c.find((m) => m.name.includes("icp_guard"))!.sql;
const grants = stripSqlComments(grantsSql);
const guard = stripSqlComments(guardSql);

describe("sec M4c migrations: files", () => {
  it("use the WS-SEC block 20261128030000-20261128039999, grants before guard", () => {
    expect(secM4c.length).toBe(3); // grants, guard, and the M4c audit migration (no user insert)
    for (const m of secM4c) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261128030000);
      expect(ts).toBeLessThanOrEqual(20261128039999);
    }
    expect(secM4c.map((m) => m.name)).toEqual([...secM4c.map((m) => m.name)].sort());
  });
  it("create no tables, never disable RLS, never name anon or public except in revokes", () => {
    expect(createdTables(secM4c.map((m) => m.sql).join("\n;\n"))).toEqual([]);
    for (const m of secM4c) {
      const sql = stripSqlComments(m.sql);
      expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
      expect(sql.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public)\b/i);
    }
  });
  it("sort after the WS-BE and WS-AI M4c migrations they depend on (when those exist in the tree)", () => {
    for (const m of migrations.filter((x) => /_(be|ai)_m4c_/.test(x.name))) expect(m.name < secM4c[0].name, m.name).toBe(true);
  });
});

describe("icp_versions grants: users read, the server writes profile, analysis and complete (ERR-CO-025)", () => {
  it("takes the table-level INSERT away from authenticated, so a column added by M4c has no user privilege", () => {
    expect(grants).toMatch(/revoke insert on public\.icp_versions from authenticated/i);
  });
  it("re-grants INSERT only on a named column list that holds none of profile, analysis, complete", () => {
    const g = [...grants.matchAll(/grant\s+insert\s*\(([^)]*)\)\s+on\s+public\.icp_versions\s+to\s+authenticated/gi)];
    expect(g.length).toBe(1);
    const cols = g[0][1].split(",").map((c) => c.trim());
    for (const forbidden of ["profile", "analysis", "complete", "id", "created_at"]) expect(cols, forbidden).not.toContain(forbidden);
    // the manual-criteria path (admin saves criteria through the Data API) must keep working
    for (const needed of ["org_id", "version", "criteria", "created_by"]) expect(cols, needed).toContain(needed);
  });
  it("gives authenticated SELECT and nothing that updates or deletes; anon gets nothing", () => {
    const toAuth = [...grants.matchAll(/grant\s+([^;]*?)\s+on\s+public\.icp_versions\s+to\s+authenticated/gi)].map((m) => m[1].trim().toLowerCase());
    expect(toAuth.filter((s) => !s.startsWith("insert ("))).toEqual(["select"]);
    expect(grants.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\banon\b/i);
    expect(grants).not.toMatch(/grant\s+[^;]*\b(update|delete|truncate|all)\b[^;]*\bto\s+authenticated/i);
  });
  it("keeps the service role able to read and insert (the server writes with it, scoped by the verified organization id)", () => {
    expect(grants).toMatch(/grant select, insert on public\.icp_versions to service_role/i);
    expect(grants).not.toMatch(/\b(update|delete)\b[^;]*to service_role/i);
  });
  it("adds no policy, and there is still no update or delete policy on icp_versions anywhere (versions are immutable, FR-ICP-3)", () => {
    expect(secM4c.flatMap((m) => parsePolicies(m.sql))).toEqual([]);
    const every = migrations.flatMap((m) => parsePolicies(m.sql)).filter((p) => p.table === "icp_versions");
    expect(every.map((p) => `${p.name}:${p.command}`).sort()).toEqual(["icp_versions_insert_admin:insert", "icp_versions_select_own_org:select"]);
    expect(every.find((p) => p.command === "select")!.using).toMatch(/org_id = \(select private\.current_org_id\(\)\)/);
  });
  it("is idempotent (REVOKE and GRANT only)", () => {
    expect(grants).not.toMatch(/\bcreate\s+(table|policy)\b/i);
  });
});

describe("icp_versions guard: defence in depth against a server bug (verified-only, size)", () => {
  it("is a SECURITY DEFINER trigger with a fixed search_path, executable by nobody but the owner, idempotent", () => {
    expect(guard).toMatch(/create or replace function private\.m4c_check_icp_versions\(\)/i);
    expect(guard).toMatch(/security definer/i);
    expect(guard).toMatch(/set search_path = ''/i);
    expect(guard).toMatch(/revoke all on function private\.m4c_check_icp_versions\(\) from public, anon, authenticated/i);
    expect(guard).toMatch(/drop trigger if exists icp_versions_m4c_guard on public\.icp_versions/i);
    expect(guard).toMatch(/before insert on public\.icp_versions/i);
  });
  it("reads the new columns through to_jsonb(new), so it runs before and after the WS-BE columns exist", () => {
    expect(guard).toMatch(/to_jsonb\(new\)/i);
    expect(guard).not.toMatch(/\bnew\.(profile|analysis|complete)\b/i);
  });
  it("refuses a label other than VERIFIED_ON_SITE or FROM_YOU (no AI label can be stored)", () => {
    expect(guard).toMatch(/not in \('VERIFIED_ON_SITE', 'FROM_YOU'\)/);
    expect(guard).not.toMatch(/AI_HYPOTHESIS|AI_GUESS|INFERRED/i);
  });
  it("refuses a verified item (and a verified customer type) without its quote and its page", () => {
    expect(guard.match(/'VERIFIED_ON_SITE' and \(coalesce\(v_item ->> 'snippet'[\s\S]*?'source_url'/i)).not.toBeNull();
    expect(guard.match(/'VERIFIED_ON_SITE' and \(coalesce\(v_ct ->> 'snippet'[\s\S]*?'source_url'/i)).not.toBeNull();
  });
  it("caps quotes at 300 characters, offering at 10 items and every other list at 6, and the JSON at 60000 characters", () => {
    expect(guard).toMatch(/snippet', ''\)\) > 300/);
    expect(guard).toMatch(/when v_key = 'offering' then 10 else 6/);
    expect(guard.match(/60000/g)!.length).toBeGreaterThanOrEqual(2);
    for (const s of ["offering", "pain_points", "desired_outcomes", "buying_triggers", "decision_roles", "objections", "purchasing"]) expect(guard).toContain(`'${s}'`);
  });
  it("refuses complete = true without a customer industry and a country (research reads complete versions only, FR-ICP-4)", () => {
    expect(guard).toMatch(/'complete' = 'true'/);
    expect(guard).toMatch(/criteria -> 'industries'/);
    expect(guard).toMatch(/criteria -> 'countries'/);
  });
});

describe("M4c audit D3 and M4-I7: no user insert into icp_versions, no leftover TRUNCATE, REFERENCES or TRIGGER", () => {
  const sql = readFileSync(join(process.cwd(), "supabase", "migrations", "20261128030200_sec_m4c_icp_no_user_insert.sql"), "utf8");
  it("revokes INSERT on icp_versions from authenticated, table level and column level", () => {
    expect(sql).toMatch(/revoke insert on public\.icp_versions from authenticated/i);
    expect(sql).toMatch(/revoke insert \([^)]*evidence[^)]*\) on public\.icp_versions from authenticated/i);
  });
  it("revokes TRUNCATE, REFERENCES and TRIGGER on the three older tables", () => {
    for (const t of ["organizations", "memberships", "icp_versions"]) expect(sql).toMatch(new RegExp(`revoke truncate, references, trigger on public\.${t} from authenticated`, "i"));
  });
  it("keeps SELECT for users and never grants anything to anon", () => {
    expect(sql).toMatch(/grant select on public\.icp_versions to authenticated/i);
    expect(sql).not.toMatch(/to anon/i);
  });
});
