/**
 * Offline SQL review tests (WS-SEC CR-008 Phase 1): company_mentions and company_social_links are read by users and written by the server only,
 * insert-only, and the guard trigger refuses personal profiles, bad URLs, long snippets and rows that disagree about their organization.
 * No database needed. Source of truth: project-docs/cr008-kickoff.md decisions 4, 5, 7 and lib/contracts/mentions.ts.
 * Live proof: tests/security/rls-cr008.test.ts (skips without credentials).
 *
 * ASSUMPTIONS (WS-BE lands in parallel; coordinator please check against the BE migration): tables `company_mentions` and `company_social_links`
 * with the kickoff column names; the BE migration (block 20261202010000) sorts before this one and adds the SELECT policies; this file adds none.
 */
import { describe, expect, it } from "vitest";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const migrations = readMigrations();
const secCr008 = migrations.filter((m) => /_sec_cr008_/.test(m.name));
const grants = stripSqlComments(secCr008.find((m) => m.name.includes("mentions_grants"))!.sql);
const guard = stripSqlComments(secCr008.find((m) => m.name.endsWith("mentions_guard.sql"))!.sql);
const urlFn = /create or replace function private\.cr008_url_problem[\s\S]*?\$\$;/i.exec(guard)?.[0] ?? "";
const mentionFn = /create or replace function private\.cr008_check_company_mentions[\s\S]*?\$\$;/i.exec(guard)?.[0] ?? "";
const linkFn = /create or replace function private\.cr008_check_company_social_links[\s\S]*?\$\$;/i.exec(guard)?.[0] ?? "";

describe("sec CR-008 migrations: files", () => {
  it("use the WS-SEC block 20261202030000-20261202039999, grants before guard", () => {
    expect(secCr008.length).toBe(2);
    for (const m of secCr008) {
      const ts = Number(m.name.slice(0, 14));
      expect(ts).toBeGreaterThanOrEqual(20261202030000);
      expect(ts).toBeLessThanOrEqual(20261202039999);
    }
    expect(secCr008.map((m) => m.name)).toEqual([...secCr008.map((m) => m.name)].sort());
  });
  it("create no tables, add no policy, never disable RLS, never grant to anon or public", () => {
    expect(createdTables(secCr008.map((m) => m.sql).join("\n;\n"))).toEqual([]);
    expect(secCr008.flatMap((m) => parsePolicies(m.sql))).toEqual([]);
    for (const m of secCr008) {
      const sql = stripSqlComments(m.sql);
      expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
      expect(sql.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public)\b/i);
    }
  });
  it("sort after the WS-BE migration they depend on (when it exists in the tree)", () => {
    for (const m of migrations.filter((x) => /_be_cr008_/.test(x.name))) expect(m.name < secCr008[0].name, m.name).toBe(true);
  });
  it("are safe when the WS-BE tables are missing: every table statement sits behind to_regclass", () => {
    for (const t of ["company_mentions", "company_social_links"]) {
      expect(grants).toMatch(new RegExp(`to_regclass\\('public\\.${t}'\\) is not null`));
      expect(guard).toMatch(new RegExp(`to_regclass\\('public\\.${t}'\\) is not null`));
    }
    const outside = (s: string) => s.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "");
    expect(outside(grants)).not.toMatch(/public\.company_/);
    expect(outside(guard)).not.toMatch(/create\s+trigger|\bgrant\b|\balter\b/i);
  });
});

describe("mentions tables grants: users read, the server inserts (ERR-CO-025)", () => {
  it("authenticated gets SELECT and nothing else on both tables; every other privilege is revoked first, anon too", () => {
    for (const t of ["company_mentions", "company_social_links"]) {
      expect(grants).toMatch(new RegExp(`revoke all on public\\.${t} from authenticated`, "i"));
      expect(grants).toMatch(new RegExp(`revoke all on public\\.${t} from anon`, "i"));
      expect(grants).toMatch(new RegExp(`grant select on public\\.${t} to authenticated`, "i"));
      expect(grants).not.toMatch(new RegExp(`grant[^;]*\\b(insert|update|delete|truncate|references|trigger|all)\\b[^;]*on public\\.${t} to authenticated`, "i"));
    }
  });
  it("the service role gets SELECT and INSERT only: no UPDATE, no DELETE, no TRUNCATE (rows are insert-only per run)", () => {
    for (const t of ["company_mentions", "company_social_links"]) {
      expect(grants).toMatch(new RegExp(`grant select, insert on public\\.${t} to service_role`, "i"));
      expect(grants).not.toMatch(new RegExp(`grant[^;]*\\b(update|delete|truncate|all)\\b[^;]*on public\\.${t} to service_role`, "i"));
    }
  });
});

describe("mentions guard: what the database refuses whoever writes", () => {
  it("attaches a before insert or update row trigger to each table, idempotently", () => {
    expect(guard).toMatch(/drop trigger if exists company_mentions_cr008_guard on public\.company_mentions/i);
    expect(guard).toMatch(/create trigger company_mentions_cr008_guard\s+before insert or update on public\.company_mentions\s+for each row execute function private\.cr008_check_company_mentions\(\)/i);
    expect(guard).toMatch(/drop trigger if exists company_social_links_cr008_guard on public\.company_social_links/i);
    expect(guard).toMatch(/create trigger company_social_links_cr008_guard\s+before insert or update on public\.company_social_links\s+for each row execute function private\.cr008_check_company_social_links\(\)/i);
  });
  it("every function is SECURITY DEFINER with a fixed search_path and is not callable by users", () => {
    for (const name of ["cr008_url_problem(text, text)", "cr008_check_company_mentions()", "cr008_check_company_social_links()"]) {
      expect(guard).toMatch(new RegExp(`revoke all on function private\\.${name.replace(/[()]/g, "\\$&")} from public, anon, authenticated`, "i"));
    }
    for (const fn of [urlFn, mentionFn, linkFn]) {
      expect(fn).toMatch(/security definer/i);
      expect(fn).toMatch(/set search_path = ''/i);
    }
  });
  it("the mention guard checks the platform enum, a snippet and a title of at most 300 characters, and the url", () => {
    expect(mentionFn).toMatch(/not in \('LINKEDIN', 'INSTAGRAM', 'X', 'FACEBOOK', 'YOUTUBE', 'NEWS', 'WEB'\)/);
    expect(mentionFn).toMatch(/'snippet'\) > 300/);
    expect(mentionFn).toMatch(/'title'\) > 300/);
    expect(mentionFn).toMatch(/cr008_url_problem\(v_row ->> 'source_url', v_row ->> 'platform'\)/);
  });
  it("the link guard checks the five social platforms, the url, and found_on as an http(s) page", () => {
    expect(linkFn).toMatch(/not in \('LINKEDIN', 'INSTAGRAM', 'X', 'FACEBOOK', 'YOUTUBE'\)/);
    expect(linkFn).toMatch(/cr008_url_problem\(v_row ->> 'url', v_row ->> 'platform'\)/);
    expect(linkFn).toMatch(/found_on/);
    expect(linkFn).toMatch(/\^https\?:\/\//);
  });
  it("the url check covers every personal-profile pattern of the kickoff and a host/platform match", () => {
    expect(urlFn).toMatch(/\^\/\(in\|pub\|posts\|feed\|pulse\|groups\)\(\/\|\$\)/);
    expect(urlFn).toMatch(/\^\/\[\^\/\]\+\/status\(es\)\?\(\/\|\$\)/);
    expect(urlFn).toMatch(/\^\/\(p\|reel\|reels\|stories\|tv\)\(\/\|\$\)/);
    expect(urlFn).toMatch(/\^\/\(people\|groups\)\(\/\|\$\)/);
    expect(urlFn).toMatch(/\^\/profile\\\.php/);
    expect(urlFn).toMatch(/\^\/\(watch\|shorts\|user\)\(\/\|\$\)/);
    expect(urlFn).toMatch(/youtu\\\.be/);
    expect(urlFn).toMatch(/\^https\?:\/\//);
    expect(urlFn).toMatch(/the url is not on the host of its platform/);
    expect(urlFn).toMatch(/a social page needs a social platform label/);
    // evasion: uppercase, percent-encoding, repeated slashes, backslashes, userinfo and trailing dot
    expect(urlFn).toMatch(/v_u := lower\(p_url\)/);
    expect(urlFn).toMatch(/%\[2-7\]\[0-9a-f\]/);
    expect(urlFn).toMatch(/\/\{2,\}/);
    expect(urlFn).toMatch(/\[\^\/\?#@\]\*@/);
    expect(urlFn).toMatch(/rtrim\(/);
  });
  it("organization, company and run must agree, a run keeps at most 12 mentions and 20 social links, and no url twice", () => {
    for (const fn of [mentionFn, linkFn]) {
      expect(fn).toMatch(/from public\.companies c where c\.id::text = v_row ->> 'company_id'/);
      expect(fn).toMatch(/from public\.research_runs r where r\.id::text = v_row ->> 'run_id'/);
      expect(fn).toMatch(/v_run ->> 'company_id' is distinct from v_row ->> 'company_id'/);
    }
    expect(mentionFn).toMatch(/>= 12/);
    expect(linkFn).toMatch(/>= 20/);
  });
  it("rows are insert-only: any UPDATE that changes any column is refused, in both guards", () => {
    for (const fn of [mentionFn, linkFn]) {
      expect(fn).toMatch(/tg_op = 'UPDATE'/);
      expect(fn).toMatch(/v_row is distinct from to_jsonb\(old\)/);
      expect(fn).toMatch(/insert-only/);
    }
  });
  it("reads through to_jsonb(new) so it compiles whatever the BE column set is", () => {
    for (const fn of [mentionFn, linkFn]) expect(fn).toMatch(/v_row jsonb := to_jsonb\(new\)/);
  });
});
