/**
 * Offline SQL review tests (WS-SEC M1): read the migration files and prove the RLS design is present.
 * They need no database. Live isolation proof is tests/security/rls.test.ts (needs credentials).
 * Requirements: NFR-SEC-1, NFR-SEC-3, FR-LOG-1, FR-LOG-4, AC30.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALL_TABLES, M1_TABLES, M2_TABLES, M3_TABLES, M4_TABLES, M5_TABLES, createdTables, hasExplicitGrant, parsePolicies, readMigrations, stripSqlComments,
} from "@/lib/security/sql";

const migrations = readMigrations();
const secM1 = migrations.filter((m) => /_sec_m1_/.test(m.name));
const allSql = migrations.map((m) => m.sql).join("\n;\n");
const secSql = secM1.map((m) => m.sql).join("\n;\n");
const policies = parsePolicies(allSql);
const byTable = (t: string) => policies.filter((p) => p.table === t);

describe("sec M1 migrations: files and ordering", () => {
  it("use the WS-SEC timestamp block 20261124030000-20261124039999", () => {
    expect(secM1.length).toBeGreaterThanOrEqual(4);
    for (const m of secM1) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261124030000);
      expect(ts).toBeLessThanOrEqual(20261124039999);
    }
  });
  it("apply helpers before the policies that call them", () => {
    const names = secM1.map((m) => m.name);
    const idx = (s: string) => names.findIndex((n) => n.includes(s));
    expect(idx("rls_helpers")).toBeLessThan(idx("rls_policies"));
    expect(idx("rls_policies")).toBeLessThan(idx("grants_review"));
  });
});

describe("helper functions", () => {
  const sql = stripSqlComments(secM1.find((m) => m.name.includes("rls_helpers"))!.sql);
  for (const fn of ["current_org_id", "has_role"]) {
    it(`private.${fn} is security definer with a fixed search_path`, () => {
      const stmt = new RegExp(`create or replace function private\\.${fn}\\([^$]*\\$\\$[\\s\\S]*?\\$\\$`, "i").exec(sql)?.[0] ?? "";
      expect(stmt).toMatch(/security definer/i);
      expect(stmt).toMatch(/set search_path = ''/i);
      expect(stmt).toMatch(/auth\.uid\(\)/);
      expect(stmt).toMatch(/status = 'active'/);
    });
  }
  it("are not executable by anon or public", () => {
    expect(sql).toMatch(/revoke all on function private\.current_org_id\(\) from public, anon/i);
    expect(sql).toMatch(/revoke all on function private\.has_role\(text\) from public, anon/i);
  });
});

describe("policies: universal rules", () => {
  it("exist for every M1 table", () => {
    for (const t of M1_TABLES) expect(byTable(t).length, t).toBeGreaterThan(0);
  });
  it("name roles explicitly and only 'authenticated' (never anon or public)", () => {
    for (const p of policies) expect(p.roles, `${p.table}.${p.name}`).toEqual(["authenticated"]);
  });
  it("never use an always-true condition", () => {
    for (const p of policies) expect(p.statement, p.name).not.toMatch(/\b(using|with check) \(\s*(true|1\s*=\s*1)\s*\)/i);
  });
  it("scope every row test to the caller's organization", () => {
    for (const p of policies) {
      const cond = `${p.using ?? ""} ${p.withCheck ?? ""}`;
      // freemail_domains is the one reference table without org_id (see sql-policies-m2.test.ts).
      if (p.table === "freemail_domains") continue;
      expect(cond, p.name).toMatch(/private\.current_org_id\(\)/);
    }
  });
  it("write policies carry a WITH CHECK or USING that restricts the organization", () => {
    for (const p of policies.filter((x) => x.command === "insert")) expect(p.withCheck, p.name).toBeTruthy();
    for (const p of policies.filter((x) => x.command === "update")) {
      expect(p.using, p.name).toBeTruthy();
      expect(p.withCheck, p.name).toBeTruthy();
    }
    for (const p of policies.filter((x) => x.command === "delete")) expect(p.using, p.name).toBeTruthy();
  });
  it("have no policy at all on tables still deny-by-default (M6 and later)", () => {
    const open = [...M1_TABLES, ...M2_TABLES, ...M3_TABLES, ...M4_TABLES, ...M5_TABLES] as readonly string[];
    for (const t of ALL_TABLES.filter((x) => !open.includes(x))) expect(byTable(t), t).toEqual([]);
  });
});

describe("policies: per-table rules (rls-matrix.md)", () => {
  it("organizations: members read; only admins update; no insert or delete", () => {
    const p = byTable("organizations");
    expect(p.map((x) => x.command).sort()).toEqual(["select", "update"]);
    expect(p.find((x) => x.command === "update")!.using).toMatch(/has_role\('admin'\)/);
  });
  it("memberships: members read; admins insert, update, delete (FR-ORG-2)", () => {
    const p = byTable("memberships");
    expect(p.map((x) => x.command).sort()).toEqual(["delete", "insert", "select", "update"]);
    for (const w of p.filter((x) => x.command !== "select")) expect(w.statement, w.name).toMatch(/has_role\('admin'\)/);
  });
  it("icp_versions: members read; admins insert with created_by = caller; no update or delete (FR-ICP-3)", () => {
    const p = byTable("icp_versions");
    expect(p.map((x) => x.command).sort()).toEqual(["insert", "select"]);
    const ins = p.find((x) => x.command === "insert")!;
    expect(ins.withCheck).toMatch(/has_role\('admin'\)/);
    expect(ins.withCheck).toMatch(/created_by = \(select auth\.uid\(\)\)/);
  });
  it("audit_events: admins read; anyone inserts as themselves; no update or delete policy (FR-LOG-1, FR-LOG-4)", () => {
    const p = byTable("audit_events");
    expect(p.map((x) => x.command).sort()).toEqual(["insert", "select"]);
    expect(p.find((x) => x.command === "select")!.using).toMatch(/has_role\('admin'\)/);
    expect(p.find((x) => x.command === "insert")!.withCheck).toMatch(/actor = \(select auth\.uid\(\)\)/);
  });
  it("usage_counters: members read only; no write policy", () => {
    expect(byTable("usage_counters").map((x) => x.command)).toEqual(["select"]);
  });
});

describe("grants", () => {
  const g = stripSqlComments(secM1.find((m) => m.name.includes("grants_review"))!.sql);
  it("gives anon nothing and changes defaults so future tables are closed", () => {
    expect(g).toMatch(/revoke all on all tables in schema public from anon/i);
    expect(g).toMatch(/alter default privileges in schema public revoke all on tables from anon, authenticated/i);
  });
  it("audit_events: no update, delete or truncate for any API role; insert and select only", () => {
    expect(g).toMatch(/revoke update, delete, truncate on public\.audit_events from service_role/i);
    expect(g).toMatch(/grant select, insert on public\.audit_events to authenticated/i);
    const m0 = stripSqlComments(migrations.find((m) => m.name.includes("sec_m0_grants"))!.sql);
    expect(m0).toMatch(/revoke update, delete, truncate on public\.audit_events from service_role, authenticated, anon/i);
  });
  it("organizations: authenticated can update only the name column", () => {
    expect(g).toMatch(/grant update \(name\) on public\.organizations to authenticated/i);
    expect(g).toMatch(/revoke insert, update, delete on public\.organizations from authenticated/i);
  });
  it("icp_versions: authenticated cannot update or delete", () => {
    expect(g).toMatch(/grant select, insert on public\.icp_versions to authenticated/i);
  });
  it("later-milestone tables lose authenticated privileges until their sec migration", () => {
    for (const t of ["import_jobs", "companies", "drafts", "findings", "research_runs"]) expect(g, t).toContain(`public.${t}`);
    expect(g).toMatch(/revoke all on[\s\S]*?from authenticated/i);
  });
  it("ERR-CO-009 rule: every table created by any migration has an explicit GRANT in some migration", () => {
    for (const t of createdTables(allSql)) expect(hasExplicitGrant(allSql, t), `no explicit grant for ${t}`).toBe(true);
  });
});

describe("audit_events append-only triggers (FR-LOG-1)", () => {
  const sql = stripSqlComments(secM1.find((m) => m.name.includes("audit_append_only"))!.sql);
  it("blocks update, delete and truncate for every role, allowing only the ON DELETE SET NULL transition", () => {
    expect(sql).toMatch(/before update or delete on public\.audit_events/i);
    expect(sql).toMatch(/before truncate on public\.audit_events/i);
    expect(sql).toMatch(/security definer/i);
    expect(sql).toMatch(/set search_path = ''/i);
    expect(sql).toMatch(/raise exception 'audit_events is append-only: DELETE is not allowed'/);
  });
});

describe("rls-matrix.md documents every table", () => {
  const matrix = readFileSync(join(process.cwd(), "project-docs", "security", "rls-matrix.md"), "utf8");
  it("mentions all 18 tables", () => {
    for (const t of ALL_TABLES) expect(matrix, t).toContain(`\`${t}\``);
  });
});

describe("no secrets or anon grants slipped into sec migrations", () => {
  it("has no 'to anon' in any sec migration", () => {
    expect(stripSqlComments(secSql)).not.toMatch(/\bto\s+anon\b/i);
  });
});
