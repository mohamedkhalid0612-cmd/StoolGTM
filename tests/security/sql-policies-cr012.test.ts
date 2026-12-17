/**
 * Offline SQL review tests (WS-SEC CR-012, plan 4.6; AC68 "users cannot read or write the two tables directly"): notification_cursors and
 * notification_reads hold each person's read state. No user (not even an admin, never anon) has any privilege or policy on them; only the
 * server (service role) reads and writes them, filtered by the signed-in user and organization; the guard trigger refuses a row whose person
 * has no active membership in its organization, a row moved to another person or organization, and a key that is not `kind:uuid`.
 * No database needed. Source of truth: project-docs/cr012-kickoff.md decision 4 and lib/contracts/notifications.ts.
 * Live proof: tests/security/rls-cr012.test.ts (skips without credentials).
 * The function private.cr012_check_notification_owner() is defined more than once: first by the CR-012 guard migration (nine kinds), later replaced by a NEW migration whenever a
 * kind is added (CR-015 phase B added follow_up_due: 20261215050000_sec_cr015_bell_follow_up_guard.sql, which has its own test file sql-policies-cr015-bell.test.ts; CR-016 phase E2 added
 * linkedin_needs_person and linkedin_connection_accepted: 20261216010000_sec_cr016_bell_guard.sql, own test file sql-policies-cr016-bell.test.ts). The key pattern is
 * therefore read from the LATEST migration that defines the function and compared with the contract's kinds; the first file's own content is still checked against its own nine kinds.
 */
import { describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS, NotificationKey } from "@/lib/contracts/notifications";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const TABLES = ["notification_cursors", "notification_reads"] as const;
const migrations = readMigrations();
const allSql = stripSqlComments(migrations.map((m) => m.sql).join("\n;\n"));
const be = migrations.find((m) => m.name.endsWith("_be_cr012_notifications.sql"));
const beSql = stripSqlComments(be?.sql ?? "");
const secCr012 = migrations.filter((m) => /_sec_cr012_notifications_/.test(m.name));
const grants = stripSqlComments(secCr012.find((m) => m.name.endsWith("_grants.sql"))?.sql ?? "");
const guard = stripSqlComments(secCr012.find((m) => m.name.endsWith("_guard.sql"))?.sql ?? "");
const guardFn = /create or replace function private\.cr012_check_notification_owner[\s\S]*?\$\$;/i.exec(guard)?.[0] ?? "";
const KEY_PATTERN = /!~ '(\^[^']+\$)'/;
const kindsOf = (pattern: string) => /\^\(([^)]+)\)/.exec(pattern)?.[1].split("|") ?? [];
const FUNCTION_DEFINITION = /create or replace function private\.cr012_check_notification_owner[\s\S]*?\$\$;/i;
// The nine kinds of 2026-12-08, as the first guard file lists them (that file is never edited).
const FIRST_NINE_KINDS = ["research_finished", "discovery_finished", "discovery_failed", "discovery_confirmed", "import_finished", "import_failed", "hold_placed", "hold_released", "offer_selected"];
const firstPattern = KEY_PATTERN.exec(guardFn)?.[1] ?? "";
// The latest migration (highest file name) that defines the function: its key pattern is the one the database enforces.
const definers = migrations.filter((m) => FUNCTION_DEFINITION.test(stripSqlComments(m.sql)));
const latest = definers[definers.length - 1];
const latestFn = FUNCTION_DEFINITION.exec(stripSqlComments(latest?.sql ?? ""))?.[0] ?? "";
const keyPattern = KEY_PATTERN.exec(latestFn)?.[1] ?? "";

describe("sec CR-012 migrations: files", () => {
  it("use the WS-SEC block 20261208030000-20261208039999, grants before guard", () => {
    expect(secCr012.map((m) => m.name)).toEqual(["20261208030000_sec_cr012_notifications_grants.sql", "20261208030100_sec_cr012_notifications_guard.sql"]);
    for (const m of secCr012) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261208030000);
      expect(ts).toBeLessThanOrEqual(20261208039999);
    }
  });
  it("sort after the WS-BE migration that creates the tables", () => {
    expect(be?.name).toBe("20261208010100_be_cr012_notifications.sql");
    expect(be!.name < secCr012[0].name).toBe(true);
  });
  it("create no tables, add no policy, never disable RLS, never grant to anon, public or authenticated", () => {
    expect(createdTables(secCr012.map((m) => m.sql).join("\n;\n"))).toEqual([]);
    expect(secCr012.flatMap((m) => parsePolicies(m.sql))).toEqual([]);
    for (const m of secCr012) {
      const sql = stripSqlComments(m.sql);
      expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
      expect(sql.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public|authenticated)\b/i);
    }
  });
  it("are safe when the WS-BE tables are missing: every table statement sits behind to_regclass", () => {
    for (const t of TABLES) {
      expect(grants).toMatch(new RegExp(`to_regclass\\('public\\.${t}'\\) is not null`));
      expect(guard).toMatch(new RegExp(`to_regclass\\('public\\.${t}'\\) is not null`));
    }
    const outside = (s: string) => s.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "");
    expect(outside(grants)).not.toMatch(/public\.notification_/);
    expect(outside(guard).replace(guardFn, "")).not.toMatch(/create\s+trigger|\bgrant\b|\balter\b/i);
  });
});

describe("the two tables (WS-BE migration): RLS on, no policy anywhere, never reachable by users", () => {
  it("are created with row level security enabled in the same file", () => {
    expect(createdTables(beSql).sort()).toEqual([...TABLES]);
    for (const t of TABLES) expect(beSql).toMatch(new RegExp(`alter table public\\.${t} enable row level security`, "i"));
  });
  it("have no policy in any migration (a user session sees no row and writes none)", () => {
    const policies = migrations.flatMap((m) => parsePolicies(m.sql)).filter((p) => (TABLES as readonly string[]).includes(p.table));
    expect(policies).toEqual([]);
  });
  it("no migration grants anything on them to anon, authenticated or public", () => {
    const grantsOnly = allSql.replace(/revoke[^;]*;/gi, "");
    for (const t of TABLES) {
      expect(grantsOnly).not.toMatch(new RegExp(`grant[^;]*public\\.${t}\\b[^;]*\\bto\\s+[^;]*\\b(anon|authenticated|public)\\b`, "i"));
    }
  });
  it("belong to one person in one organization: keys and cascades as in decision 4", () => {
    expect(beSql).toMatch(/notification_cursors[\s\S]*?read_all_at timestamptz not null[\s\S]*?primary key \(org_id, user_id\)/i);
    expect(beSql).toMatch(/notification_reads[\s\S]*?event_key text not null[\s\S]*?event_at timestamptz not null[\s\S]*?read_at timestamptz not null[\s\S]*?primary key \(org_id, user_id, event_key\)/i);
    expect((beSql.match(/references public\.organizations \(id\) on delete cascade/gi) ?? []).length).toBe(2);
    expect((beSql.match(/references auth\.users \(id\) on delete cascade/gi) ?? []).length).toBe(2);
  });
});

describe("grants: no user privilege, least privilege for the server", () => {
  it("revokes everything from anon, authenticated and service_role first, on both tables", () => {
    for (const t of TABLES) {
      for (const role of ["anon", "authenticated", "service_role"]) expect(grants).toMatch(new RegExp(`revoke all on public\\.${t} from ${role}`, "i"));
    }
  });
  it("the service role: cursors SELECT, INSERT, UPDATE (no DELETE); reads SELECT, INSERT, UPDATE, DELETE; never TRUNCATE or ALL", () => {
    expect(grants).toMatch(/grant select, insert, update on public\.notification_cursors to service_role/i);
    expect(grants).toMatch(/grant select, insert, update, delete on public\.notification_reads to service_role/i);
    expect(grants).not.toMatch(/grant[^;]*\b(delete|truncate|all)\b[^;]*on public\.notification_cursors\b/i);
    expect(grants).not.toMatch(/grant[^;]*\b(truncate|references|trigger|all)\b[^;]*on public\.notification_reads\b/i);
  });
});

describe("guard: what the database refuses whoever writes", () => {
  it("attaches a before insert or update row trigger to each table, idempotently", () => {
    for (const t of TABLES) {
      expect(guard).toMatch(new RegExp(`drop trigger if exists ${t}_cr012_guard on public\\.${t}`, "i"));
      expect(guard).toMatch(new RegExp(`create trigger ${t}_cr012_guard\\s+before insert or update on public\\.${t}\\s+for each row execute function private\\.cr012_check_notification_owner\\(\\)`, "i"));
    }
  });
  it("the function is SECURITY DEFINER with a fixed search_path, reads through to_jsonb(new) and is not callable by users (the first file and the latest one that replaces it)", () => {
    for (const [fn, file] of [[guardFn, guard], [latestFn, stripSqlComments(latest?.sql ?? "")]] as const) {
      expect(fn).toMatch(/security definer/i);
      expect(fn).toMatch(/set search_path = ''/i);
      expect(fn).toMatch(/v_row jsonb := to_jsonb\(new\)/);
      expect(file).toMatch(/revoke all on function private\.cr012_check_notification_owner\(\) from public, anon, authenticated/i);
    }
  });
  it("needs an ACTIVE membership of that person in that organization (not invited, not removed, not another organization)", () => {
    for (const fn of [guardFn, latestFn]) {
      expect(fn).toMatch(/from public\.memberships m/);
      expect(fn).toMatch(/m\.org_id::text = v_row ->> 'org_id'/);
      expect(fn).toMatch(/m\.user_id::text = v_row ->> 'user_id'/);
      expect(fn).toMatch(/m\.status = 'active'/);
      expect(fn).toMatch(/v_row ->> 'org_id' is null or v_row ->> 'user_id' is null or not exists/);
    }
  });
  it("an update can never move a row to another person or organization", () => {
    for (const fn of [guardFn, latestFn]) {
      expect(fn).toMatch(/tg_op = 'UPDATE'/);
      expect(fn).toMatch(/v_row ->> 'org_id' is distinct from v_old ->> 'org_id' or v_row ->> 'user_id' is distinct from v_old ->> 'user_id'/);
    }
  });
  it("the first guard file keeps its own nine kinds (it is never edited); a later migration replaces the function when a kind is added", () => {
    expect(kindsOf(firstPattern)).toEqual(FIRST_NINE_KINDS);
    expect(latest?.name).toBeDefined();
    expect(latest!.name >= secCr012.find((m) => m.name.endsWith("_guard.sql"))!.name).toBe(true);
  });
  it("the key check applies to notification_reads and the LATEST definition of the function lists exactly the contract's kinds", () => {
    expect(latestFn).not.toBe("");
    expect(latestFn).toMatch(/tg_table_name = 'notification_reads'/);
    expect(latestFn).toMatch(/v_row ->> 'event_key' is null/);
    expect(kindsOf(keyPattern).sort()).toEqual([...NOTIFICATION_KINDS].sort());
  });
  it("the key pattern accepts and refuses exactly what the contract's NotificationKey does", () => {
    expect(keyPattern).not.toBe("");
    const re = new RegExp(keyPattern); // the pattern uses only syntax that means the same in PostgreSQL and JavaScript
    const RUN = "0f0f0f0f-0000-4000-8000-000000000001";
    const samples = [
      ...NOTIFICATION_KINDS.map((k) => `${k}:${RUN}`),
      `unknown:${RUN}`, `research_finished:${RUN.toUpperCase()}`, `Research_finished:${RUN}`, "research_finished:run_1", `research_finished:${RUN} `, ` research_finished:${RUN}`,
      `research_finished:${RUN}\n`, `research_finished:${RUN}:x`, `research_finished:${RUN.slice(0, -1)}`, `research_finished:${RUN}0`, `research_finished${RUN}`, "", `hold_placed:${RUN.replace(/-/g, "")}`,
    ];
    for (const s of samples) expect(re.test(s), JSON.stringify(s)).toBe(NotificationKey.safeParse(s).success);
  });
});
