/**
 * Offline SQL review tests (CR-016 phase E1, the LinkedIn companion, server side): the tables file (WS-BE block, `20261215150000_be_cr016_linkedin_tables.sql`) and the guard file (WS-SEC block,
 * `20261215170000_sec_cr016_linkedin_guard.sql`) and the second version of the claim function (`20261215190000_be_cr016_claim_clock_fix.sql`, which replaces the function of the tables file: the
 * claim tests read the LATEST definition). No database needed. Source of truth: lib/contracts/linkedin.ts, lib/contracts/outreach.ts and project-docs/cr016-kickoff.md ("Phase E1 design").
 *
 * HONEST SCOPE: nothing here runs the SQL, and nothing here parses it (there is no SQL parser in this repository). The tests read the migration text and compare its constants with the contract in both
 * directions (the state machines, the limits and their ceilings, the defaults, the codes), prove the security properties that the text can show (row security on, no policy, no signed-in grant, a fixed
 * search_path, a check violation for every refusal, service-role-only execute), and prove "the same function plus one block" for the outreach guard by cutting the marked block out and comparing the
 * rest with the applied phase C text. The rules themselves are proved by their text only. The live proof (the guard refusals with the service role, the unique keys, the claim function under real
 * concurrency, the pairing lock-out, a first run of both files with no syntax error) is a later test that needs the migrations applied, which needs the owner's separate yes.
 */
import { describe, expect, it } from "vitest";
import {
  CONNECTION_STATES,
  DEVICE_LABEL_MAX,
  DEVICE_TOKEN_RE,
  FAILURE_CODES,
  LINKEDIN_CONTACT_NAME_MAX,
  LINKEDIN_CONTACTS_PER_COMPANY_MAX,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_LIMIT_DEFAULTS,
  LINKEDIN_MAX_ATTEMPTS,
  LINKEDIN_MIN_GAP_FLOOR,
  LINKEDIN_PAIRING_TTL_MINUTES,
  LINKEDIN_PROFILE_URL_RE,
  LINKEDIN_SETTINGS_DEFAULTS,
  LinkedinSettingsInput,
  MESSAGE_RESULT_CODES,
  CHECK_RESULT_CODES,
  CONNECT_RESULT_CODES,
  NEEDS_PERSON_CODES,
  NO_TASK_REASONS,
  OUTREACH_FOLLOW_UP_QUICK_PICKS,
  OUTREACH_SOURCES,
  PAUSE_REASONS,
  TASK_FINAL_STATES,
  TASK_KINDS,
  TASK_STATES,
  TASK_TRANSITIONS,
  connectionMoveAllowed,
} from "@/lib/contracts";
import { CANCEL_CODES, SERVER_FAILURE_CODES } from "@/lib/domain/linkedin-codes";
import { PAIRING_FAILURE_LIMIT, PAIRING_FAILURE_WINDOW_MINUTES, contactGuardAllows } from "@/lib/domain/linkedin";
import { readMigrations, stripSqlComments } from "@/lib/security/sql";

const BE_FILE = "20261215150000_be_cr016_linkedin_tables.sql";
const SEC_FILE = "20261215170000_sec_cr016_linkedin_guard.sql";
/** Phase E2: the bell guard that follows the three E1 files (its own test: sql-policies-cr016-bell.test.ts). */
const E2_BELL_GUARD_FILE = "20261216010000_sec_cr016_bell_guard.sql";
const CLAIM_FIX_FILE = "20261215190000_be_cr016_claim_clock_fix.sql"; // the claim function, second version (replaces the one of BE_FILE, which is applied and never edited)
const PHASE_D_GUARD_FILE = "20261215130000_sec_cr015_followup_guard.sql";
const CAMPAIGNS_GUARD_FILE = "20261215090000_sec_cr015_campaigns_guard.sql";
const OUTREACH_GUARD_FILE = "20261215030000_sec_cr015_outreach_guard.sql";
const OUTREACH_FN = "cr015_check_outreach_messages";

const TABLES = ["outreach_contacts", "companion_devices", "companion_pairings", "companion_pairing_failures", "linkedin_settings", "linkedin_tasks"] as const;
const GUARDS = {
  outreach_contacts: "cr016_check_outreach_contacts",
  companion_devices: "cr016_check_companion_devices",
  companion_pairings: "cr016_check_companion_pairings",
  linkedin_settings: "cr016_check_linkedin_settings",
  linkedin_tasks: "cr016_check_linkedin_tasks",
} as const;
const FINAL_GRANTS: Record<(typeof TABLES)[number], string> = {
  outreach_contacts: "select, insert, update, delete",
  companion_devices: "select, insert, update",
  companion_pairings: "select, insert, update, delete",
  companion_pairing_failures: "select, insert, delete",
  linkedin_settings: "select, insert, update",
  linkedin_tasks: "select, insert, update",
};

const migrations = readMigrations();
const be = migrations.find((m) => m.name === BE_FILE)?.sql ?? "";
const sec = migrations.find((m) => m.name === SEC_FILE)?.sql ?? "";
const beSql = stripSqlComments(be);
const secSql = stripSqlComments(sec);
const fix = migrations.find((m) => m.name === CLAIM_FIX_FILE)?.sql ?? "";
const fixSql = stripSqlComments(fix);
const both = `${beSql}\n${secSql}`;

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const functionDefinition = (sql: string, schema: string, name: string): string =>
  new RegExp(`create or replace function ${schema}\\.${name}\\([^)]*\\)[\\s\\S]*?\\r?\\n\\$\\$;`, "i").exec(sql)?.[0] ?? "";
const privateFn = (sql: string, name: string) => functionDefinition(sql, "private", name);
const publicFn = (sql: string, name: string) => functionDefinition(sql, "public", name);
const textArray = (fn: string, name: string): string[] => {
  const m = new RegExp(`${name}\\s+constant\\s+text\\[\\]\\s*:=\\s*array\\[([^\\]]*)\\]`, "i").exec(fn);
  return m ? [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]) : [];
};
const tableBody = (sql: string, table: string): string => new RegExp(`create table if not exists public\\.${table} \\(([\\s\\S]*?)\\n\\);`, "i").exec(sql)?.[1] ?? "";
const columnNames = (body: string): string[] =>
  body
    .split(/\r?\n/)
    .map((l) => /^\s{2}([a-z_][a-z0-9_]*)\s+(?:uuid|text|integer|smallint|bigint|boolean|timestamptz|time)\b/i.exec(l)?.[1])
    .filter((n): n is string => Boolean(n));
const checkConstraint = (body: string, name: string): string => {
  const start = body.search(new RegExp(`constraint ${name} check \\(`, "i"));
  if (start < 0) return "";
  const rest = body.slice(start);
  let depth = 0;
  for (let i = rest.indexOf("("); i < rest.length; i += 1) {
    if (rest[i] === "(") depth += 1;
    else if (rest[i] === ")") {
      depth -= 1;
      if (depth === 0) return squash(rest.slice(0, i + 1)).replace(/\(\s+/g, "(").replace(/\s+\)/g, ")");
    }
  }
  return "";
};
const quotedList = (sqlText: string): string[] => [...sqlText.matchAll(/'([A-Za-z_]+)'/g)].map((m) => m[1]);
const sorted = (xs: readonly string[]) => [...xs].sort();
/** The LATEST definition of the claim function: the last migration that defines it (the file of the fix; the tables file defined it first). */
// (CR-018 phase F2 replaces the function a third time in 20261217022000_be_cr018_claim_find_reply.sql; tests/security/sql-policies-cr018-f2.test.ts proves that version, so this test reads the CR-016 era only)
const claimDefiners = migrations.filter((m) => m.name <= CLAIM_FIX_FILE && publicFn(stripSqlComments(m.sql), "linkedin_claim_task") !== "");
const latestClaimFile = claimDefiners.at(-1)?.name ?? "";
const latestClaimSql = publicFn(stripSqlComments(claimDefiners.at(-1)?.sql ?? ""), "linkedin_claim_task");

// ---------------------------------------------------------------------------------------------------------------------
describe("CR-016 phase E1 migrations: the files", () => {
  it("are three new files: the tables first (WS-BE block), their guards after them (WS-SEC block), the second version of the claim function last, after every CR-015 file, and nothing sorts after them except the phase E2 bell guard (its own test file)", () => {
    expect(be).not.toBe("");
    expect(sec).not.toBe("");
    expect(fix).not.toBe("");
    expect(BE_FILE < SEC_FILE && SEC_FILE < CLAIM_FIX_FILE).toBe(true);
    for (const earlier of [PHASE_D_GUARD_FILE, CAMPAIGNS_GUARD_FILE]) expect(earlier < BE_FILE, earlier).toBe(true);
    // phase E2 adds exactly one file after these three: the bell's guard for twelve kinds (tests/security/sql-policies-cr016-bell.test.ts proves it); the three E1 files are still the first three
    expect(migrations.filter((m) => /_cr016_/.test(m.name)).map((m) => m.name)).toEqual([BE_FILE, SEC_FILE, CLAIM_FIX_FILE, E2_BELL_GUARD_FILE]);
    // (CR-018 phase F1 adds two files after these; its own test, sql-policies-cr018.test.ts, proves them)
    expect(migrations.map((m) => m.name).filter((n) => n > BE_FILE && !/_cr018_|_m6_/.test(n))).toEqual([SEC_FILE, CLAIM_FIX_FILE, E2_BELL_GUARD_FILE]); // (Milestone 6 adds its own files in 20261218*: they are proved in tests/security/rls-m6-live.test.ts and safety-scan-m6.test.ts)
  });

  it("both say in their header that they are NOT APPLIED; both say what they do not check and what they assume; the guard says the replaced function is never edited", () => {
    expect(be).toMatch(/NOT APPLIED/);
    expect(sec).toMatch(/NOT APPLIED/);
    for (const text of [be, sec]) {
      expect(text).toMatch(/NOT checked here \(code only/);
      expect(text).toMatch(/ASSUMPTIONS \(coordinator/);
    }
    expect(sec).toMatch(/is NEVER edited in an applied file/);
  });

  it("nothing existing was edited: no older migration mentions a CR-016 table, function or constraint", () => {
    for (const m of migrations.filter((x) => x.name < BE_FILE)) {
      expect(stripSqlComments(m.sql), m.name).not.toMatch(/\b(?:outreach_contacts|companion_devices|companion_pairings|companion_pairing_failures|linkedin_settings|linkedin_tasks|linkedin_claim_task|companion_pair_device|cr016_check_\w+|outreach_messages_source\w*)\b/i);
    }
  });

  it("the tables file only creates: it drops nothing of an older file except the two constraints it adds itself (so it can be run twice), renames nothing and truncates nothing", () => {
    for (const [name, sql] of [[BE_FILE, beSql], [SEC_FILE, secSql]] as const) {
      expect(sql, name).not.toMatch(/\bdrop\s+(?:table|column|schema|function|policy|index|type)\b/i);
      expect(sql, name).not.toMatch(/\brename\b|\btruncate\b|\bdelete\s+from\s+public\.(?!companion_pairing_failures\b)/i);
      expect(sql, name).not.toMatch(/\bexecute\s+(?:format|'|\$)/i); // no dynamic SQL
    }
    expect([...beSql.matchAll(/\bdrop\s+constraint\s+if\s+exists\s+(\w+)/gi)].map((m) => m[1]).sort()).toEqual(["outreach_messages_source_channel_chk", "outreach_messages_source_chk"]);
    expect([...secSql.matchAll(/\bdrop\s+trigger\s+if\s+exists\s+(\w+)/gi)].map((m) => m[1]).sort()).toEqual(["companion_devices_guard", "companion_pairings_guard", "linkedin_settings_guard", "linkedin_tasks_guard", "outreach_contacts_guard", "outreach_messages_guard"]);
  });

  it("creates exactly six tables and one column, and the column has a default so that every existing row stays valid", () => {
    expect([...beSql.matchAll(/create\s+table\s+if\s+not\s+exists\s+public\.(\w+)/gi)].map((m) => m[1])).toEqual([...TABLES]);
    expect(secSql).not.toMatch(/\bcreate\s+table\b/i);
    expect(beSql).toMatch(/alter table public\.outreach_messages add column if not exists source text not null default 'person'/i);
    expect([...beSql.matchAll(/alter\s+table\s+public\.(\w+)\s+add\s+column/gi)].map((m) => m[1])).toEqual(["outreach_messages"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("deny by default: row security on, no policy, no signed-in privilege", () => {
  it.each(TABLES)("%s: row level security is enabled, there is no policy, no privilege goes to anon, authenticated or public, and the server role gets exactly its privileges", (table) => {
    expect(beSql).toMatch(new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    expect(beSql).toMatch(new RegExp(`revoke all on public\\.${table} from anon, authenticated`, "i"));
    expect(beSql).toMatch(new RegExp(`grant ${FINAL_GRANTS[table]} on public\\.${table} to service_role;`, "i"));
    // the guard file states the same final privileges again, after revoking everything (including from public and the server role), so it stands alone
    for (const role of ["public", "anon", "authenticated", "service_role"]) expect(secSql, `${table} ${role}`).toMatch(new RegExp(`revoke all on public\\.${table} from ${role};`, "i"));
    expect(secSql).toMatch(new RegExp(`grant ${FINAL_GRANTS[table]} on public\\.${table} to service_role;`, "i"));
  });

  it("there is no policy of any kind, no grant to a signed-in role or to public, and every grant statement names the server role only", () => {
    expect(both).not.toMatch(/\bcreate\s+policy\b/i);
    for (const grant of both.match(/\bgrant\b[^;]*;/gi) ?? []) {
      expect(grant, grant).toMatch(/\bto service_role;$/i);
      expect(grant, grant).not.toMatch(/\bto\s+(?:anon|authenticated|public)\b|\bwith grant option\b/i);
    }
    expect(both).not.toMatch(/\bgrant\s+all\b|\bgrant\s+(?:select|insert|update|delete)[^;]*\bon\s+all\s+tables\b/i);
    expect(both).not.toMatch(/\balter\s+default\s+privileges\b|\bsecurity\s+barrier\b|\bcreate\s+(?:or\s+replace\s+)?view\b/i);
  });

  it("the personal-data table says so in its comment: a name and a link a person typed in, never in an audit row or a log, removed with the company", () => {
    const comment = /comment on table public\.outreach_contacts is '([^']*(?:''[^']*)*)'/i.exec(beSql)?.[1] ?? "";
    expect(comment).toMatch(/PERSONAL DATA/);
    expect(comment).toMatch(/never in an audit row or a log line/);
    expect(comment).toMatch(/removed with the company/);
  });

  it("no table holds a LinkedIn cookie, a password, a session, a token, a message text or a page: the columns of every table are named and none is one of those", () => {
    const columns = TABLES.flatMap((t) => columnNames(tableBody(beSql, t)).map((c) => `${t}.${c}`));
    expect(columns.length).toBeGreaterThan(60);
    for (const c of columns) expect(c, c).not.toMatch(/cookie|password|passwd|secret|session|li_at|csrf|jsessionid|bcookie|\.(?:text|body|content|message|html|page|token|subject)$|_text$|_body$|_html$/i);
    // the two secrets that exist are stored as hashes: the device token and the pairing code
    expect(columns).toContain("companion_devices.token_hash");
    expect(columns).toContain("companion_pairings.code_hash");
    expect(columns).toContain("linkedin_tasks.text_hash");
    expect(columns).not.toContain("linkedin_tasks.text");
    // the failure table holds a time and nothing else: no code, no address, no organization
    expect(columnNames(tableBody(beSql, "companion_pairing_failures"))).toEqual(["id", "failed_at"]);
  });

  it("every table that belongs to an organization has org_id as a not-null foreign key with on delete cascade (the settings table's primary key)", () => {
    for (const t of ["outreach_contacts", "companion_devices", "companion_pairings", "linkedin_tasks"]) {
      expect(tableBody(beSql, t), t).toMatch(/org_id uuid not null references public\.organizations \(id\) on delete cascade/i);
    }
    expect(tableBody(beSql, "linkedin_settings")).toMatch(/org_id uuid primary key references public\.organizations \(id\) on delete cascade/i);
  });

  it("the foreign keys behave as the guards assume: a contact and a task go with their company; a task goes with its contact, its draft and its device (all on delete cascade, so a company or organization delete never fails on a task that outlives its draft or its claimed device); people and the outreach record become null", () => {
    const contacts = tableBody(beSql, "outreach_contacts");
    const tasks = tableBody(beSql, "linkedin_tasks");
    expect(contacts).toMatch(/company_id uuid not null references public\.companies \(id\) on delete cascade/i);
    expect(contacts).toMatch(/added_by uuid null references auth\.users \(id\) on delete set null/i);
    expect(tasks).toMatch(/company_id uuid not null references public\.companies \(id\) on delete cascade/i);
    expect(tasks).toMatch(/contact_id uuid not null references public\.outreach_contacts \(id\) on delete cascade/i);
    // HIGH-1: the company and organization cascades delete the drafts BEFORE the tasks (sibling cascades run in no fixed order); a no-action key on the draft would fail the whole delete, and so would
    // `set null` on a CLAIMED task's device (linkedin_tasks_claim_chk demands a device while CLAIMED)
    expect(tasks).toMatch(/draft_id uuid null references public\.drafts \(id\) on delete cascade,/i);
    expect(tasks).not.toMatch(/references public\.drafts \(id\),/i);
    expect(tasks).toMatch(/queued_by uuid null references auth\.users \(id\) on delete set null/i);
    expect(tasks).toMatch(/device_id uuid null references public\.companion_devices \(id\) on delete cascade/i);
    expect(tasks).not.toMatch(/device_id uuid null references public\.companion_devices \(id\) on delete set null/i);
    // the header says so too, and no longer says that a draft with a task cannot be deleted
    expect(squash(be)).toMatch(/`draft_id` is on delete cascade/);
    expect(squash(be)).toMatch(/`device_id` is on delete cascade/);
    expect(squash(be)).not.toMatch(/NO cascade|cannot be deleted on its own/);
    // every foreign key of a table that a task may outlive is one of: cascade, or null where a null passes the table's own checks
    const fkTargets = [...tasks.matchAll(/(\w+) uuid (?:not )?null references ([\w.]+) \(id\)(?: on delete (cascade|set null))?/gi)].map((m) => `${m[1]}:${m[3] ?? "no action"}`);
    expect(fkTargets).toEqual(["org_id:cascade", "company_id:cascade", "contact_id:cascade", "draft_id:cascade", "queued_by:set null", "device_id:cascade", "outreach_id:set null"]);
    expect(tasks).toMatch(/outreach_id uuid null references public\.outreach_messages \(id\) on delete set null/i);
    expect(tableBody(beSql, "companion_devices")).toMatch(/paired_by uuid null references auth\.users \(id\) on delete set null/i);
    expect(tableBody(beSql, "companion_pairings")).toMatch(/created_by uuid null references auth\.users \(id\) on delete set null/i);
    expect(tableBody(beSql, "linkedin_settings")).toMatch(/updated_by uuid null references auth\.users \(id\) on delete set null/i);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the constants of the tables file are the contract's, in both directions", () => {
  // CR-018 phase F2 adds three limit columns (search_daily, search_hourly, reply_check_daily) and two task kinds in later files; those are read here with the tables file, so the contract is still compared in both directions
  const f2Settings = stripSqlComments(migrations.find((m) => m.name === "20261217021000_be_cr018_settings_search_limits.sql")?.sql ?? "");
  const f2Tasks = stripSqlComments(migrations.find((m) => m.name === "20261217020000_be_cr018_tasks_find_reply.sql")?.sql ?? "");
  const settings = `${tableBody(beSql, "linkedin_settings")}\n${f2Settings}`;
  const contacts = tableBody(beSql, "outreach_contacts");
  const tasks = tableBody(beSql, "linkedin_tasks");

  it("the limits: every column's default is the contract's default and its range runs from 0 (the minimum gap: its floor) to the contract's ceiling", () => {
    for (const key of Object.keys(LINKEDIN_LIMIT_DEFAULTS) as (keyof typeof LINKEDIN_LIMIT_DEFAULTS)[]) {
      const m = new RegExp(`${key} integer not null default (\\d+) check \\(${key} between (\\d+) and (\\d+)\\)`).exec(settings);
      expect(m, key).not.toBeNull();
      expect([Number(m?.[1]), Number(m?.[2]), Number(m?.[3])], key).toEqual([LINKEDIN_LIMIT_DEFAULTS[key], key === "min_gap_minutes" ? LINKEDIN_MIN_GAP_FLOOR : 0, LINKEDIN_LIMIT_CEILINGS[key]]);
    }
    expect([...settings.matchAll(/(\w+) integer not null default \d+ check \(\1 between/g)].map((m) => m[1]).filter((k) => k in LINKEDIN_LIMIT_DEFAULTS).sort()).toEqual(Object.keys(LINKEDIN_LIMIT_DEFAULTS).sort());
  });

  it("the expiry and the wait: the database accepts exactly the days the contract's schema accepts (probed at the edges), with the contract's defaults", () => {
    const rangeOf = (col: string) => {
      const m = new RegExp(`${col} integer not null default (\\d+) check \\(${col} between (\\d+) and (\\d+)\\)`).exec(settings);
      return { def: Number(m?.[1]), lo: Number(m?.[2]), hi: Number(m?.[3]) };
    };
    for (const col of ["request_expiry_days", "message_wait_days_after_accept"] as const) {
      const r = rangeOf(col);
      expect(r.def, col).toBe(LINKEDIN_SETTINGS_DEFAULTS[col]);
      for (const v of [r.lo - 1, r.lo, r.hi, r.hi + 1]) {
        const accepted = LinkedinSettingsInput.safeParse({ ...LINKEDIN_SETTINGS_DEFAULTS, [col]: v }).success;
        expect(accepted, `${col} = ${v}`).toBe(v >= r.lo && v <= r.hi);
      }
    }
  });

  it("the other defaults: switched off, 08:00 to 18:00, weekdays only, UTC, not paused, no kill switch; the window ends after it starts; the pause has its reason and its time together", () => {
    expect(settings).toMatch(/enabled boolean not null default false/);
    expect(settings).toMatch(new RegExp(`window_start time not null default '${LINKEDIN_SETTINGS_DEFAULTS.window_start}'`));
    expect(settings).toMatch(new RegExp(`window_end time not null default '${LINKEDIN_SETTINGS_DEFAULTS.window_end}'`));
    expect(settings).toMatch(/weekdays_only boolean not null default true/);
    expect(settings).toMatch(new RegExp(`timezone text not null default '${LINKEDIN_SETTINGS_DEFAULTS.timezone}'`));
    expect(settings).toMatch(/paused boolean not null default false/);
    expect(settings).toMatch(/kill_switch boolean not null default false/);
    expect(checkConstraint(settings, "linkedin_settings_window_chk")).toBe("constraint linkedin_settings_window_chk check (window_start < window_end)");
    expect(checkConstraint(settings, "linkedin_settings_pause_pair_chk")).toBe("constraint linkedin_settings_pause_pair_chk check ((paused and pause_reason is not null and paused_at is not null) or (not paused and pause_reason is null and paused_at is null))");
    expect(sorted(quotedList(checkConstraint(settings, "linkedin_settings_pause_reason_chk")))).toEqual(sorted(PAUSE_REASONS));
  });

  it("a contact: the name is trimmed and 1 to the contract's maximum characters; the profile link has the contract's stored form; the states are the contract's six; one person once per company", () => {
    expect(checkConstraint(contacts, "outreach_contacts_name_chk")).toBe(`constraint outreach_contacts_name_chk check (name = btrim(name) and char_length(name) between 1 and ${LINKEDIN_CONTACT_NAME_MAX})`);
    const sqlRegex = /profile_url ~ '([^']+)'/.exec(checkConstraint(contacts, "outreach_contacts_profile_url_chk"))?.[1] ?? "";
    expect(sqlRegex.replace(/\\\./g, "\\.")).toBe(LINKEDIN_PROFILE_URL_RE.source.replace(/\\\//g, "/"));
    expect(sorted(quotedList(checkConstraint(contacts, "outreach_contacts_state_chk")).filter((s) => s !== "connection_state"))).toEqual(sorted(CONNECTION_STATES));
    expect(contacts).toMatch(/connection_state text not null default 'NOT_CONNECTED'/);
    expect(contacts).toMatch(/constraint outreach_contacts_company_link_key unique \(org_id, company_id, profile_url\)/);
  });

  it("a device and a pairing: the label has the contract's maximum, the token and the code are stored as 64 hex characters only, a code lasts at most the contract's minutes and is used once before it ran out", () => {
    const devices = tableBody(beSql, "companion_devices");
    expect(checkConstraint(devices, "companion_devices_label_chk")).toBe(`constraint companion_devices_label_chk check (label = btrim(label) and char_length(label) between 1 and ${DEVICE_LABEL_MAX})`);
    expect(checkConstraint(devices, "companion_devices_token_hash_chk")).toContain("token_hash ~ '^[0-9a-f]{64}$'");
    expect(devices).toMatch(/constraint companion_devices_token_hash_key unique \(token_hash\)/);
    expect(DEVICE_TOKEN_RE.source).toBe("^stc_[0-9a-f]{64}$");
    const pairings = tableBody(beSql, "companion_pairings");
    expect(checkConstraint(pairings, "companion_pairings_code_hash_chk")).toContain("code_hash ~ '^[0-9a-f]{64}$'");
    expect(pairings).toMatch(/constraint companion_pairings_code_hash_key unique \(code_hash\)/);
    expect(checkConstraint(pairings, "companion_pairings_ttl_chk")).toBe(`constraint companion_pairings_ttl_chk check (expires_at > created_at and expires_at <= created_at + interval '${LINKEDIN_PAIRING_TTL_MINUTES} minutes')`);
    expect(checkConstraint(pairings, "companion_pairings_used_chk")).toBe("constraint companion_pairings_used_chk check (used_at is null or (used_at >= created_at and used_at <= expires_at))");
  });

  it("a task: the kinds and states are the contract's, a message carries its draft, version and a 64-character hash and nothing else carries any, the follow-up days are the three quick picks, the attempts stop at the contract's maximum", () => {
    expect(sorted(quotedList(checkConstraint(tasks, "linkedin_tasks_kind_chk")))).toEqual(sorted(["CONNECT", "CHECK_CONNECTION", "MESSAGE"])); // the tables file: three kinds
    expect(sorted(quotedList(checkConstraint(f2Tasks, "linkedin_tasks_kind_chk")))).toEqual(sorted(TASK_KINDS)); // CR-018 phase F2 replaces the constraint: the contract's five
    expect(sorted(quotedList(checkConstraint(tasks, "linkedin_tasks_state_chk")).filter((s) => s !== "state"))).toEqual(sorted(TASK_STATES));
    const shape = checkConstraint(tasks, "linkedin_tasks_message_shape_chk");
    expect(shape).toContain("kind = 'MESSAGE' and draft_id is not null and draft_version is not null and draft_version >= 1 and text_hash is not null and text_hash ~ '^[0-9a-f]{64}$'");
    expect(shape).toContain("kind <> 'MESSAGE' and draft_id is null and draft_version is null and text_hash is null and follow_up_days is null and run_after is null");
    expect(checkConstraint(tasks, "linkedin_tasks_follow_up_chk")).toBe(`constraint linkedin_tasks_follow_up_chk check (follow_up_days is null or follow_up_days in (${OUTREACH_FOLLOW_UP_QUICK_PICKS.join(", ")}))`);
    expect(checkConstraint(tasks, "linkedin_tasks_attempts_chk")).toBe(`constraint linkedin_tasks_attempts_chk check (attempts between 0 and ${LINKEDIN_MAX_ATTEMPTS} and (attempts = 0 or claimed_at is not null))`);
  });

  it("a task's states carry their facts: a claimed task has its device and lease and no other has a lease, a rehearsal marks a claimed task only, an ended task has its end time and only such a task has one", () => {
    expect(checkConstraint(tasks, "linkedin_tasks_claim_chk")).toBe("constraint linkedin_tasks_claim_chk check ((state = 'CLAIMED' and device_id is not null and lease_expires_at is not null) or (state <> 'CLAIMED' and lease_expires_at is null))");
    expect(checkConstraint(tasks, "linkedin_tasks_rehearsal_chk")).toBe("constraint linkedin_tasks_rehearsal_chk check (rehearsed_at is null or state = 'CLAIMED')");
    expect(quotedList(checkConstraint(tasks, "linkedin_tasks_finished_chk")).sort()).toEqual(sorted(TASK_FINAL_STATES));
    expect(checkConstraint(tasks, "linkedin_tasks_finished_chk")).toContain(") = (finished_at is not null)");
  });

  it("every code the contract and the server can write is a fixed word the tables accept (upper-case letters and underscores, 2 to 40), and the tables accept nothing else", () => {
    const re = /result_code ~ '([^']+)'/.exec(checkConstraint(tasks, "linkedin_tasks_result_code_chk"))?.[1] ?? "";
    const needsRe = /needs_person_code ~ '([^']+)'/.exec(checkConstraint(tasks, "linkedin_tasks_needs_person_chk"))?.[1] ?? "";
    expect(re).toBe("^[A-Z_]{2,40}$");
    expect(needsRe).toBe(re);
    const accepted = new RegExp(re);
    for (const code of [...CONNECT_RESULT_CODES, ...CHECK_RESULT_CODES, ...MESSAGE_RESULT_CODES, ...FAILURE_CODES, ...CANCEL_CODES, ...SERVER_FAILURE_CODES, ...NEEDS_PERSON_CODES]) expect(accepted.test(code), code).toBe(true);
    for (const text of ["", "x", "Page said hello", "login needed", "A".repeat(41), "TIME-OUT", "TIMEOUT 1", "https://www.linkedin.com/in/someone"]) expect(accepted.test(text), text).toBe(false);
    const stateRule = checkConstraint(tasks, "linkedin_tasks_result_code_chk");
    expect(stateRule).toContain("(state in ('COMPLETED', 'FAILED', 'CANCELLED') or result_code is null)");
    expect(stateRule).toContain("(state not in ('COMPLETED', 'FAILED', 'CANCELLED') or result_code is not null)");
    expect(checkConstraint(tasks, "linkedin_tasks_needs_person_chk")).toContain("((state = 'NEEDS_PERSON') = (needs_person_code is not null))");
    expect(checkConstraint(tasks, "linkedin_tasks_outreach_chk")).toBe("constraint linkedin_tasks_outreach_chk check (outreach_id is null or (kind = 'MESSAGE' and state = 'COMPLETED'))");
  });

  it("the unique indexes that make the rules hold under concurrency: one live message task per draft, one open connect and one open check per contact, one claimed task per device", () => {
    const index = (name: string) => squash(new RegExp(`create unique index if not exists ${name} on public\\.linkedin_tasks[^;]*;`, "i").exec(beSql)?.[0] ?? "");
    expect(index("linkedin_tasks_live_message_key")).toBe(
      "create unique index if not exists linkedin_tasks_live_message_key on public.linkedin_tasks (draft_id) where kind = 'MESSAGE' and (state in ('QUEUED', 'WAITING_FOR_CONNECTION', 'CLAIMED', 'COMPLETED') or (state = 'NEEDS_PERSON' and needs_person_code = 'DELIVERY_UNKNOWN'));",
    );
    // the one needs-person code that keeps a draft from being queued again is a code of the contract (a message that may already be in the inbox is never sent twice)
    const kept = /needs_person_code = '([A-Z_]+)'/.exec(index("linkedin_tasks_live_message_key"))?.[1] ?? "";
    expect(NEEDS_PERSON_CODES as readonly string[]).toContain(kept);
    expect(kept).toBe("DELIVERY_UNKNOWN");
    expect(index("linkedin_tasks_open_connect_key")).toBe("create unique index if not exists linkedin_tasks_open_connect_key on public.linkedin_tasks (contact_id) where kind = 'CONNECT' and state in ('QUEUED', 'CLAIMED');");
    expect(index("linkedin_tasks_open_check_key")).toBe("create unique index if not exists linkedin_tasks_open_check_key on public.linkedin_tasks (contact_id) where kind = 'CHECK_CONNECTION' and state in ('QUEUED', 'CLAIMED');");
    expect(index("linkedin_tasks_device_claimed_key")).toBe("create unique index if not exists linkedin_tasks_device_claimed_key on public.linkedin_tasks (device_id) where state = 'CLAIMED';");
    expect([...beSql.matchAll(/create unique index/gi)]).toHaveLength(4);
  });

  it("the outreach column: 'person' by default, the values of OUTREACH_SOURCES, and only the LinkedIn channel for the companion", () => {
    const source = squash(/alter table public\.outreach_messages add constraint outreach_messages_source_chk check \([^;]*;/i.exec(beSql)?.[0] ?? "");
    expect(sorted(quotedList(source))).toEqual(sorted(OUTREACH_SOURCES));
    expect(squash(/alter table public\.outreach_messages add constraint outreach_messages_source_channel_chk check \([^;]*;/i.exec(beSql)?.[0] ?? "")).toBe("alter table public.outreach_messages add constraint outreach_messages_source_channel_chk check (source = 'person' or channel = 'linkedin');");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the guards: the state machines are the contract's, in both directions", () => {
  const contactFn = privateFn(secSql, GUARDS.outreach_contacts);
  const taskFn = privateFn(secSql, GUARDS.linkedin_tasks);

  it("the contact guard's connection moves are exactly the union of the server's moves and the person's moves: every pair of states, both directions", () => {
    const moves = textArray(contactFn, "v_moves");
    expect(moves.length).toBeGreaterThan(10);
    expect(new Set(moves).size).toBe(moves.length);
    const fromSql = new Set(moves);
    for (const from of CONNECTION_STATES) {
      for (const to of CONNECTION_STATES) {
        if (from === to) {
          expect(fromSql.has(`${from}>${to}`)).toBe(false);
          continue;
        }
        const union = connectionMoveAllowed(from, to, "server") || connectionMoveAllowed(from, to, "person");
        expect(fromSql.has(`${from}>${to}`), `${from} > ${to}`).toBe(union);
        expect(contactGuardAllows(from, to), `${from} > ${to} (domain)`).toBe(union);
      }
    }
    for (const move of moves) {
      const [from, to] = move.split(">");
      expect(CONNECTION_STATES as readonly string[], move).toContain(from);
      expect(CONNECTION_STATES as readonly string[], move).toContain(to);
    }
  });

  it("a person can never leave REQUEST_QUEUED by the guard's list except where the server may (to the pending state, to connected, back to not connected); CONNECTED has no way out but a person's NOT_CONNECTED", () => {
    const moves = new Set(textArray(contactFn, "v_moves"));
    expect([...moves].filter((m) => m.startsWith("CONNECTED>"))).toEqual(["CONNECTED>NOT_CONNECTED"]);
    expect([...moves].filter((m) => m.startsWith("REQUEST_QUEUED>")).sort()).toEqual(["REQUEST_QUEUED>CONNECTED", "REQUEST_QUEUED>NOT_CONNECTED", "REQUEST_QUEUED>REQUEST_PENDING"]);
    expect(moves.has("NOT_CONNECTED>REQUEST_PENDING")).toBe(false); // a request goes through the queue
  });

  it("a connection move records when it happened and never EARLIER than before: the same instant is allowed (one request makes two moves and a rollback with one `at`), a missing or earlier time is a check violation", () => {
    const text = squash(contactFn);
    expect(text).toContain(
      "if v_row ->> 'connection_changed_at' is null or (v_old ->> 'connection_changed_at' is not null and (v_row ->> 'connection_changed_at')::timestamptz < (v_old ->> 'connection_changed_at')::timestamptz) then raise exception 'a change of the connection state records when it changed, and not earlier than before' using errcode = '23514'; end if;",
    );
    expect(text).not.toContain("is not distinct from v_old -> 'connection_changed_at'"); // the old rule demanded a DIFFERENT time on every move
    // the server's two moves of one request are legal edges, which is why they happen with one `at`
    expect(textArray(contactFn, "v_moves")).toEqual(expect.arrayContaining(["UNKNOWN>NOT_CONNECTED", "NOT_CONNECTED>REQUEST_QUEUED", "REQUEST_QUEUED>NOT_CONNECTED"]));
  });

  it("the contact guard's states and company limit are the contract's", () => {
    expect(sorted(textArray(contactFn, "v_states"))).toEqual(sorted(CONNECTION_STATES));
    expect(contactFn).toMatch(new RegExp(`v_max constant integer := ${LINKEDIN_CONTACTS_PER_COMPANY_MAX};`));
    expect(textArray(contactFn, "v_identity")).toEqual(["id", "org_id", "company_id", "created_at"]);
  });

  it("the task guard's moves are exactly TASK_TRANSITIONS, every edge in both directions, and its final states are the contract's four", () => {
    const moves = textArray(taskFn, "v_moves");
    const fromContract = TASK_STATES.flatMap((from) => TASK_TRANSITIONS[from].map((to) => `${from}>${to}`));
    expect(sorted(moves)).toEqual(sorted(fromContract));
    for (const from of TASK_STATES) for (const to of TASK_STATES) expect(moves.includes(`${from}>${to}`), `${from} > ${to}`).toBe(TASK_TRANSITIONS[from].includes(to));
    expect(sorted(textArray(taskFn, "v_final"))).toEqual(sorted(TASK_FINAL_STATES));
    expect(textArray(taskFn, "v_identity")).toEqual(["id", "org_id", "kind", "company_id", "contact_id", "draft_id", "draft_version", "text_hash", "follow_up_days", "queued_at"]);
    expect(textArray(taskFn, "v_nullable")).toEqual(["queued_by", "outreach_id"]); // device and draft delete the task: nothing nulls them any more
  });

  it("a task that has ended cannot be changed at all (except by a foreign key setting a person, a device or a record to null)", () => {
    expect(squash(taskFn)).toContain("if v_old ->> 'state' = any (v_final) and (v_row - v_nullable) is distinct from (v_old - v_nullable) then raise exception 'a task that has ended cannot be changed' using errcode = '23514';");
  });

  it("a task is queued only when its parts agree: the contact's organization and company, an approved draft of the same company and version, a connected contact for a queued message, a queued or pending request for a waiting one", () => {
    const rules = [
      "a task starts QUEUED or WAITING_FOR_CONNECTION",
      "a task starts with no attempt",
      "a task must belong to a contact of its own organization and company",
      "a message task must belong to an existing draft",
      "a message task must belong to a draft of its own organization",
      "a message task must belong to the company of its draft",
      "only an approved draft can be queued for the companion",
      "a message task must name the approved version of its draft",
      "a message is queued only for a connected contact",
      "a message waits only for a contact whose request is queued or pending",
      "a connection request task needs a queued request on its contact",
      "a check needs a contact whose request is pending or unknown",
      "a task is claimed by a paired device of its own organization",
      "a message is claimed or queued only for a connected contact",
      "the number of attempts cannot go down",
      "the time of the last claim cannot go back",
      "a message that was claimed cannot be queued again",
    ];
    for (const rule of rules) expect(taskFn, rule).toContain(`raise exception '${rule}' using errcode = '23514'`);
    expect(taskFn).toMatch(/v_draft ->> 'state' is distinct from 'APPROVED'/);
  });

  it("a message that was claimed for real never goes back to QUEUED (the lease of a message that ran out ends NEEDS_PERSON with DELIVERY_UNKNOWN instead); only a rehearsal claim, which has no claim time and no attempt, may", () => {
    const text = squash(taskFn);
    expect(text).toContain("if v_kind = 'MESSAGE' and v_old ->> 'state' = 'CLAIMED' and v_state = 'QUEUED' and v_old ->> 'rehearsed_at' is null then raise exception 'a message that was claimed cannot be queued again' using errcode = '23514'; end if;");
    // the rule sits inside the block that handles a change of state, right after the contract's edges are checked (so the edge CLAIMED>QUEUED stays in the contract's table for the other kinds and for a rehearsal)
    expect(text.indexOf("a message that was claimed cannot be queued again")).toBeGreaterThan(text.indexOf("a task cannot move from"));
    expect(textArray(taskFn, "v_moves")).toContain("CLAIMED>QUEUED");
    expect(TASK_TRANSITIONS.CLAIMED).toContain("QUEUED");
    // the claim function marks a rehearsal with rehearsed_at only (no claim time, no attempt) and a real claim clears it: exactly what the rule above reads
    const claimText = squash(latestClaimSql);
    expect(claimText).toContain("rehearsed_at = p_now where id = t.id");
    expect(claimText).toContain("claimed_at = p_now, attempts = t.attempts + 1, rehearsed_at = null where id = t.id");
  });

  it("the other guards: a device is never un-revoked or re-labelled, a used pairing code stays used, the time zone must be one the database knows", () => {
    const devices = privateFn(secSql, GUARDS.companion_devices);
    const pairings = privateFn(secSql, GUARDS.companion_pairings);
    const settingsFn = privateFn(secSql, GUARDS.linkedin_settings);
    expect(textArray(devices, "v_identity")).toEqual(["id", "org_id", "label", "token_hash", "created_at"]);
    expect(devices).toContain("a revoked device stays revoked");
    expect(devices).toContain("a device starts as not revoked");
    expect(textArray(pairings, "v_identity")).toEqual(["id", "org_id", "code_hash", "created_at", "expires_at"]);
    expect(pairings).toContain("a used pairing code stays used");
    expect(pairings).toContain("a pairing code starts as unused");
    expect(settingsFn).toContain("pg_catalog.pg_timezone_names");
    expect(settingsFn).toContain("settings field org_id cannot be changed");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the guard functions: security definer, fixed search path, a check violation for every refusal, nothing callable by a signed-in user", () => {
  it.each(Object.entries(GUARDS))("%s: private.%s is SECURITY DEFINER with an empty search_path, revoked from public, anon and authenticated, and attached as a before insert or update row trigger", (table, name) => {
    const fn = privateFn(secSql, name);
    expect(fn, name).not.toBe("");
    expect(fn).toMatch(/\bsecurity\s+definer\b/i);
    expect(fn).toMatch(/\bset\s+search_path\s*=\s*''/i);
    expect(fn).toMatch(/returns trigger/i);
    expect(secSql).toMatch(new RegExp(`revoke all on function private\\.${name}\\(\\) from public, anon, authenticated;`, "i"));
    expect(secSql).toMatch(new RegExp(`create trigger ${table}_guard\\s+before insert or update on public\\.${table}\\s+for each row execute function private\\.${name}\\(\\);`, "i"));
    expect(secSql).not.toMatch(new RegExp(`grant execute on function private\\.${name}`, "i"));
  });

  it("every refusal in every guard raises a check violation (23514) and nothing else, and every table it names is written with its schema", () => {
    for (const name of [...Object.values(GUARDS), OUTREACH_FN]) {
      const fn = privateFn(secSql, name);
      const raises = fn.match(/raise exception[^;]*;/gi) ?? [];
      expect(raises.length, name).toBeGreaterThan(0);
      for (const r of raises) expect(r, `${name}: ${r}`).toMatch(/using errcode = '23514';$/);
      expect(fn, name).not.toMatch(/\braise\s+(?:notice|warning|info|log|debug)\b/i);
      for (const m of fn.matchAll(/\b(?:from|join|update)\s+([a-z_][a-z0-9_]*)(?=[\s(;])/gi)) {
        if (/^v_/i.test(m[1])) continue; // `is distinct from v_old`: a variable, not a table
        expect(["public", "pg_catalog", "private"], `${name}: unqualified table ${m[1]}`).toContain(m[1].toLowerCase());
      }
    }
  });

  it("no guard message carries a value of a row: the messages hold the names of columns, states and counts only (never a name, a link, a hash, a token or a text)", () => {
    for (const name of Object.values(GUARDS)) {
      for (const m of privateFn(secSql, name).matchAll(/raise exception '([^']*)'([^;]*);/gi)) {
        const args = m[2];
        expect(args, `${name}: ${m[1]}`).not.toMatch(/->>\s*'(?:name|profile_url|label|token_hash|code_hash|text_hash|result_code|needs_person_code)'/i);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the outreach guard replaced: the phase C text plus exactly one marked block", () => {
  const raw = (file: string) => migrations.find((m) => m.name === file)?.sql ?? "";
  const newRaw = privateFn(sec, OUTREACH_FN);
  const phaseCRaw = privateFn(raw(CAMPAIGNS_GUARD_FILE), OUTREACH_FN);
  const MARKED = /[ \t]*--[ \t]*>>> CR-016 phase E1[^\n]*\r?\n[\s\S]*?[ \t]*--[ \t]*<<< CR-016 phase E1[^\n]*\r?\n/;
  const rule = MARKED.exec(newRaw)?.[0] ?? "";
  const withoutRule = newRaw.replace(MARKED, "");

  it("is defined in the phase A file, in the phase C file and, replaced once more, in this phase's guard file: never edited in an applied file", () => {
    const all = migrations.filter((m) => privateFn(stripSqlComments(m.sql), OUTREACH_FN) !== "").map((m) => m.name);
    // CR-018 phase F3 replaces the function once more, later (sql-policies-cr018-f3.test.ts proves that one): this test is about the definers up to this phase.
    for (const later of all.filter((n) => n > SEC_FILE)) expect(later, later).toMatch(/_cr018_/);
    const definers = all.filter((n) => !/_cr018_/.test(n));
    expect(definers).toContain(OUTREACH_GUARD_FILE);
    expect(definers.at(-1)).toBe(SEC_FILE);
    expect(definers.at(-2)).toBe(CAMPAIGNS_GUARD_FILE);
    expect(definers.filter((n) => /_cr016_/.test(n))).toEqual([SEC_FILE]);
    expect(phaseCRaw).not.toBe("");
    expect(phaseCRaw).not.toMatch(/source|companion|CR-016/i); // the phase C text knows nothing of this phase
  });

  it("the function with the one marked block cut out is the phase C function word for word (comments included)", () => {
    expect(rule).not.toBe("");
    expect(squash(withoutRule)).toBe(squash(phaseCRaw));
  });

  it("there is exactly one such block, inside the body, and it says: `source` never changes, and a row recorded by the companion needs a claimed message task for its draft in its own organization", () => {
    expect(newRaw.match(/>>> CR-016 phase E1/g)).toHaveLength(1);
    expect(newRaw.match(/<<< CR-016 phase E1/g)).toHaveLength(1);
    const body = squash(stripSqlComments(rule));
    expect(body).toContain("if tg_op = 'UPDATE' and v_row -> 'source' is distinct from v_old -> 'source' then raise exception 'outreach message field source cannot be changed' using errcode = '23514'; end if;");
    expect(body).toContain("if tg_op = 'INSERT' and v_row ->> 'source' = 'companion' then");
    expect(body).toContain("k.draft_id::text = v_row ->> 'draft_id' and k.org_id::text = v_row ->> 'org_id' and k.kind = 'MESSAGE' and k.state = 'CLAIMED' and k.rehearsed_at is null");
    expect(body).toContain("a message recorded by the companion needs a claimed message task of its own organization");
    expect([...body.matchAll(/raise exception/g)]).toHaveLength(2);
  });

  it("the claimed task that allows a companion record must name rehearsed_at: a rehearsal claim (which sent nothing, and is the only claim with rehearsed_at set) never produces one", () => {
    const exists = /if not exists \(([\s\S]*?)\) then/.exec(squash(stripSqlComments(rule)))?.[1] ?? "";
    expect(exists).toContain("from public.linkedin_tasks k");
    expect(exists).toMatch(/\bk\.state = 'CLAIMED' and k\.rehearsed_at is null\b/);
    // and the claim function really sets rehearsed_at on a rehearsal only
    const claimText = squash(latestClaimSql);
    expect(claimText).toContain("rehearsed_at = p_now where id = t.id");
    expect(claimText).toContain("rehearsed_at = null where id = t.id");
  });

  it("keeps the same security properties as before: SECURITY DEFINER, empty search_path, revoked from the API roles, the trigger re-created on the same function", () => {
    const fn = privateFn(secSql, OUTREACH_FN);
    expect(fn).toMatch(/\bsecurity\s+definer\b/i);
    expect(fn).toMatch(/\bset\s+search_path\s*=\s*''/i);
    expect(secSql).toMatch(new RegExp(`revoke all on function private\\.${OUTREACH_FN}\\(\\) from public, anon, authenticated;`, "i"));
    expect(secSql).toMatch(new RegExp(`create trigger outreach_messages_guard\\s+before insert or update on public\\.outreach_messages\\s+for each row execute function private\\.${OUTREACH_FN}\\(\\);`, "i"));
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the two functions that must be one database step each", () => {
  const claim = latestClaimSql; // the LATEST definition: the second version, in the claim-clock fix file
  const pair = publicFn(beSql, "companion_pair_device");

  it("both run with the caller's own rights and a fixed empty search_path, and only the server role may run them (in both files)", () => {
    for (const [name, fn, args] of [
      ["linkedin_claim_task", claim, "uuid, uuid, uuid, boolean, timestamptz, integer"],
      ["companion_pair_device", pair, "text, text, text, timestamptz"],
    ] as const) {
      expect(fn, name).not.toBe("");
      expect(fn, name).toMatch(/\bsecurity\s+invoker\b/i);
      expect(fn, name).not.toMatch(/\bsecurity\s+definer\b/i);
      expect(fn, name).toMatch(/\bset\s+search_path\s*=\s*''/i);
      for (const sql of name === "linkedin_claim_task" ? [beSql, secSql, fixSql] : [beSql, secSql]) {
        expect(sql, name).toMatch(new RegExp(`revoke all on function public\\.${name}\\(${args}\\) from public, anon, authenticated;`, "i"));
        expect(sql, name).toMatch(new RegExp(`grant execute on function public\\.${name}\\(${args}\\) to service_role;`, "i"));
      }
    }
    expect(secSql).toMatch(/to_regprocedure\('public\.linkedin_claim_task\(/);
    expect(secSql).toMatch(/to_regprocedure\('public\.companion_pair_device\(/);
  });

  it("every table either function reads or writes is written with its schema (the search path is empty)", () => {
    for (const [name, fn] of [["claim", claim], ["pair", pair]] as const) {
      for (const m of fn.matchAll(/\b(?:from|join|update|insert\s+into)\s+([a-z_][a-z0-9_]*)(?=[\s(;])/gi)) {
        expect(["public", "pg_catalog"], `${name}: unqualified ${m[1]}`).toContain(m[1].toLowerCase());
      }
    }
  });

  it("the claim locks the organization's settings row FIRST (so two claims of one organization run one after the other), then the task row, and only then counts and updates", () => {
    const text = squash(stripSqlComments(claim));
    const lockSettings = text.indexOf("from public.linkedin_settings where org_id = p_org_id for update");
    const lockTask = text.indexOf("from public.linkedin_tasks where id = p_task_id and org_id = p_org_id for update");
    const firstCount = text.indexOf("select count(*)");
    const firstUpdate = text.indexOf("update public.linkedin_tasks set state = 'CLAIMED'");
    expect(lockSettings).toBeGreaterThan(0);
    expect(lockTask).toBeGreaterThan(lockSettings);
    expect(firstCount).toBeGreaterThan(lockTask);
    expect(firstUpdate).toBeGreaterThan(firstCount);
    expect(text.match(/for update/g)).toHaveLength(2);
  });

  it("the claim answers with the contract's reasons and the two it adds (the device was revoked, the task was taken), in the contract's order, and never an unknown one", () => {
    const reasons = [...claim.matchAll(/'reason', '([A-Z_]+)'/g)].map((m) => m[1]);
    const allowed = [...NO_TASK_REASONS, "DEVICE_REVOKED", "TASK_TAKEN"] as string[];
    for (const r of reasons) expect(allowed, r).toContain(r);
    const firstOf = (r: string) => reasons.indexOf(r);
    const order = ["DISABLED", "KILL_SWITCH", "PAUSED", "DEVICE_REVOKED", "DEVICE_BUSY", "TASK_TAKEN", "DAILY_LIMIT", "HOURLY_LIMIT", "MIN_GAP"];
    for (const r of order) expect(firstOf(r), r).toBeGreaterThanOrEqual(0);
    expect(order.map(firstOf)).toEqual([...order.map(firstOf)].sort((a, b) => a - b));
    expect(["DISABLED", "KILL_SWITCH", "PAUSED", "DEVICE_BUSY", "DAILY_LIMIT", "HOURLY_LIMIT", "MIN_GAP"].map((r) => NO_TASK_REASONS.indexOf(r as never))).toEqual([0, 1, 2, 4, 5, 6, 7]);
  });

  it("the claim counts the way the service does: the calendar day in the settings' time zone, the last 60 minutes, the last 7 days for connection requests, and the minimum gap since the last claim of any kind; a rehearsal counts nothing and uses no attempt", () => {
    const text = squash(stripSqlComments(claim));
    expect(text).toContain("v_day_start := date_trunc('day', p_now at time zone s.timezone) at time zone s.timezone;");
    expect(text).toContain("x.claimed_at > p_now - interval '60 minutes'");
    expect(text).toContain("x.claimed_at > p_now - interval '7 days'");
    expect(text).toContain("p_now < v_last + make_interval(mins => s.min_gap_minutes)");
    expect(text).toContain("select max(x.claimed_at) into v_last from public.linkedin_tasks x where x.org_id = p_org_id and x.claimed_at is not null;");
    expect(text).toMatch(/if p_rehearse then update public\.linkedin_tasks set state = 'CLAIMED', device_id = p_device_id, lease_expires_at = p_now \+ make_interval\(secs => p_lease_seconds\), rehearsed_at = p_now where id = t\.id/);
    expect(text).toMatch(/else update public\.linkedin_tasks set state = 'CLAIMED', device_id = p_device_id, lease_expires_at = p_now \+ make_interval\(secs => p_lease_seconds\), claimed_at = p_now, attempts = t\.attempts \+ 1, rehearsed_at = null where id = t\.id/);
    expect(text).toContain(`(not p_rehearse and t.attempts >= ${LINKEDIN_MAX_ATTEMPTS})`);
    expect(text).toContain("(t.kind = 'MESSAGE' and t.attempts >= 1)"); // a message is claimed for real once: it is never handed out again
    // the daily, hourly and weekly counters count claims of the task's own kind; the connection cap is the only weekly one
    expect(text).toContain("x.kind = t.kind and x.claimed_at is not null and x.claimed_at >= v_day_start");
    expect(text).toContain("if t.kind = 'CONNECT' then select count(*) into v_week_count");
  });

  it("the claim counts EVERY recorded claim, also one stamped later than this call's time (a request that started earlier but took the lock later, or app clocks a few ms apart): no upper bound on claimed_at is left, and a claim stamped after p_now holds the minimum gap back", () => {
    const text = squash(claim);
    expect(text).not.toMatch(/claimed_at\s*<=?\s*p_now/);
    expect(text).not.toContain("<= p_now");
    expect(text).toContain("select count(*) into v_day_count from public.linkedin_tasks x where x.org_id = p_org_id and x.kind = t.kind and x.claimed_at is not null and x.claimed_at >= v_day_start; if v_day_count >= v_day_limit then");
    expect(text).toContain("select count(*) into v_week_count from public.linkedin_tasks x where x.org_id = p_org_id and x.kind = 'CONNECT' and x.claimed_at is not null and x.claimed_at > p_now - interval '7 days'; if v_week_count >= s.connect_weekly then");
    expect(text).toContain("select count(*) into v_hour_count from public.linkedin_tasks x where x.org_id = p_org_id and x.kind = t.kind and x.claimed_at is not null and x.claimed_at > p_now - interval '60 minutes'; if v_hour_count >= v_hour_limit then");
    // the gap test is unchanged: a last claim later than p_now gives p_now < v_last + gap, so the call is refused with MIN_GAP
    expect(text).toContain("if v_last is not null and p_now < v_last + make_interval(mins => s.min_gap_minutes) then return jsonb_build_object('ok', false, 'reason', 'MIN_GAP');");
  });

  it("the second version of the claim function is the latest definition and replaces the first (applied, never edited) word for word except the four removed filters; its file only creates the function and restates the revoke and the grant", () => {
    expect(claimDefiners.map((m) => m.name)).toEqual([BE_FILE, CLAIM_FIX_FILE]); // (CR-016 era; phase F2's third version is proved in sql-policies-cr018-f2.test.ts)
    expect(latestClaimFile).toBe(CLAIM_FIX_FILE);
    const first = squash(publicFn(beSql, "linkedin_claim_task"));
    expect(first.split(" and x.claimed_at <= p_now")).toHaveLength(5); // the first version has the four filters: the applied file is untouched
    expect(squash(first.split(" and x.claimed_at <= p_now").join(""))).toBe(squash(claim));
    // same signature and attributes
    const head = (fn: string) => /create or replace function public\.linkedin_claim_task\(([\s\S]*?)\)\s*returns jsonb\s+language plpgsql\s+security invoker\s+set search_path = ''\s+as \$\$/i.exec(fn)?.[0] ?? "";
    expect(head(claim)).not.toBe("");
    expect(squash(head(claim))).toBe(squash(head(publicFn(beSql, "linkedin_claim_task"))));
    // nothing but the function, the revoke and the grant, restated so that the file can be run twice
    const rest = squash(fixSql.replace(claim, ""));
    expect(rest).toBe("revoke all on function public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer) from public, anon, authenticated; grant execute on function public.linkedin_claim_task(uuid, uuid, uuid, boolean, timestamptz, integer) to service_role;");
    expect(fixSql).not.toMatch(/\b(?:drop|alter|truncate|rename)\b/i);
    // the header says why and what it replaces
    expect(fix).toMatch(/LOW-10/);
    expect(fix).toMatch(/Replaces `public\.linkedin_claim_task` of\s+--\s+20261215150000_be_cr016_linkedin_tables\.sql/);
    expect(fix).toMatch(/earlier started request|started earlier and took the lock later/);
  });

  it("the claim checks the switches in the contract's order (switched off, kill switch, paused) and that the device is paired in the organization, not revoked and not busy; a message is claimed only for a connected contact", () => {
    const text = squash(stripSqlComments(claim));
    const at = (s: string) => text.indexOf(s);
    expect(at("not s.enabled")).toBeGreaterThan(0);
    expect(at("if s.kill_switch then")).toBeGreaterThan(at("not s.enabled"));
    expect(at("if s.paused then")).toBeGreaterThan(at("if s.kill_switch then"));
    expect(at("d.id = p_device_id and d.org_id = p_org_id and d.revoked_at is null")).toBeGreaterThan(at("if s.paused then"));
    expect(at("x.device_id = p_device_id and x.state = 'CLAIMED'")).toBeGreaterThan(at("d.revoked_at is null"));
    expect(text).toContain("t.kind = 'MESSAGE' and not exists ( select 1 from public.outreach_contacts c where c.id = t.contact_id and c.org_id = p_org_id and c.connection_state = 'CONNECTED' )");
  });

  it("the pairing counts the wrong codes of the last 10 minutes, refuses 300 or more with the same answer as a wrong code, uses a code once (one statement) and never returns the token hash", () => {
    const text = squash(stripSqlComments(pair));
    expect(text).toContain(`failed_at > p_now - interval '${PAIRING_FAILURE_WINDOW_MINUTES} minutes'`);
    expect(text).toContain(`if v_failures >= ${PAIRING_FAILURE_LIMIT} then return jsonb_build_object('ok', false);`);
    expect(text).toContain("update public.companion_pairings set used_at = p_now where code_hash = p_code_hash and used_at is null and expires_at > p_now returning * into v_pairing;");
    expect(text).toContain("insert into public.companion_pairing_failures (failed_at) values (p_now); return jsonb_build_object('ok', false);");
    expect(text).toContain("delete from public.companion_pairing_failures where failed_at < p_now - interval '1 day'");
    // a wrong, used, expired and locked-out code are the same answer: there are two ways out with `ok: false`, and both are the bare answer (no reason)
    expect([...text.matchAll(/jsonb_build_object\('ok', false(?:, [^)]*)?\)/g)].map((m) => m[0])).toEqual(Array(2).fill("jsonb_build_object('ok', false)"));
    const device = /'device', jsonb_build_object\(([^;]*)\)\s*\);/.exec(text)?.[1] ?? "";
    expect(device).not.toMatch(/token_hash|code_hash|p_token_hash|p_code_hash/);
    expect([...device.matchAll(/'([a-z_]+)', v_device\./g)].map((m) => m[1])).toEqual(["id", "org_id", "label", "paired_by", "created_at", "last_seen_at", "revoked_at"]);
    expect(PAIRING_FAILURE_LIMIT).toBe(300); // 40-bit codes that live 10 minutes: 300 guesses in a window are safe, and a low number would let a stranger lock every organization out
    expect(PAIRING_FAILURE_WINDOW_MINUTES).toBe(10);
  });

  it("neither function ever writes a name, a link or a text: they read ids, times, counts and states", () => {
    for (const fn of [claim, pair]) {
      const text = stripSqlComments(fn);
      expect(text).not.toMatch(/\bprofile_url\b|\bname\b\s*[=,)]|\bsegments\b|\bsubject\b/i);
    }
  });
});
