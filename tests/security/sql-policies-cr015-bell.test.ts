/**
 * Offline SQL review tests (CR-015 phase B, the bell's read-mark guard): the new migration 20261215050000_sec_cr015_bell_follow_up_guard.sql replaces
 * private.cr012_check_notification_owner() with the same body as the CR-012 guard and one more kind, `follow_up_due`, in the key pattern. Source of truth:
 * project-docs/cr015-kickoff.md ("Phase B design" item 2) and lib/contracts/notifications.ts (NOTIFICATION_KINDS, NotificationKey).
 *
 * HONEST SCOPE: nothing here runs the SQL. The tests read the migration text: the key pattern lists exactly the contract's kinds and accepts and refuses what
 * NotificationKey does (the pattern uses only syntax that means the same in PostgreSQL and JavaScript), the rest of the function is the CR-012 function word for word, and the
 * security properties are the same (SECURITY DEFINER, empty search_path, not callable by API roles, triggers re-created idempotently). The live proof needs the migration applied
 * (the owner's separate yes): rls-cr012.test.ts then also accepts a follow_up_due key.
 * CR-016 phase E2: the function is replaced once more by 20261216010000_sec_cr016_bell_guard.sql (twelve kinds, own test file sql-policies-cr016-bell.test.ts). This file keeps proving what
 * ITS migration did: it lists exactly the ten kinds of that day (a migration that was applied is never edited), and the later file is the one that lists the contract's twelve.
 */
import { describe, expect, it } from "vitest";
import { NOTIFICATION_KINDS, NotificationKey } from "@/lib/contracts/notifications";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const FILE = "20261215050000_sec_cr015_bell_follow_up_guard.sql";
const FIRST_FILE = "20261208030100_sec_cr012_notifications_guard.sql";
const NEXT_FILE = "20261216010000_sec_cr016_bell_guard.sql"; // CR-016 phase E2: replaces the function again, with twelve kinds
/** The ten kinds of 2026-12-15, as this file's migration lists them (the contract has two more since CR-016 phase E2). */
const TEN_KINDS = [
  "research_finished", "discovery_finished", "discovery_failed", "discovery_confirmed", "import_finished", "import_failed", "hold_placed", "hold_released", "offer_selected",
  "follow_up_due",
] as const;
const OUTREACH_GUARD_FILE = "20261215030000_sec_cr015_outreach_guard.sql";
const OUTREACH_TABLE_FILE = "20261215010000_be_cr015_outreach_messages.sql";
const migrations = readMigrations();
const raw = migrations.find((m) => m.name === FILE)?.sql ?? "";
const sql = stripSqlComments(raw);
const firstSql = stripSqlComments(migrations.find((m) => m.name === FIRST_FILE)?.sql ?? "");
const FUNCTION_DEFINITION = /create or replace function private\.cr012_check_notification_owner[\s\S]*?\$\$;/i;
const KEY_PATTERN = /!~ '(\^[^']+\$)'/;
const fn = FUNCTION_DEFINITION.exec(sql)?.[0] ?? "";
const firstFn = FUNCTION_DEFINITION.exec(firstSql)?.[0] ?? "";
const keyPattern = KEY_PATTERN.exec(fn)?.[1] ?? "";
const firstPattern = KEY_PATTERN.exec(firstFn)?.[1] ?? "";
const squash = (text: string) => text.replace(/\s+/g, " ").trim();

describe("CR-015 phase B migration: the file", () => {
  it("is a new file that sorts after the CR-012 guard and after phase A's two migrations; the CR-012 guard defines the function once and this file replaces it (and CR-016 phase E2 replaces it again)", () => {
    expect(raw).not.toBe("");
    expect(firstSql).not.toBe("");
    for (const earlier of [FIRST_FILE, OUTREACH_TABLE_FILE, OUTREACH_GUARD_FILE]) expect(earlier < FILE, earlier).toBe(true);
    const definers = migrations.filter((m) => FUNCTION_DEFINITION.test(stripSqlComments(m.sql))).map((m) => m.name);
    // the old file is never edited: a later file replaces the function (create or replace). CR-018 phase F3 replaces it a fourth time (sql-policies-cr018-f3.test.ts): later definers sort after the CR-016 one.
    expect(definers.filter((n) => n <= NEXT_FILE)).toEqual([FIRST_FILE, FILE, NEXT_FILE]);
    for (const later of definers.filter((n) => n > NEXT_FILE)) expect(later, later).toMatch(/_cr018_/);
    expect(FILE < NEXT_FILE).toBe(true);
  });

  it("says in its header that it is NOT APPLIED, why it is a new file, and what it does not check", () => {
    expect(raw).toMatch(/NOT APPLIED/);
    expect(raw).toMatch(/never edited/);
    expect(raw).toMatch(/NOT checked here \(code only/);
    expect(raw).toMatch(/follow_up_due/);
  });

  it("creates no table, index, policy or grant, and never switches row level security off: it only replaces one function and re-attaches two triggers", () => {
    expect(createdTables(raw)).toEqual([]);
    expect(parsePolicies(raw)).toEqual([]);
    expect(sql).not.toMatch(/\bcreate\s+(table|index|unique\s+index|policy|type)\b/i);
    expect(sql).not.toMatch(/\bgrant\b/i);
    expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
    expect(sql).not.toMatch(/\b(drop\s+table|truncate|alter\s+table)\b/i);
    expect(sql).not.toMatch(/outreach_messages/); // the table the key points into is untouched here (a comment names it; the statements do not)
  });

  it("needs no new index: phase A's migration already has the (org_id, follow_up_on) index for rows without an outcome that the bell reads", () => {
    const phaseA = stripSqlComments(migrations.find((m) => m.name === OUTREACH_TABLE_FILE)?.sql ?? "");
    expect(phaseA).toMatch(/create index if not exists outreach_messages_org_follow_up_idx on public\.outreach_messages \(org_id, follow_up_on\) where outcome is null/i);
  });
});

describe("CR-015 phase B migration: the key pattern", () => {
  it("is applied to notification_reads and lists exactly the ten kinds of that day (the contract's first ten), follow_up_due included", () => {
    expect(fn).not.toBe("");
    expect(fn).toMatch(/tg_table_name = 'notification_reads'/);
    expect(fn).toMatch(/v_row ->> 'event_key' is null/);
    const kinds = /\^\(([^)]+)\)/.exec(keyPattern)?.[1].split("|") ?? [];
    expect(kinds.sort()).toEqual([...TEN_KINDS].sort());
    expect(kinds).toContain("follow_up_due");
    expect([...NOTIFICATION_KINDS].slice(0, TEN_KINDS.length)).toEqual([...TEN_KINDS]); // the contract keeps these ten first; its two newer kinds are the later file's (sql-policies-cr016-bell.test.ts)
  });

  it("accepts and refuses what the contract's NotificationKey does for these ten kinds, and the two newer kinds are not in it (the later file adds them)", () => {
    expect(keyPattern).not.toBe("");
    const re = new RegExp(keyPattern);
    const ID = "0a0a0a0a-0000-4000-8000-000000000001";
    for (const k of NOTIFICATION_KINDS.filter((x) => !(TEN_KINDS as readonly string[]).includes(x))) expect(re.test(`${k}:${ID}`), k).toBe(false); // that is why the function is replaced again
    const samples = [
      ...TEN_KINDS.map((k) => `${k}:${ID}`),
      `follow_up_due:${ID.toUpperCase()}`, "follow_up_due:msg_1", `follow_up_due:${ID} `, ` follow_up_due:${ID}`, `follow_up_due:${ID}\n`, `follow_up_due:${ID}:x`, `follow_up_due:${ID.slice(0, -1)}`,
      `follow_up_due${ID}`, `Follow_up_due:${ID}`, `follow_up:${ID}`, `follow_up_due_x:${ID}`, `follow_up_dues:${ID}`, `unknown:${ID}`, `follow-up-due:${ID}`, `follow_up_due:${ID.replace(/-/g, "")}`, "follow_up_due:", "",
    ];
    for (const s of samples) expect(re.test(s), JSON.stringify(s)).toBe(NotificationKey.safeParse(s).success);
    expect(re.test(`follow_up_due:${ID}`)).toBe(true);
    expect(new RegExp(firstPattern).test(`follow_up_due:${ID}`)).toBe(false); // the old pattern refuses it: that is why the function is replaced
  });
});

describe("CR-015 phase B migration: the function is the CR-012 guard with one more kind", () => {
  it("is word for word the first file's function, apart from the key pattern", () => {
    expect(squash(fn.replace(keyPattern, "PATTERN"))).toBe(squash(firstFn.replace(firstPattern, "PATTERN")));
    expect(firstPattern).not.toBe(keyPattern);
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

describe("CR-015 phase B migration: the two triggers are re-created idempotently", () => {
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
