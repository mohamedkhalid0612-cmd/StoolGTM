/**
 * Offline SQL review tests (WS-SEC M2): the migration text must match the route table in lib/contracts/company.ts
 * and project-docs/security/rls-matrix.md. No database needed. Live proof: tests/security/rls-m2.test.ts.
 * Requirements: NFR-SEC-1/2/3, FR-DUP-1..3, FR-IMP-4, AC31.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { M2_TABLES, createdTables, hasExplicitGrant, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const migrations = readMigrations();
const secM2 = migrations.filter((m) => /_sec_m2_/.test(m.name));
const file = (part: string) => secM2.find((m) => m.name.includes(part))!.sql;
const policiesSql = file("rls_policies");
const grants = stripSqlComments(file("_grants"));
const guard = stripSqlComments(file("attestation_guard"));
const policies = parsePolicies(policiesSql);
const byTable = (t: string) => policies.filter((p) => p.table === t);
const cmds = (t: string) => byTable(t).map((p) => p.command).sort();

describe("sec M2 migrations: files", () => {
  it("use the WS-SEC block 20261125030000-20261125039999, policies before grants before guard", () => {
    expect(secM2.length).toBe(3);
    for (const m of secM2) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261125030000);
      expect(ts).toBeLessThanOrEqual(20261125039999);
    }
    expect(secM2.map((m) => m.name)).toEqual([...secM2.map((m) => m.name)].sort());
  });
  it("create no tables (the schema is WS-BE's) and never disable RLS", () => {
    expect(createdTables(secM2.map((m) => m.sql).join("\n;\n"))).toEqual([]);
    for (const m of secM2) expect(stripSqlComments(m.sql)).not.toMatch(/disable\s+row\s+level\s+security|force\s+row\s+level\s+security\s+off/i);
  });
  it("name no anon or public role anywhere", () => {
    for (const m of secM2) {
      const sql = stripSqlComments(m.sql).replace(/revoke[^;]*;/gi, "");
      expect(sql).not.toMatch(/\bto\s+(anon|public)\b/i);
    }
  });
});

describe("M2 policies: universal rules", () => {
  it("exist for every M2 table", () => {
    for (const t of M2_TABLES) expect(byTable(t).length, t).toBeGreaterThan(0);
  });
  it("are 'to authenticated' only, never always-true", () => {
    for (const p of policies) {
      expect(p.roles, p.name).toEqual(["authenticated"]);
      expect(p.statement, p.name).not.toMatch(/\b(using|with check) \(\s*(true|1\s*=\s*1)\s*\)/i);
    }
  });
  it("scope every table with an org_id to private.current_org_id()", () => {
    for (const p of policies.filter((x) => x.table !== "freemail_domains")) {
      expect(`${p.using ?? ""} ${p.withCheck ?? ""}`, p.name).toMatch(/org_id = \(select private\.current_org_id\(\)\)/);
    }
  });
  it("insert policies have WITH CHECK, update policies USING and WITH CHECK, delete policies USING", () => {
    for (const p of policies.filter((x) => x.command === "insert")) expect(p.withCheck, p.name).toBeTruthy();
    for (const p of policies.filter((x) => x.command === "update")) {
      expect(p.using, p.name).toBeTruthy();
      expect(p.withCheck, p.name).toBeTruthy();
    }
    for (const p of policies.filter((x) => x.command === "delete")) expect(p.using, p.name).toBeTruthy();
  });
  it("every write policy restricts by role", () => {
    for (const p of policies.filter((x) => x.command !== "select")) expect(p.statement, p.name).toMatch(/has_role\('(admin|researcher|reviewer)'\)/);
  });
  it("every table carries a select policy for own-org reads by all roles (no role test on select)", () => {
    for (const t of M2_TABLES) {
      const s = byTable(t).find((p) => p.command === "select")!;
      expect(s, t).toBeTruthy();
      expect(s.statement, t).not.toMatch(/has_role/);
    }
  });
});

describe("M2 policies: per-table rules (route table in lib/contracts/company.ts)", () => {
  it("import_jobs and import_rows: read only (the server writes)", () => {
    expect(cmds("import_jobs")).toEqual(["select"]);
    expect(cmds("import_rows")).toEqual(["select"]);
  });
  it("companies: read; admin or researcher insert with a gate-decided start status; admin or reviewer update; no delete", () => {
    expect(cmds("companies")).toEqual(["insert", "select", "update"]);
    const ins = byTable("companies").find((p) => p.command === "insert")!;
    expect(ins.withCheck).toMatch(/has_role\('admin'\)/);
    expect(ins.withCheck).toMatch(/has_role\('researcher'\)/);
    expect(ins.withCheck).not.toMatch(/has_role\('reviewer'\)/);
    expect(ins.withCheck).toMatch(/status in \('IMPORTED', 'ON_HOLD', 'DUPLICATE', 'SUPPRESSED', 'BLOCKED_EXISTING_CLIENT'\)/);
    const upd = byTable("companies").find((p) => p.command === "update")!;
    for (const c of [upd.using, upd.withCheck]) {
      expect(c).toMatch(/has_role\('admin'\)/);
      expect(c).toMatch(/has_role\('reviewer'\)/);
      expect(c).not.toMatch(/has_role\('researcher'\)/);
    }
  });
  it("contacts: read; admin or researcher insert for a company of the same organization; no update or delete", () => {
    expect(cmds("contacts")).toEqual(["insert", "select"]);
    const ins = byTable("contacts").find((p) => p.command === "insert")!;
    expect(ins.withCheck).toMatch(/has_role\('admin'\)/);
    expect(ins.withCheck).toMatch(/has_role\('researcher'\)/);
    expect(ins.withCheck).toMatch(/exists \( select 1 from public\.companies c where c\.id = contacts\.company_id and c\.org_id = \(select private\.current_org_id\(\)\) \)/);
  });
  it("freemail_domains: select for signed-in users only (no org_id, no always-true condition); no write policy", () => {
    expect(cmds("freemail_domains")).toEqual(["select"]);
    const s = byTable("freemail_domains")[0];
    expect(s.roles).toEqual(["authenticated"]);
    expect(s.using).toBe("(select auth.uid()) is not null");
    expect(policiesSql).not.toMatch(/allow-public/i);
  });
  it("suppression_entries: admin insert (added_by = caller) and delete; no update", () => {
    expect(cmds("suppression_entries")).toEqual(["delete", "insert", "select"]);
    for (const p of byTable("suppression_entries").filter((x) => x.command !== "select")) {
      expect(p.statement, p.name).toMatch(/has_role\('admin'\)/);
      expect(p.statement, p.name).not.toMatch(/has_role\('(researcher|reviewer)'\)/);
    }
    expect(byTable("suppression_entries").find((p) => p.command === "insert")!.withCheck).toMatch(/added_by = \(select auth\.uid\(\)\)/);
  });
  it("client_entries: admin insert and delete; no update", () => {
    expect(cmds("client_entries")).toEqual(["delete", "insert", "select"]);
    for (const p of byTable("client_entries").filter((x) => x.command !== "select")) expect(p.statement, p.name).toMatch(/has_role\('admin'\)/);
    for (const p of byTable("client_entries").filter((x) => x.command !== "select")) expect(p.statement, p.name).not.toMatch(/has_role\('(researcher|reviewer)'\)/);
  });
  it("holds: admin or reviewer place a MANUAL hold as themselves and release an open one; no delete", () => {
    expect(cmds("holds")).toEqual(["insert", "select", "update"]);
    const ins = byTable("holds").find((p) => p.command === "insert")!;
    expect(ins.withCheck).toMatch(/reason = 'MANUAL'/);
    expect(ins.withCheck).toMatch(/placed_by = \(select auth\.uid\(\)\)/);
    expect(ins.withCheck).toMatch(/c\.org_id = \(select private\.current_org_id\(\)\)/);
    const upd = byTable("holds").find((p) => p.command === "update")!;
    expect(upd.using).toMatch(/released_at is null/);
    expect(upd.withCheck).toMatch(/released_by = \(select auth\.uid\(\)\)/);
    for (const p of [ins, upd]) {
      expect(p.statement).toMatch(/has_role\('admin'\)/);
      expect(p.statement).toMatch(/has_role\('reviewer'\)/);
      expect(p.statement).not.toMatch(/has_role\('researcher'\)/);
    }
  });
});

describe("M2 grants (ERR-CO-009)", () => {
  it("every M2 table has an explicit grant in a sec M2 migration", () => {
    for (const t of M2_TABLES) expect(hasExplicitGrant(file("_grants"), t), t).toBe(true);
  });
  it("revokes everything from anon and authenticated first, so only listed grants exist", () => {
    expect(grants).toMatch(/revoke all on[\s\S]*?public\.holds\s+from anon, authenticated/i);
  });
  it("gives anon nothing", () => {
    expect(grants.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\banon\b/i);
  });
  it("never grants DELETE on companies, contacts, holds, import_jobs or import_rows to authenticated", () => {
    for (const m of grants.matchAll(/grant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+authenticated/gi)) {
      const [, privs, target] = m;
      if (/\bdelete\b/i.test(privs)) expect(target, `delete granted on ${target}`).toMatch(/^public\.(suppression_entries|client_entries)$/);
    }
  });
  it("authenticated cannot write import_jobs, import_rows, freemail_domains", () => {
    for (const t of ["import_jobs", "import_rows", "freemail_domains"]) {
      expect(grants).toMatch(new RegExp(`grant select on public\\.${t} to authenticated`, "i"));
      expect(grants).not.toMatch(new RegExp(`grant[^;]*(insert|update|delete)[^;]*on public\\.${t} to authenticated`, "i"));
    }
  });
  it("companies: update limited to hold/display columns, never org_id or domain_normalized", () => {
    expect(grants).toMatch(/grant update \(status, hold_reason, notes, updated_at\) on public\.companies to authenticated/i);
    expect(grants).not.toMatch(/update \([^)]*(org_id|domain_normalized|company_number|country|id)\b[^)]*\) on public\.companies/i);
  });
  it("holds: update limited to the release columns", () => {
    expect(grants).toMatch(/grant update \(released_by, released_at\) on public\.holds to authenticated/i);
  });
  it("service_role keeps explicit access to every M2 table", () => {
    expect(grants).toMatch(/grant select, insert, update, delete on[\s\S]*?public\.holds\s+to service_role/i);
  });
});

describe("import attestation guard (FR-IMP-4, AC04)", () => {
  it("is a trigger on update and delete with a fixed search_path, for every role", () => {
    expect(guard).toMatch(/before update or delete on public\.import_jobs/i);
    expect(guard).toMatch(/set search_path = ''/i);
    for (const col of ["org_id", "attested_by", "attested_at", "created_at"]) expect(guard).toContain(`new.${col} is distinct from old.${col}`);
    expect(guard).toMatch(/errcode = '42501'/);
  });
});

describe("M0 schema constraints the database tests rely on (FR-DUP-1..3, email rule)", () => {
  const m0 = stripSqlComments(migrations.find((m) => m.name.includes("be_m0_schema_draft"))!.sql);
  it("keeps unique (org_id, domain_normalized) and the company-number partial unique index", () => {
    expect(m0).toMatch(/unique \(org_id, domain_normalized\)/);
    expect(m0).toMatch(/create unique index companies_org_company_number on public\.companies \(org_id, company_number\) where company_number is not null/);
  });
  it("keeps the contacts email CHECK", () => {
    expect(m0).toMatch(/email ~\* '\^\[\^@\\s\]\+@\[\^@\\s\]\+\\\.\[\^@\\s\]\+\$'/);
  });
});

describe("rls-matrix.md documents the M2 policies", () => {
  const matrix = readFileSync(join(process.cwd(), "project-docs", "security", "rls-matrix.md"), "utf8");
  it("has an M2 section naming every M2 table and the migrations", () => {
    expect(matrix).toContain("sec_m2_");
    for (const t of M2_TABLES) expect(matrix.split("## M2 tables")[1] ?? "", t).toContain(`\`${t}\``);
  });
});
