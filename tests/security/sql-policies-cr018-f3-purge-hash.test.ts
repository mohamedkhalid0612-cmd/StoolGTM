/**
 * Offline SQL review tests (CR-018 phase F3, review fix 4): 20261217060000_be_cr018_replies_purge_hash.sql, NOT APPLIED. The retention job now removes a reply's HASH with its text (a short text can be
 * guessed back from its SHA-256), so `replies.text_hash` may be null and the guard of the table lets it become null, with the text and only then.
 *
 * HONEST SCOPE: nothing here runs the SQL and nothing parses it (there is no SQL parser in this repository). The tests read the migration text and prove what the text can show: the column becomes
 * nullable, the hex check keeps its shape and accepts null, a null hash needs a null text, the guard is the earlier guard word for word except the identity list and one marked rule, the security
 * properties of the function are unchanged, the old rows are cleaned, and no earlier migration was edited. The live proof (the refusals with the service role) needs the migration applied, which needs
 * the owner's separate yes.
 */
import { describe, expect, it } from "vitest";
import { readMigrations, stripSqlComments } from "@/lib/security/sql";

const FILE = "20261217060000_be_cr018_replies_purge_hash.sql";
const TABLE_FILE = "20261217030000_be_cr018_replies.sql";
const GUARD_FILE = "20261217030100_be_cr018_replies_guard.sql";
const REPLY_FN = "cr018_check_replies";
const RAISE = /raise exception\s+'(?:[^']|'')*'[^;]*;/gi;

const migrations = readMigrations();
const raw = (name: string): string => migrations.find((m) => m.name === name)?.sql ?? "";
const sql = (name: string): string => stripSqlComments(raw(name));
const squash = (s: string): string => s.replace(/\s+/g, " ").trim();
const fnOf = (text: string, name: string): string => new RegExp(`create or replace function private\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`, "i").exec(text)?.[0] ?? "";

const NEW_RULE_START = "-- the hash never changes, except that it goes to null together with the text";
const NEW_RULE_END = "-- the message it follows never changes";

describe("the file: new, later than every applied file of the phase, never applied, edits no earlier file", () => {
  it("exists, is named _be_cr018_, sorts after 20261217050100 and says in its header that it is NOT APPLIED and what it changes", () => {
    expect(raw(FILE)).not.toBe("");
    expect(FILE).toMatch(/^20261217[0-9]{6}_be_cr018_[a-z_]+\.sql$/);
    expect(FILE >= "20261217060000").toBe(true);
    const names = migrations.map((m) => m.name).sort();
    for (const earlier of names.filter((n) => n !== FILE && n.startsWith("20261217") && n < FILE)) expect(earlier < FILE, earlier).toBe(true);
    expect(raw(FILE).split("\n")[0]).toMatch(/^-- CR-018 phase F3 \(WS-BE-2\)/);
    expect(raw(FILE)).toMatch(/NOT APPLIED/);
    expect(raw(FILE)).toMatch(/text_hash/);
  });

  it("the two earlier replies files are untouched by it: it creates no table and replaces only the guard function", () => {
    const s = sql(FILE);
    expect(s).not.toMatch(/create table/i);
    expect(s).not.toMatch(/\b(drop\s+table|truncate|delete\s+from)\b/i);
    expect(s).not.toMatch(/disable\s+row\s+level\s+security/i);
    expect(s).not.toMatch(/\bgrant\b/i);
    expect(s).not.toMatch(/create policy/i);
    expect(s.match(/create or replace function [a-z0-9_.]+\(/gi)).toHaveLength(1);
    expect(s).toMatch(/create or replace function private\.cr018_check_replies\(\)/i);
  });

  it("is idempotent: drop not null, drop constraint if exists before each add, create or replace, drop trigger if exists, and an update that finds nothing the second time", () => {
    const s = sql(FILE);
    expect(s).toMatch(/alter column text_hash drop not null/i);
    expect(s).toMatch(/drop constraint if exists replies_text_hash_chk;\s*alter table public\.replies add constraint replies_text_hash_chk/i);
    expect(s).toMatch(/drop constraint if exists replies_hash_needs_text_chk;\s*alter table public\.replies add constraint replies_hash_needs_text_chk/i);
    expect(s).toMatch(/drop trigger if exists replies_cr018_guard/i);
    expect(s).toMatch(/update public\.replies set text_hash = null where text is null and text_hash is not null;/i);
  });
});

describe("the column and its checks", () => {
  it("text_hash may be null; the hex check still demands 64 lower-case hex characters for a value; a null hash needs a null text", () => {
    const s = squash(sql(FILE));
    expect(s).toContain("check (text_hash is null or text_hash ~ '^[0-9a-f]{64}$')");
    expect(s).toContain("check (text_hash is not null or text is null)");
    // the original check is the strict one this file relaxes (the old file is not edited)
    expect(squash(sql(TABLE_FILE))).toContain("check (text_hash ~ '^[0-9a-f]{64}$')");
    expect(squash(sql(TABLE_FILE))).toContain("text_hash text not null");
  });

  it("keeps the unique key as it was (a null never collides in a unique key, so the key still stops a duplicate of a live text) and adds no index", () => {
    expect(sql(FILE)).not.toMatch(/\bunique\s*\(|add constraint\s+\w+\s+unique/i);
    expect(sql(FILE)).not.toMatch(/create (?:unique )?index/i);
    expect(squash(sql(TABLE_FILE))).toContain("constraint replies_contact_text_key unique (org_id, contact_id, text_hash)");
  });

  it("the column comment says the hash goes with the text", () => {
    expect(raw(FILE)).toMatch(/comment on column public\.replies\.text_hash is '[^']*Null once the text is removed[^']*'/);
  });
});

describe("the guard: the earlier function, the identity list one name shorter, and one marked rule", () => {
  const before = fnOf(raw(GUARD_FILE), REPLY_FN);
  const after = fnOf(raw(FILE), REPLY_FN);

  it("both definitions exist", () => {
    expect(before).not.toBe("");
    expect(after).not.toBe("");
  });

  it("text_hash leaves the never-changes list and nothing else in the list changes", () => {
    expect(before).toMatch(/v_identity constant text\[\] := array\['id', 'org_id', 'company_id', 'contact_id', 'text_hash', 'received_at', 'created_at'\];/);
    expect(after).toMatch(/v_identity constant text\[\] := array\['id', 'org_id', 'company_id', 'contact_id', 'received_at', 'created_at'\];/);
  });

  it("the new rule: the hash may only become null, and only when the row's text is null too; any other change is refused with a fixed sentence", () => {
    const rule = after.slice(after.indexOf(NEW_RULE_START), after.indexOf(NEW_RULE_END));
    expect(rule).not.toBe("");
    expect(squash(rule)).toContain("if v_row -> 'text_hash' is distinct from v_old -> 'text_hash' and (v_row ->> 'text_hash' is not null or v_row ->> 'text' is not null) then");
    expect(squash(rule)).toContain("raise exception 'reply field text_hash cannot be changed' using errcode = '23514';");
  });

  it("outside that rule and the identity list it is the earlier function word for word (every other refusal is unchanged)", () => {
    const cut = after.slice(0, after.indexOf(NEW_RULE_START)) + after.slice(after.indexOf(NEW_RULE_END));
    const norm = (s: string): string =>
      squash(s.replace("array['id', 'org_id', 'company_id', 'contact_id', 'received_at', 'created_at']", "array['id', 'org_id', 'company_id', 'contact_id', 'text_hash', 'received_at', 'created_at']"));
    expect(norm(cut)).toBe(norm(before));
  });

  it("keeps the security properties: SECURITY DEFINER, empty search_path, revoked from the API roles, every refusal a fixed-sentence check violation, the trigger re-created behind to_regclass", () => {
    expect(after).toMatch(/security definer/i);
    expect(after).toMatch(/set search_path = ''/i);
    expect(sql(FILE)).toMatch(/revoke all on function private\.cr018_check_replies\(\) from public, anon, authenticated;/i);
    const raises = after.match(RAISE) ?? [];
    expect(raises.length).toBeGreaterThan(10);
    for (const r of raises) {
      expect(r, r).toMatch(/using errcode = '23514';$/);
      const args = /raise exception\s+'(?:[^']|'')*'(.*?) using errcode/i.exec(r)?.[1] ?? "";
      expect(args.trim() === "" || args.trim() === ", v_field", r).toBe(true);
    }
    expect(after).not.toMatch(/\braise\s+(?:notice|warning|info|log|debug)\b/i);
    expect(sql(FILE)).toMatch(/to_regclass\('public\.replies'\) is not null/i);
    expect(sql(FILE)).toMatch(/create trigger replies_cr018_guard\s+before insert or update on public\.replies\s+for each row execute function private\.cr018_check_replies\(\)/i);
  });

  it("dollar quotes and begin/end are balanced (a cheap syntax sanity check; the SQL is not executed here)", () => {
    const s = sql(FILE);
    expect((s.match(/\$\$/g) ?? []).length % 2).toBe(0);
    expect((after.match(/\bbegin\b/gi) ?? []).length).toBe(1);
    expect((after.match(/^end;/gim) ?? []).length).toBe(1);
    expect((after.match(/(?<!end\s)\bif\b/gi) ?? []).length).toBe((after.match(/\bend if\b/gi) ?? []).length);
  });

  it("the old rows are cleaned AFTER the guard is replaced and the trigger attached (so the update runs under the new rule)", () => {
    const s = sql(FILE);
    expect(s.indexOf("update public.replies set text_hash = null")).toBeGreaterThan(s.indexOf("create trigger replies_cr018_guard"));
    expect(s.indexOf("create trigger replies_cr018_guard")).toBeGreaterThan(s.indexOf("create or replace function private.cr018_check_replies"));
  });
});
