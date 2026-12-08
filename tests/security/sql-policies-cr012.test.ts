/**
 * Offline SQL review tests (WS-SEC CR-012, plan 4.6; AC68 "users cannot read or write the two tables directly"): notification_cursors and
 * notification_reads hold each person's read state. No user (not even an admin, never anon) has any privilege or policy on them; only the
 * server (service role) reads and writes them, filtered by the signed-in user and organization; the guard trigger refuses a row whose person
 * has no active membership in its organization, a row moved to another person or organization, and a key that is not `kind:uuid`.
 * No database needed. Source of truth: project-docs/cr012-kickoff.md decision 4 and lib/contracts/notifications.ts.
 * Live proof: tests/security/rls-cr012.test.ts (skips without credentials).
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
const keyPattern = /!~ '(\^[^']+\$)'/.exec(guardFn)?.[1] ?? "";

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
  it("the function is SECURITY DEFINER with a fixed search_path, reads through to_jsonb(new) and is not callable by users", () => {
    expect(guardFn).toMatch(/security definer/i);
    expect(guardFn).toMatch(/set search_path = ''/i);
    expect(guardFn).toMatch(/v_row jsonb := to_jsonb\(new\)/);
    expect(guard).toMatch(/revoke all on function private\.cr012_check_notification_owner\(\) from public, anon, authenticated/i);
  });
  it("needs an ACTIVE membership of that person in that organization (not invited, not removed, not another organization)", () => {
    expect(guardFn).toMatch(/from public\.memberships m/);
    expect(guardFn).toMatch(/m\.org_id::text = v_row ->> 'org_id'/);
    expect(guardFn).toMatch(/m\.user_id::text = v_row ->> 'user_id'/);
    expect(guardFn).toMatch(/m\.status = 'active'/);
    expect(guardFn).toMatch(/v_row ->> 'org_id' is null or v_row ->> 'user_id' is null or not exists/);
  });
  it("an update can never move a row to another person or organization", () => {
    expect(guardFn).toMatch(/tg_op = 'UPDATE'/);
    expect(guardFn).toMatch(/v_row ->> 'org_id' is distinct from v_old ->> 'org_id' or v_row ->> 'user_id' is distinct from v_old ->> 'user_id'/);
  });
  it("the key check applies to notification_reads and lists exactly the contract's nine kinds", () => {
    expect(guardFn).toMatch(/tg_table_name = 'notification_reads'/);
    expect(guardFn).toMatch(/v_row ->> 'event_key' is null/);
    const kinds = /\^\(([^)]+)\)/.exec(keyPattern)?.[1].split("|") ?? [];
    expect(kinds.sort()).toEqual([...NOTIFICATION_KINDS].sort());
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
