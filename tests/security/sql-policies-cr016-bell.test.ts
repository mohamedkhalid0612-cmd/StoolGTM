/**
 * Offline SQL review tests (CR-016 phase E2, the bell's read-mark guard): the new migration 20261216010000_sec_cr016_bell_guard.sql replaces
 * private.cr012_check_notification_owner() with the same body as the CR-012 and CR-015 guards and two more kinds, `linkedin_needs_person` and `linkedin_connection_accepted`, in the key
 * pattern (twelve kinds in all). Source of truth: project-docs/cr016-kickoff.md and lib/contracts/notifications.ts (NOTIFICATION_KINDS, NotificationKey).
 *
 * HONEST SCOPE: nothing here runs the SQL. The tests read the migration text: the key pattern lists exactly the contract's kinds and accepts and refuses what NotificationKey does (the
 * pattern uses only syntax that means the same in PostgreSQL and JavaScript), the rest of the function is the earlier guards' function word for word, and the security properties are the
 * same (SECURITY DEFINER, empty search_path, not callable by API roles, triggers re-created idempotently). The live proof needs the migration applied (the owner's separate yes):
 * rls-cr012.test.ts then also accepts a key of each new kind.
 * CR-018 phase F3: the function is replaced once more by 20261217030300_be_cr018_bell_reply_kinds_guard.sql (fourteen kinds, own test file sql-policies-cr018-f3.test.ts). This file keeps proving
 * what ITS migration did: it lists exactly the twelve kinds of that day (a migration that was applied is never edited), and the later file is the one that lists the contract's fourteen.
 */
import { describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS, NotificationKey } from "@/lib/contracts/notifications";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const FILE = "20261216010000_sec_cr016_bell_guard.sql";
const FIRST_FILE = "20261208030100_sec_cr012_notifications_guard.sql";
const PREVIOUS_FILE = "20261215050000_sec_cr015_bell_follow_up_guard.sql";
const LINKEDIN_TABLE_FILE = "20261215150000_be_cr016_linkedin_tables.sql";
const NEW_KINDS = ["linkedin_needs_person", "linkedin_connection_accepted"] as const;
/** The two kinds CR-018 phase F3 added after this file's migration (the contract has them since). */
const LATER_KINDS = ["reply_needs_you", "meeting_booked"] as const;
/** The twelve kinds of 2026-12-16, as this file's migration lists them. */
const TWELVE_KINDS = NOTIFICATION_KINDS.filter((k) => !(LATER_KINDS as readonly string[]).includes(k));
const migrations = readMigrations();
const raw = migrations.find((m) => m.name === FILE)?.sql ?? "";
const sql = stripSqlComments(raw);
const firstSql = stripSqlComments(migrations.find((m) => m.name === FIRST_FILE)?.sql ?? "");
const previousSql = stripSqlComments(migrations.find((m) => m.name === PREVIOUS_FILE)?.sql ?? "");
const FUNCTION_DEFINITION = /create or replace function private\.cr012_check_notification_owner[\s\S]*?\$\$;/i;
const KEY_PATTERN = /!~ '(\^[^']+\$)'/;
const fn = FUNCTION_DEFINITION.exec(sql)?.[0] ?? "";
const firstFn = FUNCTION_DEFINITION.exec(firstSql)?.[0] ?? "";
const previousFn = FUNCTION_DEFINITION.exec(previousSql)?.[0] ?? "";
const keyPattern = KEY_PATTERN.exec(fn)?.[1] ?? "";
const firstPattern = KEY_PATTERN.exec(firstFn)?.[1] ?? "";
const previousPattern = KEY_PATTERN.exec(previousFn)?.[1] ?? "";
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const kindsOf = (pattern: string) => /\^\(([^)]+)\)/.exec(pattern)?.[1].split("|") ?? [];

describe("CR-016 phase E2 migration: the file", () => {
  it("is a new file that sorts after the CR-012 guard, the CR-015 bell guard and the LinkedIn tables; the function is defined three times up to this file (CR-018 phase F3 defines it a fourth time, later)", () => {
    expect(raw).not.toBe("");
    expect(firstSql).not.toBe("");
    expect(previousSql).not.toBe("");
    for (const earlier of [FIRST_FILE, PREVIOUS_FILE, LINKEDIN_TABLE_FILE]) expect(earlier < FILE, earlier).toBe(true);
    const definers = migrations.filter((m) => FUNCTION_DEFINITION.test(stripSqlComments(m.sql))).map((m) => m.name);
    expect(definers.filter((n) => n <= FILE)).toEqual([FIRST_FILE, PREVIOUS_FILE, FILE]); // the old files are never edited: a later file replaces the function (create or replace)
    for (const later of definers.filter((n) => n > FILE)) expect(later, later).toMatch(/_cr018_/);
  });

  it("says in its header that it is NOT APPLIED, why it is a new file, and what it does not check", () => {
    expect(raw).toMatch(/NOT APPLIED/);
    expect(raw).toMatch(/never edited/);
    expect(raw).toMatch(/NOT checked here \(code only/);
    for (const kind of NEW_KINDS) expect(raw).toContain(kind);
  });

  it("creates no table, index, policy or grant, and never switches row level security off: it only replaces one function and re-attaches two triggers", () => {
    expect(createdTables(raw)).toEqual([]);
    expect(parsePolicies(raw)).toEqual([]);
    expect(sql).not.toMatch(/\bcreate\s+(table|index|unique\s+index|policy|type)\b/i);
    expect(sql).not.toMatch(/\bgrant\b/i);
    expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
    expect(sql).not.toMatch(/\b(drop\s+table|truncate|alter\s+table)\b/i);
    expect(sql).not.toMatch(/linkedin_tasks|outreach_contacts/); // the tables the two keys point into are untouched here (a comment names them; the statements do not)
  });

  it("needs no new index: the LinkedIn tables' own migration already has the (org_id, state ...) indexes that the bell reads through", () => {
    const tables = stripSqlComments(migrations.find((m) => m.name === LINKEDIN_TABLE_FILE)?.sql ?? "");
    expect(tables).toMatch(/create index if not exists linkedin_tasks_org_state_idx on public\.linkedin_tasks \(org_id, state, queued_at\)/i);
    expect(tables).toMatch(/create index if not exists outreach_contacts_org_state_idx on public\.outreach_contacts \(org_id, connection_state, last_request_at\)/i);
  });

  it("is applied by no earlier file: the two new kinds are in no migration's key pattern before this one", () => {
    for (const m of migrations.filter((x) => x.name < FILE)) {
      const pattern = KEY_PATTERN.exec(stripSqlComments(m.sql))?.[1];
      if (pattern === undefined) continue;
      for (const kind of NEW_KINDS) expect(kindsOf(pattern), `${m.name}: ${kind}`).not.toContain(kind);
    }
  });
});

describe("CR-016 phase E2 migration: the key pattern", () => {
  it("is applied to notification_reads and lists exactly the twelve kinds of that day (the contract's fourteen without the two CR-018 kinds), the two LinkedIn kinds included", () => {
    expect(fn).not.toBe("");
    expect(fn).toMatch(/tg_table_name = 'notification_reads'/);
    expect(fn).toMatch(/v_row ->> 'event_key' is null/);
    const kinds = kindsOf(keyPattern);
    expect(kinds.sort()).toEqual([...TWELVE_KINDS].sort());
    for (const kind of NEW_KINDS) expect(kinds).toContain(kind);
    for (const kind of LATER_KINDS) expect(kinds, `${kind} is the later file's`).not.toContain(kind);
    expect(TWELVE_KINDS).toHaveLength(12);
    expect(NOTIFICATION_KINDS).toHaveLength(14);
  });

  it("accepts and refuses exactly what the contract's NotificationKey does", () => {
    expect(keyPattern).not.toBe("");
    const re = new RegExp(keyPattern);
    const ID = "0a0a0a0a-0000-4000-8000-000000000001";
    const samples = [
      ...TWELVE_KINDS.map((k) => `${k}:${ID}`),
      ...NEW_KINDS.flatMap((k) => [
        `${k}:${ID.toUpperCase()}`, `${k}:task_1`, `${k}:${ID} `, ` ${k}:${ID}`, `${k}:${ID}\n`, `${k}:${ID}:x`, `${k}:${ID.slice(0, -1)}`, `${k}${ID}`, `${k.toUpperCase()}:${ID}`,
        `${k}_x:${ID}`, `${k}s:${ID}`, `x_${k}:${ID}`, `${k.replace(/_/g, "-")}:${ID}`, `${k.replace(/_/g, " ")}:${ID}`, `${k}:${ID.replace(/-/g, "")}`, `${k}:`, `${k}:${ID},${k}:${ID}`,
      ]),
      "linkedin:" + ID, "linkedin_needs:" + ID, "linkedin_connection:" + ID, "linkedin_connected:" + ID, "linkedin_needs_person_linkedin_connection_accepted:" + ID, `unknown:${ID}`, "",
    ];
    for (const s of samples) expect(re.test(s), JSON.stringify(s)).toBe(NotificationKey.safeParse(s).success);
    for (const kind of LATER_KINDS) expect(re.test(`${kind}:${ID}`), `this file's pattern refuses ${kind}: that is why the function is replaced again`).toBe(false);
    for (const kind of NEW_KINDS) {
      expect(re.test(`${kind}:${ID}`)).toBe(true);
      expect(new RegExp(previousPattern).test(`${kind}:${ID}`), `the CR-015 pattern refuses ${kind}: that is why the function is replaced`).toBe(false);
      expect(new RegExp(firstPattern).test(`${kind}:${ID}`)).toBe(false);
    }
  });

  it("keeps every kind the CR-015 pattern had, in the same order, and adds only the two new ones at the end", () => {
    expect(previousPattern).not.toBe("");
    expect(kindsOf(keyPattern)).toEqual([...kindsOf(previousPattern), ...NEW_KINDS]);
    expect(keyPattern.replace(`|${NEW_KINDS.join("|")}`, "")).toBe(previousPattern);
  });
});

describe("CR-016 phase E2 migration: the function is the earlier guards' function with two more kinds", () => {
  it("is word for word the CR-015 file's function, and the CR-012 file's, apart from the key pattern", () => {
    expect(squash(fn.replace(keyPattern, "PATTERN"))).toBe(squash(previousFn.replace(previousPattern, "PATTERN")));
    expect(squash(fn.replace(keyPattern, "PATTERN"))).toBe(squash(firstFn.replace(firstPattern, "PATTERN")));
    expect(previousPattern).not.toBe(keyPattern);
  });

  it("keeps the security properties: SECURITY DEFINER, empty search_path, reads through to_jsonb(new), not callable by API roles, every refusal a check violation", () => {
    expect(fn).toMatch(/\bsecurity definer\b/i);
    expect(fn).toMatch(/set search_path = ''/i);
    expect(fn).toMatch(/v_row jsonb := to_jsonb\(new\)/);
    expect(fn).toMatch(/\blanguage plpgsql\b/i);
    expect(sql).toMatch(/revoke all on function private\.cr012_check_notification_owner\(\) from public, anon, authenticated/i);
    const raises = fn.match(/raise exception/gi) ?? [];
    expect(raises).toHaveLength(3);
    expect((fn.match(/using errcode = '23514'/g) ?? []).length).toBe(raises.length);
  });

  it("still needs an ACTIVE membership of that person in that organization, and an update still cannot move a row to another person or organization", () => {
    expect(fn).toMatch(/from public\.memberships m/);
    expect(fn).toMatch(/m\.org_id::text = v_row ->> 'org_id'/);
    expect(fn).toMatch(/m\.user_id::text = v_row ->> 'user_id'/);
    expect(fn).toMatch(/m\.status = 'active'/);
    expect(fn).toMatch(/v_row ->> 'org_id' is distinct from v_old ->> 'org_id' or v_row ->> 'user_id' is distinct from v_old ->> 'user_id'/);
  });

  it("dollar quotes and the begin/end are balanced (a cheap syntax sanity check; the SQL is not executed here)", () => {
    expect((sql.match(/\$\$/g) ?? []).length % 2).toBe(0);
    expect((fn.match(/\bbegin\b/gi) ?? []).length).toBe(1);
    expect((fn.match(/^end;/gim) ?? []).length).toBe(1);
    expect((fn.match(/(?<!end\s)\bif\b/gi) ?? []).length).toBe((fn.match(/\bend if\b/gi) ?? []).length);
  });
});

describe("CR-016 phase E2 migration: the two triggers are re-created idempotently", () => {
  it("each table gets its before insert or update row trigger again, behind to_regclass, with drop trigger if exists first (safe when the tables are missing)", () => {
    for (const t of ["notification_cursors", "notification_reads"]) {
      expect(sql).toMatch(new RegExp(`to_regclass\\('public\\.${t}'\\) is not null`));
      expect(sql).toMatch(new RegExp(`drop trigger if exists ${t}_cr012_guard on public\\.${t}`, "i"));
      expect(sql).toMatch(new RegExp(`create trigger ${t}_cr012_guard\\s+before insert or update on public\\.${t}\\s+for each row execute function private\\.cr012_check_notification_owner\\(\\)`, "i"));
    }
    const outside = sql.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "").replace(fn, "");
    expect(outside).not.toMatch(/public\.notification_|create\s+trigger/i);
  });
});
