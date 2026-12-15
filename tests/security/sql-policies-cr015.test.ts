/**
 * Offline SQL review tests (CR-015 phase A, outreach_messages): the table is deny-by-default for every signed-in user (the server reads and writes), and the guard trigger
 * keeps the organization, company and draft consistent, requires an EXPORTED draft, and keeps the outcome and the follow-up date consistent in the database, whoever writes.
 * No database needed. Source of truth: project-docs/cr015-kickoff.md (decisions 1 to 5, 7, 14, 15) and lib/contracts/outreach.ts.
 *
 * HONEST SCOPE: nothing here runs the SQL. The tests read the migration text, parse the constants out of it (channels, outcomes, the outcomes that clear the follow-up date,
 * the identity columns, the one sendable draft state) and compare them with the contract in both directions. The rules themselves are proved by their text only. The live
 * proof, which executes the trigger in Postgres, is a later test (it needs the migrations applied, which needs the owner's separate yes).
 */
import { describe, expect, it } from "vitest";
import { OUTREACH_CHANNELS, OUTREACH_CLEARING_OUTCOMES, OUTREACH_OUTCOMES } from "@/lib/contracts/outreach";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const TABLE = "outreach_messages";
const BE_FILE = "20261215010000_be_cr015_outreach_messages.sql";
const SEC_FILE = "20261215030000_sec_cr015_outreach_guard.sql";
const BELL_FILE = "20261215050000_sec_cr015_bell_follow_up_guard.sql"; // phase B: the bell's read-mark guard; it does not touch this table (own test file: sql-policies-cr015-bell.test.ts)
const CAMPAIGNS_FILES = ["20261215070000_be_cr015_campaigns.sql", "20261215090000_sec_cr015_campaigns_guard.sql"]; // phase C: campaigns (own test file: sql-policies-cr015-campaigns.test.ts); the second replaces this table's guard function with one more rule
const FOLLOWUP_FILES = ["20261215110000_be_cr015_followup_drafts.sql", "20261215130000_sec_cr015_followup_guard.sql"]; // phase D: the follow-up draft (own test file: sql-policies-cr015-followup.test.ts); the second replaces the M5 DRAFTS guard, not this table's
const migrations = readMigrations();
const be = migrations.find((m) => m.name === BE_FILE)?.sql ?? "";
const sec = migrations.find((m) => m.name === SEC_FILE)?.sql ?? "";
const beSql = stripSqlComments(be);
const secSql = stripSqlComments(sec);
const fn = (/create or replace function private\.cr015_check_outreach_messages[\s\S]*?\n\$\$;/i.exec(secSql)?.[0] ?? "").trim();

const textArray = (name: string): string[] => {
  const m = new RegExp(`${name}\\s+constant\\s+text\\[\\]\\s*:=\\s*array\\[([^\\]]*)\\]`, "i").exec(fn);
  return m ? [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]) : [];
};

describe("CR-015 migrations: the files", () => {
  it("are seven new files: the table first (WS-BE block), its guard after it (WS-SEC block), phase B's bell guard (tested in sql-policies-cr015-bell.test.ts), phase C's two campaign files (tested in sql-policies-cr015-campaigns.test.ts) and phase D's two follow-up files (tested in sql-policies-cr015-followup.test.ts)", () => {
    expect(be).not.toBe("");
    expect(sec).not.toBe("");
    expect(BE_FILE < SEC_FILE).toBe(true);
    expect(migrations.filter((m) => /_cr015_/.test(m.name)).map((m) => m.name)).toEqual([BE_FILE, SEC_FILE, BELL_FILE, ...CAMPAIGNS_FILES, ...FOLLOWUP_FILES]);
    expect(Number(SEC_FILE.slice(0, 14))).toBeGreaterThanOrEqual(20261215030000);
    expect(Number(SEC_FILE.slice(0, 14))).toBeLessThanOrEqual(20261215039999);
  });

  it("nothing existing was edited: no older migration mentions the table", () => {
    for (const m of migrations.filter((x) => x.name < BE_FILE)) expect(m.sql, m.name).not.toMatch(/outreach_messages/);
  });

  it("both say in their header that they are NOT APPLIED", () => {
    expect(be).toMatch(/NOT APPLIED/);
    expect(sec).toMatch(/NOT APPLIED/);
    expect(sec).toMatch(/NOT checked here \(code only/);
    expect(sec).toMatch(/ASSUMPTIONS \(coordinator/);
    expect(sec).toMatch(/ON DELETE CASCADE/);
  });
});

describe("outreach_messages: the table", () => {
  it("creates exactly this table, with the columns of the contract and one message per draft", () => {
    expect(createdTables(be)).toEqual([TABLE]);
    for (const column of ["id uuid primary key", "org_id uuid not null", "company_id uuid not null", "draft_id uuid not null", "channel text not null", "sent_on date not null", "sent_by uuid", "outcome text", "outcome_at timestamptz", "outcome_by uuid", "follow_up_on date", "campaign_id uuid", "created_at timestamptz not null"]) {
      expect(beSql, column).toContain(column);
    }
    expect(beSql).toMatch(/unique \(draft_id\)/i);
  });

  it("references the organization, the company and the draft with ON DELETE CASCADE (a company, a draft or an organization can still be deleted)", () => {
    expect(beSql).toMatch(/org_id uuid not null references public\.organizations \(id\) on delete cascade/i);
    expect(beSql).toMatch(/company_id uuid not null references public\.companies \(id\) on delete cascade/i);
    expect(beSql).toMatch(/draft_id uuid not null references public\.drafts \(id\) on delete cascade/i);
    expect(beSql).toMatch(/sent_by uuid null references auth\.users \(id\) on delete set null/i);
    expect(beSql).toMatch(/outcome_by uuid null references auth\.users \(id\) on delete set null/i);
  });

  it("campaign_id has NO foreign key yet (phase C adds the campaigns table and the constraint)", () => {
    expect(beSql).toMatch(/campaign_id uuid null,/i);
    expect(beSql).not.toMatch(/campaign_id[^,]*references/i);
    expect(beSql).not.toMatch(/\bcampaigns\b/i);
  });

  it("the check constraints use the contract's channels and outcomes, and agree with the follow-up rule", () => {
    const channels = [...(/channel in \(([^)]*)\)/i.exec(beSql)?.[1] ?? "").matchAll(/'([^']*)'/g)].map((m) => m[1]);
    const outcomes = [...(/outcome in \(([^)]*)\)/i.exec(beSql)?.[1] ?? "").matchAll(/'([^']*)'/g)].map((m) => m[1]);
    expect(channels).toEqual([...OUTREACH_CHANNELS]);
    expect(outcomes).toEqual([...OUTREACH_OUTCOMES]);
    expect(beSql).toMatch(/follow_up_on is null or follow_up_on >= sent_on/i);
    expect(beSql).toMatch(/follow_up_on is null or outcome is null or outcome = 'NO_REPLY'/i); // only "no reply" keeps a reminder: the other three clear it
    expect(OUTREACH_OUTCOMES.filter((o) => !OUTREACH_CLEARING_OUTCOMES.includes(o))).toEqual(["NO_REPLY"]);
    expect(beSql).toMatch(/outcome is null and outcome_at is null and outcome_by is null/i);
  });

  it("has the indexes of the Outreach page and the Due list", () => {
    expect(beSql).toMatch(/create index if not exists outreach_messages_org_sent_on_idx on public\.outreach_messages \(org_id, sent_on desc\)/i);
    expect(beSql).toMatch(/create index if not exists outreach_messages_org_follow_up_idx on public\.outreach_messages \(org_id, follow_up_on\) where outcome is null/i);
  });

  it("stores no contact name, no address, no LinkedIn URL and no message text", () => {
    for (const forbidden of ["contact", "email", "linkedin_url", "profile", "subject", "segments", "body", "message_text", "name"]) {
      expect(beSql.replace(/outreach_messages/g, ""), forbidden).not.toMatch(new RegExp(`\\b${forbidden}\\b\\s+(text|jsonb|varchar)`, "i"));
    }
  });
});

describe("outreach_messages: deny-by-default, the server reads and writes (ERR-CO-025)", () => {
  it("row level security is on in both files and is never switched off", () => {
    expect(beSql).toMatch(/alter table public\.outreach_messages enable row level security/i);
    expect(secSql).toMatch(/alter table public\.outreach_messages enable row level security/i);
    for (const m of migrations) expect(stripSqlComments(m.sql), m.name).not.toMatch(/disable\s+row\s+level\s+security\s*;?[^;]*outreach_messages|alter table public\.outreach_messages\s+disable/i);
  });

  it("there is no policy of any kind on the table", () => {
    const all = migrations.map((m) => m.sql).join("\n;\n");
    expect(parsePolicies(all).filter((p) => p.table === TABLE)).toEqual([]);
  });

  it("PUBLIC, anon and authenticated lose every privilege and nothing is granted back to them, in any migration (column grants included)", () => {
    expect(secSql).toMatch(/revoke all on public\.outreach_messages from public;/i);
    expect(secSql).toMatch(/revoke all on public\.outreach_messages from anon;/i);
    expect(secSql).toMatch(/revoke all on public\.outreach_messages from authenticated;/i);
    expect(beSql).toMatch(/revoke all on public\.outreach_messages from anon, authenticated/i);
    for (const m of migrations) {
      const body = stripSqlComments(m.sql);
      expect(body, m.name).not.toMatch(/grant\s+[^;]*\bon\s+(?:table\s+)?(?:public\.)?outreach_messages\s+to\s+[^;]*\b(authenticated|anon|public)\b/i);
      expect(body, m.name).not.toMatch(/grant\s+[^;]*\([^)]*\)\s+on\s+public\.outreach_messages/i);
    }
  });

  it("the service role keeps select, insert, update and delete only: no truncate, no references, no trigger", () => {
    expect(secSql).toMatch(/revoke all on public\.outreach_messages from service_role/i);
    expect(secSql).toMatch(/grant select, insert, update, delete on public\.outreach_messages to service_role/i);
    expect(beSql).toMatch(/grant select, insert, update on public\.outreach_messages to service_role/i);
    expect(secSql).not.toMatch(/grant[^;]*\b(truncate|references|trigger)\b[^;]*service_role/i);
    expect(beSql).not.toMatch(/grant[^;]*\b(truncate|references|trigger)\b[^;]*service_role/i);
  });
});

describe("outreach_messages: the guard trigger", () => {
  it("is safe to run before the table exists, and idempotent: grants and trigger sit behind to_regclass, create or replace, drop trigger if exists", () => {
    expect(secSql).toMatch(/to_regclass\('public\.outreach_messages'\) is not null/);
    const outside = secSql.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "").replace(/create or replace function private\.cr015_check_outreach_messages[\s\S]*?\n\$\$;/i, "");
    expect(outside).not.toMatch(/public\.outreach_messages/);
    expect(secSql).toMatch(/drop trigger if exists outreach_messages_guard on public\.outreach_messages/i);
    expect(secSql).not.toMatch(/\bcreate\s+(table|index|type|policy)\b/i);
    expect(secSql).not.toMatch(/\b(drop\s+table|truncate|alter\s+table\s+\S+\s+(drop|alter)\s+column)\b/i);
  });

  it("is SECURITY DEFINER with a fixed search_path, and nobody but the table owner and the service role can call it", () => {
    expect(fn).not.toBe("");
    expect(fn).toMatch(/security definer/i);
    expect(fn).toMatch(/set search_path = ''/i);
    expect(secSql).toMatch(/revoke all on function private\.cr015_check_outreach_messages\(\) from public, anon, authenticated/i);
    expect(secSql).toMatch(/before insert or update on public\.outreach_messages/i);
  });

  it("dollar quotes, if/end if and foreach/end loop are balanced (a cheap syntax sanity check; the SQL is not executed here)", () => {
    expect((secSql.match(/\$\$/g) ?? []).length % 2).toBe(0);
    expect((fn.match(/\bforeach\b/gi) ?? []).length).toBe((fn.match(/\bend loop\b/gi) ?? []).length);
    expect((fn.match(/(?<!end\s)\bif\b/gi) ?? []).length).toBe((fn.match(/\bend if\b/gi) ?? []).length);
    expect((fn.match(/\bbegin\b/gi) ?? []).length).toBe(1);
    expect((fn.match(/^end;/gim) ?? []).length).toBe(1);
  });

  it("its constants are the contract's: channels, outcomes, the outcomes that clear the follow-up date, and one sendable draft state", () => {
    expect(textArray("v_channels")).toEqual([...OUTREACH_CHANNELS]);
    expect(textArray("v_outcomes")).toEqual([...OUTREACH_OUTCOMES]);
    expect(textArray("v_clearing")).toEqual([...OUTREACH_CLEARING_OUTCOMES]);
    expect(/v_sendable\s+constant\s+text\s*:=\s*'([^']*)'/i.exec(fn)?.[1]).toBe("EXPORTED");
  });

  it("refuses a company or a draft of another organization, a draft of another company, a missing draft, and a draft that is not EXPORTED (insert)", () => {
    expect(fn).toMatch(/c\.id::text = v_row ->> 'company_id' and c\.org_id::text = v_row ->> 'org_id'/);
    expect(fn).toMatch(/v_draft ->> 'org_id' is distinct from v_row ->> 'org_id'/);
    expect(fn).toMatch(/v_draft ->> 'company_id' is distinct from v_row ->> 'company_id'/);
    expect(fn).toMatch(/if v_draft is null then/);
    expect(fn).toMatch(/v_draft ->> 'state' is distinct from v_sendable/);
  });

  it("refuses a change of id, org_id, company_id, draft_id, channel, sent_on, created_at and sent_by (update); sent_by may only become null", () => {
    expect(textArray("v_identity")).toEqual(["id", "org_id", "company_id", "draft_id", "channel", "sent_on", "created_at"]);
    expect(fn).toMatch(/foreach v_field in array v_identity loop/);
    expect(fn).toMatch(/v_row -> 'sent_by' is distinct from v_old -> 'sent_by' and v_row ->> 'sent_by' is not null/);
  });

  it("refuses an outcome outside the list, an outcome without its time and person, and a time or person left behind when the outcome is cleared", () => {
    expect(fn).toMatch(/v_outcome is not null and not \(v_outcome = any \(v_outcomes\)\)/);
    expect(fn).toMatch(/v_row ->> 'outcome_at' is not null or v_row ->> 'outcome_by' is not null/);
    expect(fn).toMatch(/v_row ->> 'outcome_at' is null or v_row ->> 'outcome_by' is null/);
  });

  it("refuses a follow-up date kept when the outcome is REPLIED, MEETING or BOUNCED", () => {
    expect(fn).toMatch(/v_outcome = any \(v_clearing\) and v_row ->> 'follow_up_on' is not null/);
  });

  it("every refusal is a check violation (23514), so the server sees a plain constraint error, never a silent change", () => {
    const raises = fn.match(/raise exception/gi) ?? [];
    expect(raises.length).toBeGreaterThanOrEqual(12);
    expect((fn.match(/using errcode = '23514'/g) ?? []).length).toBe(raises.length);
  });

  it("does not guard delete (the retention job and the data-subject runbook remove rows) and never reads the message text", () => {
    expect(secSql).not.toMatch(/before[^;]*\bdelete\b[^;]*on public\.outreach_messages/i);
    expect(fn).not.toMatch(/segments|subject/i);
  });
});
