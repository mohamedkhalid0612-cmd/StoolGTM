/**
 * Offline SQL review tests (CR-015 phase C, campaigns): `campaigns` and `campaign_companies` are deny-by-default for every signed-in user (the server reads and writes), the guard
 * triggers keep the organization, campaign and company consistent, a company joins only an ACTIVE campaign, `active` and the removal only ever go one way, archived is final, and
 * archiving frees the members in the same transaction; and the phase A outreach guard is REPLACED by a new function that differs from the original by exactly one rule about
 * campaigns. No database needed. Source of truth: project-docs/cr015-kickoff.md (decisions 8, 9, 14, 15 and "Phase C design") and lib/contracts/campaign.ts.
 *
 * HONEST SCOPE: nothing here runs the SQL. The tests read the migration text, parse the constants out of it (channels, statuses, identity columns) and compare them with the
 * contract in both directions, and prove "the same function plus one rule" by cutting the marked rule out and comparing the rest with the phase A text. The rules themselves are
 * proved by their text only. The live proof, which executes the triggers in Postgres, is a later test (it needs the migrations applied, which needs the owner's separate yes).
 */
import { describe, expect, it } from "vitest";
import { CAMPAIGN_CHANNELS, CAMPAIGN_NAME_MAX, CAMPAIGN_STATUSES } from "@/lib/contracts";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const BE_FILE = "20261215070000_be_cr015_campaigns.sql";
const SEC_FILE = "20261215090000_sec_cr015_campaigns_guard.sql";
const OUTREACH_TABLE_FILE = "20261215010000_be_cr015_outreach_messages.sql";
const OUTREACH_GUARD_FILE = "20261215030000_sec_cr015_outreach_guard.sql";
const BELL_FILE = "20261215050000_sec_cr015_bell_follow_up_guard.sql";
const FOLLOWUP_FILES = ["20261215110000_be_cr015_followup_drafts.sql", "20261215130000_sec_cr015_followup_guard.sql"]; // phase D (own test file: sql-policies-cr015-followup.test.ts)
const TABLES = ["campaigns", "campaign_companies"] as const;
const migrations = readMigrations();
const be = migrations.find((m) => m.name === BE_FILE)?.sql ?? "";
const sec = migrations.find((m) => m.name === SEC_FILE)?.sql ?? "";
const beSql = stripSqlComments(be);
const secSql = stripSqlComments(sec);
const originalGuardRaw = migrations.find((m) => m.name === OUTREACH_GUARD_FILE)?.sql ?? "";

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const definition = (sql: string, name: string): string => new RegExp(`create or replace function private\\.${name}\\(\\)[\\s\\S]*?\\r?\\n\\$\\$;`, "i").exec(sql)?.[0] ?? "";
const textArray = (fn: string, name: string): string[] => {
  const m = new RegExp(`${name}\\s+constant\\s+text\\[\\]\\s*:=\\s*array\\[([^\\]]*)\\]`, "i").exec(fn);
  return m ? [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]) : [];
};

const campaignsFn = definition(secSql, "cr015_check_campaigns");
const membersFn = definition(secSql, "cr015_check_campaign_companies");
const archiveFn = definition(secSql, "cr015_campaign_archived");
const outreachFnName = "cr015_check_outreach_messages";
const newOutreachRaw = definition(sec, outreachFnName); // with its comments: the marked rule is cut out of this text
const newOutreachFn = definition(secSql, outreachFnName);
const oldOutreachFn = definition(stripSqlComments(originalGuardRaw), outreachFnName);

describe("CR-015 phase C migrations: the files", () => {
  it("are two new files: the tables first (WS-BE block), their guards after them (WS-SEC block); together with phase A and B they are the first five CR-015 files (phase D adds two more)", () => {
    expect(be).not.toBe("");
    expect(sec).not.toBe("");
    expect(BE_FILE < SEC_FILE).toBe(true);
    for (const earlier of [OUTREACH_TABLE_FILE, OUTREACH_GUARD_FILE, BELL_FILE]) expect(earlier < BE_FILE, earlier).toBe(true);
    expect(migrations.filter((m) => /_cr015_/.test(m.name)).map((m) => m.name)).toEqual([OUTREACH_TABLE_FILE, OUTREACH_GUARD_FILE, BELL_FILE, BE_FILE, SEC_FILE, ...FOLLOWUP_FILES]);
    expect(Number(SEC_FILE.slice(0, 14))).toBeGreaterThanOrEqual(20261215090000);
    expect(Number(SEC_FILE.slice(0, 14))).toBeLessThanOrEqual(20261215099999);
  });

  it("nothing existing was edited: no older migration mentions a campaign table, and each applied function still has its own definition", () => {
    for (const m of migrations.filter((x) => x.name < BE_FILE)) {
      expect(m.sql, m.name).not.toMatch(/\bcampaign_companies\b/);
      expect(stripSqlComments(m.sql), m.name).not.toMatch(/\bpublic\.campaigns\b|\bcreate\s+table[^;]*\bcampaigns\b/i);
    }
    // the outreach guard is defined in the phase A file (untouched, no campaign rule) and, replaced, in this phase's file: never edited in place. CR-016 phase E1 replaces it once more
    // (its own file, which sorts after this one: tests/security/sql-policies-cr016.test.ts proves that one), so the list is the two CR-015 files here and the later CR-016 file.
    // CR-018 phase F3 replaces it again (tests/security/sql-policies-cr018-f3.test.ts proves that one).
    const definers = migrations.filter((m) => definition(stripSqlComments(m.sql), outreachFnName) !== "" && !/_cr016_|_cr018_/.test(m.name)).map((m) => m.name);
    expect(definers).toEqual([OUTREACH_GUARD_FILE, SEC_FILE]);
    expect(oldOutreachFn).not.toMatch(/campaign/i);
    expect(stripSqlComments(migrations.find((m) => m.name === OUTREACH_TABLE_FILE)?.sql ?? "")).not.toMatch(/references public\.campaigns/i); // phase A's table file keeps no foreign key; this phase adds it in its own file
  });

  it("both say in their header that they are NOT APPLIED; the security file says what it does not check, what it assumes and that the function it replaces is never edited", () => {
    expect(be).toMatch(/NOT APPLIED/);
    expect(sec).toMatch(/NOT APPLIED/);
    expect(sec).toMatch(/NOT checked here \(code only/);
    expect(sec).toMatch(/ASSUMPTIONS \(coordinator/);
    expect(sec.replace(/\r?\n--\s*/g, " ")).toMatch(/ON DELETE CASCADE/);
    expect(sec).toMatch(/is never edited/);
  });

  it("the WS-BE file creates exactly the two tables and nothing else is created in the WS-SEC file", () => {
    expect(createdTables(be)).toEqual([...TABLES]);
    expect(createdTables(sec)).toEqual([]);
    expect(secSql).not.toMatch(/\bcreate\s+(table|index|unique\s+index|type|policy)\b/i);
    expect(secSql).not.toMatch(/\b(drop\s+table|truncate|alter\s+table\s+\S+\s+(drop|alter)\s+column)\b/i);
  });
});

describe("the tables", () => {
  it("campaigns: the columns of the contract, a trimmed 1 to 80 character name without control characters, an archive time that matches the status", () => {
    for (const column of ["id uuid primary key", "org_id uuid not null", "name text not null", "channel text not null", "status text not null default 'ACTIVE'", "created_by uuid", "created_at timestamptz not null", "archived_at timestamptz"]) {
      expect(beSql, column).toContain(column);
    }
    const channels = [...(/channel in \(([^)]*)\)/i.exec(beSql)?.[1] ?? "").matchAll(/'([^']*)'/g)].map((m) => m[1]);
    const statuses = [...(/status in \(([^)]*)\)/i.exec(beSql)?.[1] ?? "").matchAll(/'([^']*)'/g)].map((m) => m[1]);
    expect(channels).toEqual([...CAMPAIGN_CHANNELS]);
    expect(statuses).toEqual([...CAMPAIGN_STATUSES]);
    expect(beSql).toMatch(/name = btrim\(name\) and char_length\(name\) between 1 and 80 and name !~ '\[\[:cntrl:\]\]'/i);
    expect(CAMPAIGN_NAME_MAX).toBe(80);
    expect(beSql).toMatch(/\(status = 'ACTIVE' and archived_at is null\) or \(status = 'ARCHIVED' and archived_at is not null\)/i);
  });

  it("campaigns: the name is unique per organization WITHOUT regard to case (an index on org_id and lower(name), archived campaigns included)", () => {
    expect(beSql).toMatch(/create unique index if not exists campaigns_org_name_key on public\.campaigns \(org_id, lower\(name\)\);/i);
    expect(beSql).not.toMatch(/campaigns_org_name_key[^;]*\bwhere\b/i); // not partial: an archived campaign keeps its name
  });

  it("campaign_companies: the columns of the contract, a removed row stays as history and is never active", () => {
    for (const column of ["id uuid primary key", "org_id uuid not null", "campaign_id uuid not null", "company_id uuid not null", "added_by uuid", "added_at timestamptz not null", "removed_at timestamptz", "removed_by uuid", "active boolean not null default true"]) {
      expect(beSql, column).toContain(column);
    }
    expect(beSql).toMatch(/check \(removed_at is null or active = false\)/i);
    expect(beSql).toMatch(/check \(removed_by is null or removed_at is not null\)/i);
  });

  it("campaign_companies: a company is in at most ONE active campaign, and a current member of a campaign at most once; a removed pair may appear again", () => {
    expect(beSql).toMatch(/create unique index if not exists campaign_companies_active_company_key on public\.campaign_companies \(company_id\) where active;/i);
    expect(beSql).toMatch(/create unique index if not exists campaign_companies_member_key on public\.campaign_companies \(campaign_id, company_id\) where removed_at is null;/i);
    // no plain unique constraint on the pair: that would forbid joining again after a removal
    expect(beSql).not.toMatch(/unique\s*\(\s*campaign_id\s*,\s*company_id\s*\)/i);
  });

  it("references the organization, the campaign and the company with ON DELETE CASCADE, the people with SET NULL (a company, a campaign or an organization can still be deleted)", () => {
    expect(beSql).toMatch(/org_id uuid not null references public\.organizations \(id\) on delete cascade/i);
    expect(beSql).toMatch(/campaign_id uuid not null references public\.campaigns \(id\) on delete cascade/i);
    expect(beSql).toMatch(/company_id uuid not null references public\.companies \(id\) on delete cascade/i);
    for (const person of ["created_by", "added_by", "removed_by"]) expect(beSql, person).toMatch(new RegExp(`${person} uuid null references auth\\.users \\(id\\) on delete set null`, "i"));
  });

  it("outreach_messages.campaign_id gets its foreign key here, ON DELETE SET NULL (a sent message is never deleted because a group went away), added once and idempotently", () => {
    expect(beSql).toMatch(/alter table public\.outreach_messages\s+add constraint outreach_messages_campaign_id_fkey foreign key \(campaign_id\) references public\.campaigns \(id\) on delete set null/i);
    expect(beSql).not.toMatch(/foreign key \(campaign_id\)[^;]*on delete (cascade|restrict|no action)/i);
    expect(beSql).toMatch(/to_regclass\('public\.outreach_messages'\) is not null/);
    expect(beSql).toMatch(/not exists \(\s*select 1 from pg_constraint\s+where conname = 'outreach_messages_campaign_id_fkey'/i);
    expect(beSql).toMatch(/create index if not exists outreach_messages_campaign_idx on public\.outreach_messages \(campaign_id, sent_on desc\) where campaign_id is not null/i);
    expect(be).toMatch(/ON DELETE SET NULL/);
  });

  it("has the indexes the reads use: the list by status, the members newest first, the cascades", () => {
    expect(beSql).toMatch(/create index if not exists campaigns_org_status_created_idx on public\.campaigns \(org_id, status, created_at desc\)/i);
    expect(beSql).toMatch(/create index if not exists campaign_companies_campaign_added_idx on public\.campaign_companies \(campaign_id, added_at desc\)/i);
    expect(beSql).toMatch(/create index if not exists campaign_companies_company_idx on public\.campaign_companies \(company_id\)/i);
    expect(beSql).toMatch(/create index if not exists campaign_companies_org_idx on public\.campaign_companies \(org_id\)/i);
  });

  it("stores no company name, no contact, no LinkedIn URL and no message text: a campaign holds its own name and company ids", () => {
    for (const forbidden of ["company_name", "contact", "email", "linkedin_url", "profile", "subject", "segments", "body", "message_text", "domain"]) {
      expect(beSql, forbidden).not.toMatch(new RegExp(`\\b${forbidden}\\b\\s+(text|jsonb|varchar)`, "i"));
    }
  });
});

describe("deny-by-default: the server reads and writes (ERR-CO-025)", () => {
  it("row level security is on in both files and is never switched off", () => {
    for (const t of TABLES) {
      expect(beSql).toMatch(new RegExp(`alter table public\\.${t} enable row level security`, "i"));
      expect(secSql).toMatch(new RegExp(`alter table public\\.${t} enable row level security`, "i"));
    }
    for (const m of migrations) expect(stripSqlComments(m.sql), m.name).not.toMatch(/alter table public\.campaign(?:s|_companies)\s+disable|disable\s+row\s+level\s+security\s*;?[^;]*campaign/i);
  });

  it("there is no policy of any kind on either table", () => {
    const all = migrations.map((m) => m.sql).join("\n;\n");
    expect(parsePolicies(all).filter((p) => (TABLES as readonly string[]).includes(p.table))).toEqual([]);
  });

  it("PUBLIC, anon and authenticated lose every privilege and nothing is granted back to them, in any migration (column grants included)", () => {
    for (const t of TABLES) {
      expect(secSql).toMatch(new RegExp(`revoke all on public\\.${t} from public;`, "i"));
      expect(secSql).toMatch(new RegExp(`revoke all on public\\.${t} from anon;`, "i"));
      expect(secSql).toMatch(new RegExp(`revoke all on public\\.${t} from authenticated;`, "i"));
      expect(beSql).toMatch(new RegExp(`revoke all on public\\.${t} from anon, authenticated`, "i"));
      for (const m of migrations) {
        const body = stripSqlComments(m.sql);
        expect(body, `${m.name} ${t}`).not.toMatch(new RegExp(`grant\\s+[^;]*\\bon\\s+(?:table\\s+)?(?:public\\.)?${t}\\s+to\\s+[^;]*\\b(authenticated|anon|public)\\b`, "i"));
        expect(body, `${m.name} ${t}`).not.toMatch(new RegExp(`grant\\s+[^;]*\\([^)]*\\)\\s+on\\s+public\\.${t}\\b`, "i"));
      }
    }
  });

  it("the service role keeps select, insert, update and delete only: no truncate, no references, no trigger", () => {
    for (const t of TABLES) {
      expect(secSql).toMatch(new RegExp(`revoke all on public\\.${t} from service_role`, "i"));
      expect(secSql).toMatch(new RegExp(`grant select, insert, update, delete on public\\.${t} to service_role`, "i"));
      expect(beSql).toMatch(new RegExp(`grant select, insert, update on public\\.${t} to service_role`, "i"));
    }
    expect(secSql).not.toMatch(/grant[^;]*\b(truncate|references|trigger)\b[^;]*service_role/i);
    expect(beSql).not.toMatch(/grant[^;]*\b(truncate|references|trigger)\b[^;]*service_role/i);
  });

  it("every grant and trigger in the security file sits behind to_regclass, so the file is safe to run before a table exists and can be run again", () => {
    for (const t of TABLES) expect(secSql).toContain(`to_regclass('public.${t}') is not null`);
    expect(secSql).toMatch(/to_regclass\('public\.outreach_messages'\) is not null/);
    const outside = secSql
      .replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "")
      .replace(/create or replace function private\.[\s\S]*?\r?\n\$\$;/gi, "");
    for (const t of [...TABLES, "outreach_messages"]) expect(outside, t).not.toMatch(new RegExp(`public\\.${t}\\b`));
    for (const trigger of ["campaigns_guard on public.campaigns", "campaigns_archive_frees_members on public.campaigns", "campaign_companies_guard on public.campaign_companies", "outreach_messages_guard on public.outreach_messages"]) {
      expect(secSql, trigger).toMatch(new RegExp(`drop trigger if exists ${trigger}`, "i"));
    }
  });
});

describe("the guard functions: security properties", () => {
  const functions: [string, string][] = [
    ["cr015_check_campaigns", campaignsFn],
    ["cr015_check_campaign_companies", membersFn],
    ["cr015_campaign_archived", archiveFn],
    [outreachFnName, newOutreachFn],
  ];

  it("each is SECURITY DEFINER with a fixed empty search_path, and nobody but the owner and the service role can call it", () => {
    for (const [name, fn] of functions) {
      expect(fn, name).not.toBe("");
      expect(fn, name).toMatch(/security definer/i);
      expect(fn, name).toMatch(/set search_path = ''/i);
      expect(secSql, name).toMatch(new RegExp(`revoke all on function private\\.${name}\\(\\) from public, anon, authenticated`, "i"));
    }
  });

  it("the triggers: both guards run before insert or update; the archive step runs after an update of the status; the outreach trigger is re-created like the phase B bell guard does", () => {
    expect(secSql).toMatch(/create trigger campaigns_guard\s+before insert or update on public\.campaigns\s+for each row execute function private\.cr015_check_campaigns\(\)/i);
    expect(secSql).toMatch(/create trigger campaigns_archive_frees_members\s+after update of status on public\.campaigns\s+for each row execute function private\.cr015_campaign_archived\(\)/i);
    expect(secSql).toMatch(/create trigger campaign_companies_guard\s+before insert or update on public\.campaign_companies\s+for each row execute function private\.cr015_check_campaign_companies\(\)/i);
    expect(secSql).toMatch(/create trigger outreach_messages_guard\s+before insert or update on public\.outreach_messages\s+for each row execute function private\.cr015_check_outreach_messages\(\)/i);
  });

  it("dollar quotes, if/end if and foreach/end loop are balanced in every function (a cheap syntax sanity check; the SQL is not executed here)", () => {
    expect((secSql.match(/\$\$/g) ?? []).length % 2).toBe(0);
    for (const [name, fn] of functions) {
      expect((fn.match(/\bforeach\b/gi) ?? []).length, name).toBe((fn.match(/\bend loop\b/gi) ?? []).length);
      expect((fn.match(/(?<!end\s)\bif\b/gi) ?? []).length, name).toBe((fn.match(/\bend if\b/gi) ?? []).length);
      expect((fn.match(/\bbegin\b/gi) ?? []).length, name).toBe(1);
      expect((fn.match(/^end;/gim) ?? []).length, name).toBe(1);
    }
  });

  it("every refusal in the guards is a check violation (23514), so the server sees a plain constraint error, never a silent change", () => {
    for (const [name, fn] of [["cr015_check_campaigns", campaignsFn], ["cr015_check_campaign_companies", membersFn]] as const) {
      const raises = fn.match(/raise exception/gi) ?? [];
      expect(raises.length, name).toBeGreaterThanOrEqual(8);
      expect((fn.match(/using errcode = '23514'/g) ?? []).length, name).toBe(raises.length);
    }
    expect(archiveFn).not.toMatch(/raise exception/i); // it frees the members; it refuses nothing
  });

  it("none of them guards delete (the retention job and the data-subject runbook remove rows) or reads a name, a message or a subject", () => {
    expect(secSql).not.toMatch(/before[^;]*\bdelete\b[^;]*on public\.campaign/i);
    expect(secSql).not.toMatch(/after[^;]*\bdelete\b[^;]*on public\.campaign/i);
    for (const [name, fn] of functions) expect(fn, name).not.toMatch(/segments|subject|\bname\b/i);
  });
});

describe("campaigns: the guard", () => {
  it("its constants are the contract's: the channels and the statuses, and the identity columns that never change", () => {
    expect(textArray(campaignsFn, "v_channels")).toEqual([...CAMPAIGN_CHANNELS]);
    expect(textArray(campaignsFn, "v_statuses")).toEqual([...CAMPAIGN_STATUSES]);
    expect(textArray(campaignsFn, "v_identity")).toEqual(["id", "org_id", "created_at"]);
    expect(campaignsFn).toMatch(/foreach v_field in array v_identity loop/);
  });

  it("refuses a channel or a status outside the lists, and a new campaign that is not ACTIVE", () => {
    expect(campaignsFn).toMatch(/v_row ->> 'channel' is null or not \(\(v_row ->> 'channel'\) = any \(v_channels\)\)/);
    expect(campaignsFn).toMatch(/v_row ->> 'status' is null or not \(\(v_row ->> 'status'\) = any \(v_statuses\)\)/);
    expect(campaignsFn).toMatch(/if tg_op = 'INSERT' then\s+if v_row ->> 'status' <> 'ACTIVE' then/);
  });

  it("archived is final: no way back to ACTIVE, the archive time stays, the channel stays (a rename is allowed)", () => {
    expect(campaignsFn).toMatch(/if v_old ->> 'status' = 'ARCHIVED' then/);
    expect(campaignsFn).toMatch(/v_row ->> 'status' is distinct from 'ARCHIVED'/);
    expect(campaignsFn).toMatch(/v_row -> 'archived_at' is distinct from v_old -> 'archived_at'/);
    expect(campaignsFn).toMatch(/v_row ->> 'channel' is distinct from v_old ->> 'channel'/);
    expect(campaignsFn).not.toMatch(/'name'/); // the name is not guarded: an archived campaign can be renamed
  });

  it("who created it never changes (it only becomes null when the account is deleted)", () => {
    expect(campaignsFn).toMatch(/v_row -> 'created_by' is distinct from v_old -> 'created_by' and v_row ->> 'created_by' is not null/);
  });
});

describe("campaign_companies: the guard", () => {
  it("its identity columns never change", () => {
    expect(textArray(membersFn, "v_identity")).toEqual(["id", "org_id", "campaign_id", "company_id", "added_at"]);
    expect(membersFn).toMatch(/foreach v_field in array v_identity loop/);
    expect(membersFn).toMatch(/v_row -> 'added_by' is distinct from v_old -> 'added_by' and v_row ->> 'added_by' is not null/);
  });

  it("refuses a campaign that does not exist, a campaign or a company of ANOTHER organization than the row's, and a company that does not exist (insert)", () => {
    expect(membersFn).toMatch(/if v_campaign is null then/);
    expect(membersFn).toMatch(/v_campaign ->> 'org_id' is distinct from v_row ->> 'org_id'/);
    expect(membersFn).toMatch(/c\.id::text = v_row ->> 'company_id' and c\.org_id::text = v_row ->> 'org_id'/);
  });

  it("a new member only joins an ACTIVE campaign, and the campaign row is locked FOR SHARE first so an archive at the same moment cannot slip a member in", () => {
    expect(membersFn).toMatch(/from public\.campaigns k where k\.id::text = v_row ->> 'campaign_id' for share;/);
    expect(membersFn).toMatch(/v_campaign ->> 'status' is distinct from 'ACTIVE'/);
    expect(membersFn.indexOf("for share")).toBeLessThan(membersFn.indexOf("is distinct from 'ACTIVE'")); // locked before the status is read
  });

  it("a new row is not removed and is active", () => {
    expect(membersFn).toMatch(/v_row ->> 'removed_at' is not null or v_row ->> 'removed_by' is not null/);
    expect(membersFn).toMatch(/v_row ->> 'active' is distinct from 'true'/);
  });

  it("a removal is final, and not from an ARCHIVED campaign (it keeps its members)", () => {
    expect(membersFn).toMatch(/if v_old ->> 'removed_at' is not null then/);
    expect(membersFn).toMatch(/v_row -> 'removed_at' is distinct from v_old -> 'removed_at'/);
    expect(membersFn).toMatch(/v_row -> 'removed_by' is distinct from v_old -> 'removed_by' and v_row ->> 'removed_by' is not null/);
    expect(membersFn).toMatch(/k\.status = 'ARCHIVED'/);
    expect(membersFn).toMatch(/a member of an archived campaign cannot be removed/);
  });

  it("`active` only ever goes from true to false: a company that joins again gets a new row", () => {
    expect(membersFn).toMatch(/v_old ->> 'active' = 'false' and v_row ->> 'active' = 'true'/);
  });
});

describe("archiving frees the members in the same transaction", () => {
  it("an AFTER trigger on the status sets `active` to false for the campaign's active members, and touches nothing else (they stay members: removed_at is not written)", () => {
    expect(archiveFn).toMatch(/v_new ->> 'status' = 'ARCHIVED' and v_old ->> 'status' is distinct from 'ARCHIVED'/);
    expect(archiveFn).toMatch(/update public\.campaign_companies set active = false where campaign_id = \(v_new ->> 'id'\)::uuid and active;/);
    expect(archiveFn).not.toMatch(/removed_at|removed_by|delete/i);
    expect(archiveFn).toMatch(/return null;/); // an AFTER trigger's result is ignored
  });

  it("the header says why it is an AFTER trigger and not a rule inside the guard", () => {
    expect(sec).toMatch(/AFTER trigger on campaigns rather than a rule inside the guard/);
    expect(sec).toMatch(/must be ONE atomic step/);
  });
});

describe("the outreach guard is replaced, and differs from the phase A function by exactly one rule", () => {
  const MARKED = /[ \t]*--[ \t]*>>> CR-015 phase C[^\n]*\r?\n[\s\S]*?[ \t]*--[ \t]*<<< CR-015 phase C[^\n]*\r?\n/;
  const rule = MARKED.exec(newOutreachRaw)?.[0] ?? "";
  const withoutRule = newOutreachRaw.replace(MARKED, "");

  it("both functions exist, and the new text is a create or replace of the same name and signature (the old file is never edited)", () => {
    expect(oldOutreachFn).not.toBe("");
    expect(newOutreachFn).not.toBe("");
    expect(newOutreachFn).toMatch(/^create or replace function private\.cr015_check_outreach_messages\(\)\s+returns trigger/i);
    expect(oldOutreachFn).toMatch(/^create or replace function private\.cr015_check_outreach_messages\(\)\s+returns trigger/i);
  });

  it("with the marked rule cut out, the new function is the phase A function word for word (comments aside)", () => {
    expect(rule).not.toBe("");
    expect(squash(stripSqlComments(withoutRule))).toBe(squash(oldOutreachFn));
  });

  it("the rule is exactly one block, in the function body, and says: an outreach row's campaign belongs to the row's own organization, and once set it only ever becomes null", () => {
    expect((newOutreachRaw.match(/>>> CR-015 phase C/g) ?? []).length).toBe(1);
    expect((newOutreachRaw.match(/<<< CR-015 phase C/g) ?? []).length).toBe(1);
    const rules = squash(stripSqlComments(rule));
    expect(rules).toMatch(/^if v_row ->> 'campaign_id' is not null then/);
    expect(rules).toMatch(/tg_op = 'INSERT' and not exists \( select 1 from public\.campaigns k where k\.id::text = v_row ->> 'campaign_id' and k\.org_id::text = v_row ->> 'org_id' \)/);
    expect(rules).toMatch(/raise exception 'an outreach message must belong to a campaign of its own organization' using errcode = '23514'/);
    expect(rules).toMatch(/tg_op = 'UPDATE' and v_row -> 'campaign_id' is distinct from v_old -> 'campaign_id'/);
    expect(rules).toMatch(/raise exception 'outreach message field campaign_id cannot be changed' using errcode = '23514'/);
    expect((rules.match(/raise exception/g) ?? []).length).toBe(2);
    // a campaign that goes away sets campaign_id to null (the foreign key's action): that update is not refused, because the rule only looks at a value that is set
    expect(rules).toMatch(/^if v_row ->> 'campaign_id' is not null then/);
  });

  it("every other rule is intact: the constants are the contract's and the checks of phase A are all still there", () => {
    expect(textArray(newOutreachFn, "v_identity")).toEqual(textArray(oldOutreachFn, "v_identity"));
    expect(textArray(newOutreachFn, "v_channels")).toEqual(textArray(oldOutreachFn, "v_channels"));
    expect(textArray(newOutreachFn, "v_outcomes")).toEqual(textArray(oldOutreachFn, "v_outcomes"));
    expect(textArray(newOutreachFn, "v_clearing")).toEqual(textArray(oldOutreachFn, "v_clearing"));
    expect(textArray(newOutreachFn, "v_identity")).not.toContain("campaign_id"); // a campaign that is deleted must still be able to null it (SET NULL)
    const raisesOld = (oldOutreachFn.match(/raise exception/gi) ?? []).length;
    const raisesNew = (newOutreachFn.match(/raise exception/gi) ?? []).length;
    expect(raisesNew).toBe(raisesOld + 2);
    expect((newOutreachFn.match(/using errcode = '23514'/g) ?? []).length).toBe(raisesNew);
  });

  it("keeps the same security properties and re-creates the trigger", () => {
    for (const fn of [oldOutreachFn, newOutreachFn]) {
      expect(fn).toMatch(/security definer/i);
      expect(fn).toMatch(/set search_path = ''/i);
    }
    expect(stripSqlComments(originalGuardRaw)).toMatch(/revoke all on function private\.cr015_check_outreach_messages\(\) from public, anon, authenticated/i);
    expect(secSql).toMatch(/revoke all on function private\.cr015_check_outreach_messages\(\) from public, anon, authenticated/i);
    expect(secSql).toMatch(/drop trigger if exists outreach_messages_guard on public\.outreach_messages;\s+create trigger outreach_messages_guard\s+before insert or update on public\.outreach_messages/i);
  });
});

describe("one source of truth with the application", () => {
  it("the audit actions need no database change: audit_events.action is plain text, so no migration lists them", () => {
    for (const action of ["CAMPAIGN_CREATED", "CAMPAIGN_UPDATED", "CAMPAIGN_COMPANY_ADDED", "CAMPAIGN_COMPANY_REMOVED"]) {
      for (const m of migrations) expect(stripSqlComments(m.sql), `${m.name} ${action}`).not.toContain(action);
    }
    expect(be).toMatch(/`audit_events\.action` is plain text/);
  });

  it("the funnel is read from the business tables, never from the audit log: neither file reads audit_events", () => {
    expect(beSql).not.toMatch(/audit_events/);
    expect(secSql).not.toMatch(/audit_events/);
  });
});
