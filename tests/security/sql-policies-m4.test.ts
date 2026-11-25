/**
 * Offline SQL review tests (WS-SEC M4): the migration text must match the "who writes what" rule in
 * lib/contracts/evidence.ts and project-docs/security/rls-matrix.md. No database needed.
 * Live proof: tests/security/rls-m4.test.ts. Requirements: NFR-SEC-1/2/3, FR-PRV-2, FR-RES-6, FR-SCR, FR-RES-7.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { M4_AUDIT_ACTIONS } from "@/lib/contracts/evidence";
import { M4_TABLES, createdTables, hasExplicitGrant, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const migrations = readMigrations();
const secM4 = migrations.filter((m) => /_sec_m4_/.test(m.name));
const file = (part: string) => secM4.find((m) => m.name.includes(part))!.sql;
const policiesSql = file("rls_policies");
const grants = stripSqlComments(file("_grants"));
const guard = stripSqlComments(file("consistency_guard"));
const m4Policies = parsePolicies(policiesSql);

describe("sec M4 migrations: files", () => {
  it("use the WS-SEC block 20261127030000-20261127039999, policies before grants before guard", () => {
    expect(secM4.length).toBe(3);
    for (const m of secM4) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261127030000);
      expect(ts).toBeLessThanOrEqual(20261127039999);
    }
    expect(secM4.map((m) => m.name)).toEqual([...secM4.map((m) => m.name)].sort());
  });
  it("create no tables and never disable RLS", () => {
    expect(createdTables(secM4.map((m) => m.sql).join("\n;\n"))).toEqual([]);
    for (const m of secM4) expect(stripSqlComments(m.sql)).not.toMatch(/disable\s+row\s+level\s+security/i);
  });
  it("name no anon or public role anywhere except in revokes", () => {
    for (const m of secM4) expect(stripSqlComments(m.sql).replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public)\b/i);
  });
  it("sort after the WS-BE and WS-AI M4 migrations they depend on (when those exist in the tree)", () => {
    for (const m of migrations.filter((x) => /_(be|ai)_m4_/.test(x.name))) expect(m.name < secM4[0].name, m.name).toBe(true);
  });
});

describe("M4 policies: users read, the server writes (ERR-CO-025)", () => {
  it("findings and scores each have exactly one select policy in the sec M4 file", () => {
    expect(m4Policies.map((p) => `${p.table}:${p.command}`).sort()).toEqual(["findings:select", "scores:select"]);
  });
  it("there is NO insert, update, delete or all policy on findings or scores anywhere in the migrations (so the resolution route needs no user write)", () => {
    const every = migrations.flatMap((m) => parsePolicies(m.sql));
    for (const t of M4_TABLES) expect(every.filter((p) => p.table === t && p.command !== "select").map((p) => `${p.name}:${p.command}`), t).toEqual([]);
  });
  it("are 'to authenticated' only, never always-true, scoped by private.current_org_id() with no role test", () => {
    for (const p of m4Policies) {
      expect(p.roles, p.name).toEqual(["authenticated"]);
      expect(p.statement, p.name).not.toMatch(/\b(using|with check) \(\s*(true|1\s*=\s*1)\s*\)/i);
      expect(p.using, p.name).toMatch(/^org_id = \(select private\.current_org_id\(\)\)$/);
    }
  });
  it("are idempotent (drop policy if exists before each create)", () => {
    for (const p of m4Policies) expect(stripSqlComments(policiesSql)).toMatch(new RegExp(`drop policy if exists ${p.name} on public\\.${p.table}`, "i"));
  });
});

describe("M4 grants (ERR-CO-009)", () => {
  it("every M4 table has an explicit grant in a sec M4 migration", () => {
    for (const t of M4_TABLES) expect(hasExplicitGrant(file("_grants"), t), t).toBe(true);
  });
  it("revokes everything from anon and authenticated first, then gives authenticated SELECT only (no insert, update, delete, truncate, references, trigger)", () => {
    expect(grants.match(/revoke all on([\s\S]*?)from anon, authenticated/i)![1]).toContain("public.findings");
    expect(grants.match(/revoke all on([\s\S]*?)from anon, authenticated/i)![1]).toContain("public.scores");
    const toAuth = [...grants.matchAll(/grant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+authenticated/gi)];
    expect(toAuth.length).toBe(1);
    expect(toAuth[0][1].trim().toLowerCase()).toBe("select");
    for (const t of M4_TABLES) expect(toAuth[0][2]).toContain(`public.${t}`);
  });
  it("uses table-level grants only, so a column added later (resolution, run_id, status, reason) cannot slip through with a user write privilege", () => {
    expect(grants).not.toMatch(/grant\s+[^;]*\(\s*\w+/i); // no column list in a grant
    expect(grants).not.toMatch(/grant\s+(insert|update|delete|all)\b[^;]*\bto\s+authenticated/i);
  });
  it("gives anon nothing", () => {
    expect(grants.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\banon\b/i);
  });
  it("service_role has explicit access (select, insert, update, delete; never truncate)", () => {
    expect(grants).toMatch(/grant select, insert, update, delete on public\.findings, public\.scores to service_role/i);
    expect(grants).not.toMatch(/truncate/i);
  });
});

describe("M4 consistency guard (a server write cannot attach a score across organizations)", () => {
  it("is a SECURITY DEFINER trigger function with a fixed search_path, locked to API roles", () => {
    expect(guard).toMatch(/security definer/i);
    expect(guard).toMatch(/set search_path = ''/i);
    expect(guard).toMatch(/revoke all on function private\.m4_check_scores_consistency\(\) from public, anon, authenticated/i);
  });
  it("covers scores on insert and update, idempotently", () => {
    expect(guard).toMatch(/drop trigger if exists scores_org_consistency on public\.scores/i);
    expect(guard).toMatch(/create trigger scores_org_consistency\s+before insert or update\s+on public\.scores/i);
  });
  it("compares the organization of the company and of the run, and caps what a score may hold", () => {
    expect(guard).toContain("scores.org_id must equal the organization of the company");
    expect(guard).toContain("scores.run_id must belong to the same organization and company");
    expect(guard).toMatch(/length\(new\.criteria::text\) > 20000/);
    expect(guard).toMatch(/length\(new\.summary::text\) > 2000/);
    expect(guard).toMatch(/> 300/);
  });
  it("reads run_id through to_jsonb(new) so it works before and after the WS-BE column exists", () => {
    expect(guard).toMatch(/to_jsonb\(new\)/);
    expect(guard).not.toMatch(/new\.run_id/);
  });
});

describe("M0 schema rules the M4 database tests rely on (FR-PRV-2, FR-RES-6, label values)", () => {
  const m0 = stripSqlComments(migrations.find((m) => m.name.includes("be_m0_schema_draft"))!.sql);
  it("keeps the provenance constraint, the 300-character snippet cap, the six labels and the signal types", () => {
    expect(m0).toMatch(/constraint verified_has_provenance check \(label <> 'VERIFIED_SOURCE' or \(source_url is not null and retrieved_at is not null and snippet is not null\)\)/);
    expect(m0).toMatch(/snippet text check \(snippet is null or length\(snippet\) <= 300\)/);
    expect(m0).toMatch(/label text not null check \(label in \('USER_SUPPLIED','VERIFIED_SOURCE','REGISTRY','AI_HYPOTHESIS','CONFLICTING','STALE'\)\)/);
    expect(m0).toMatch(/signal_type text check \(signal_type is null or signal_type in \('expansion','hiring','funding','website','other'\)\)/);
  });
  it("no later migration loosens the snippet cap or the provenance rule", () => {
    const later = migrations.filter((m) => !m.name.includes("be_m0_schema_draft")).map((m) => stripSqlComments(m.sql)).join("\n;\n");
    expect(later).not.toMatch(/drop\s+constraint\s+(if\s+exists\s+)?"?verified_has_provenance"?/i);
    expect(later).not.toMatch(/alter\s+column\s+snippet\b/i);
    for (const m of later.matchAll(/length\(snippet\)\s*<=?\s*(\d+)/gi)) expect(Number(m[1])).toBeLessThanOrEqual(300);
  });
});

// ---------- review of the WS-BE M4 migration (runs when the file exists in the tree) ----------
const beFile = migrations.find((m) => /_be_m4_/.test(m.name));
describe.skipIf(!beFile)("review: WS-BE M4 migration (service role only; no user write path; NFR-SEC-1)", () => {
  const sql = stripSqlComments(beFile?.sql ?? "");
  const stmts = sql.split(";").map((s) => s.replace(/\s+/g, " ").trim());
  it("creates no policy and grants nothing to anon, public or authenticated on tables", () => {
    expect(parsePolicies(beFile?.sql ?? "")).toEqual([]);
    expect(sql.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public|authenticated)\b/i);
  });
  it("new columns carry CHECKs: resolution is NULL, CHOSEN or REJECTED; scores.status is one of three; reason is at most 300 characters", () => {
    expect(sql).toMatch(/resolution text check \(resolution is null or resolution in \('CHOSEN', 'REJECTED'\)\)/);
    expect(sql).toMatch(/status text not null default 'SCORED' check \(status in \('SCORED', 'NO_EVIDENCE', 'NEEDS_RESOLUTION'\)\)/);
    expect(sql).toMatch(/reason text check \(reason is null or char_length\(reason\) <= 300\)/);
  });
  it("the new functions are revoked from public, anon and authenticated and executable by service_role only", () => {
    for (const fn of ["replace_company_findings", "apply_conflict_resolution"]) {
      expect(stmts.some((s) => new RegExp(`^revoke all on function public\\.${fn}\\([^)]*\\) from public, anon, authenticated$`, "i").test(s)), `${fn} revoke`).toBe(true);
      const g = stmts.filter((s) => new RegExp(`^grant execute on function public\\.${fn}\\(`, "i").test(s));
      expect(g.length, `${fn} grant`).toBe(1);
      expect(g[0], fn).toMatch(/ to service_role$/i);
    }
  });
  it("the functions run as the caller (security invoker, empty search_path), so they hold no extra privilege and the sec M3 trigger still applies", () => {
    for (const body of sql.split(/create or replace function/i).slice(1)) {
      expect(body).toMatch(/security invoker/i);
      expect(body).toMatch(/set search_path = ''/i);
      expect(body).not.toMatch(/security definer/i);
    }
  });
  it("replace_company_findings checks that the run belongs to the organization and company before it deletes or inserts", () => {
    const body = sql.split(/create or replace function public\.replace_company_findings/i)[1].split(/create or replace function/i)[0];
    expect(body.indexOf("run does not belong")).toBeGreaterThan(-1);
    expect(body.indexOf("run does not belong")).toBeLessThan(body.indexOf("delete from public.findings"));
    expect(body).toMatch(/delete from public\.findings where org_id = p_org_id and company_id = p_company_id/);
  });
  it("apply_conflict_resolution only touches unresolved CONFLICTING findings of the given organization and company", () => {
    const body = sql.split(/create or replace function public\.apply_conflict_resolution/i)[1];
    expect(body).toMatch(/where org_id = p_org_id\s+and company_id = p_company_id\s+and label = 'CONFLICTING'\s+and resolution is null/);
  });
});

describe("M4 audit rules for the resolution (FR-LOG-1: insert only, never edited)", () => {
  it("the audit table stays insert only for users and for the server (the sec M1 trigger and grants are untouched by M4)", () => {
    for (const m of secM4) expect(stripSqlComments(m.sql)).not.toMatch(/audit_events/i);
    const m1 = stripSqlComments(migrations.find((m) => m.name.includes("sec_m1_audit_append_only"))!.sql);
    expect(m1).toMatch(/audit_events/);
  });
  it("the five M4 audit actions are a closed list of upper-case names (the route writes only these)", () => {
    expect([...M4_AUDIT_ACTIONS].sort()).toEqual(["CONFLICT_RESOLVED", "FINDINGS_SAVED", "INJECTION_FLAGGED", "NO_EVIDENCE_RECORDED", "SCORE_SAVED"]);
    for (const a of M4_AUDIT_ACTIONS) expect(a).toMatch(/^[A-Z_]+$/);
  });
});

describe("rls-matrix.md documents the M4 policies", () => {
  const matrix = readFileSync(join(process.cwd(), "project-docs", "security", "rls-matrix.md"), "utf8");
  it("has an M4 section naming both tables, the migrations and the resolution rule", () => {
    const section = matrix.split("## M4 tables")[1] ?? "";
    expect(matrix).toContain("sec_m4_");
    for (const t of M4_TABLES) expect(section, t).toContain(`\`${t}\``);
    expect(section).toMatch(/resolution/i);
    expect(section).toMatch(/service role/i);
  });
  it("no longer lists scores as a deny-by-default placeholder", () => {
    const placeholder = matrix.split("## Remaining tables")[1]?.split("## Rules for every future table")[0] ?? "";
    expect(placeholder).not.toMatch(/`scores`/);
    expect(existsSync(join(process.cwd(), "project-docs", "security", "findings.md"))).toBe(true);
  });
});
