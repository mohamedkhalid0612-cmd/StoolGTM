/**
 * Offline SQL review tests (CR-018 phase F1, the Autopilot, server side): the tables file (WS-BE block, `20261216030000_be_cr018_autopilot.sql`) and the guard file (WS-SEC block,
 * `20261216040000_sec_cr018_draft_autopilot_guard.sql`, which replaces the drafts guard `private.m5_check_drafts()` once more and adds `drafts.approved_via`). No database needed.
 * Source of truth: lib/contracts/autopilot.ts and project-docs/cr018-kickoff.md.
 *
 * HONEST SCOPE: nothing here runs the SQL, and nothing here parses it (there is no SQL parser in this repository). The tests read the migration text and compare its constants with the contract in both
 * directions (the ranges, the defaults, the reasons, the metrics), prove the security properties that the text can show (row security on, no policy, no signed-in grant, a fixed search_path, a check
 * violation for every refusal, service-role-only execute), and prove "the same function plus one block" for the drafts guard by cutting the marked block out and comparing the rest with the latest applied
 * text (CR-015 phase D) word for word, so the person's approval rules are provably untouched. The live proof (the refusals with the service role, the take function under real concurrency, a first run
 * of both files with no syntax error) is a later test that needs the migrations applied, which needs the owner's separate yes.
 */
import { describe, expect, it } from "vitest";
import {
  APPROVED_VIA,
  AUTOPILOT_DEFAULTS,
  AUTOPILOT_FOLLOW_UP_DAYS,
  AUTOPILOT_HOLD_REASONS,
  AUTOPILOT_LIMIT_CEILINGS,
  AUTOPILOT_MIN_BANDS,
  AUTOPILOT_PAUSE_REASONS,
  AutopilotDayNumbers,
  DRAFT_TRANSITIONS,
} from "@/lib/contracts";
import { guardFunctionSql, parseDraftGuardSpec } from "@/lib/security/draft-guard";
import { readMigrations, stripSqlComments } from "@/lib/security/sql";

const BE_FILE = "20261216030000_be_cr018_autopilot.sql";
const SEC_FILE = "20261216040000_sec_cr018_draft_autopilot_guard.sql";
const PREVIOUS_GUARD_FILE = "20261215130000_sec_cr015_followup_guard.sql"; // the latest applied text of the drafts guard
const M5_GUARD_FILE = "20261210030000_sec_m5_drafts_guard.sql";
const LAST_EARLIER_FILE = "20261216010000_sec_cr016_bell_guard.sql";
const FN = "m5_check_drafts";
const TABLES = ["autopilot_settings", "autopilot_decisions", "autopilot_counters"] as const;

const migrations = readMigrations();
const be = migrations.find((m) => m.name === BE_FILE)?.sql ?? "";
const sec = migrations.find((m) => m.name === SEC_FILE)?.sql ?? "";
const previous = migrations.find((m) => m.name === PREVIOUS_GUARD_FILE)?.sql ?? "";
const beSql = stripSqlComments(be);
const secSql = stripSqlComments(sec);

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const definition = (sql: string, schema: string, name: string): string => new RegExp(`create or replace function ${schema}\\.${name}\\([^)]*\\)[\\s\\S]*?\\r?\\n\\$\\$;`, "i").exec(sql)?.[0] ?? "";
const tableBody = (sql: string, table: string): string => new RegExp(`create table if not exists public\\.${table} \\(([\\s\\S]*?)\\n\\);`, "i").exec(sql)?.[1] ?? "";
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
const quoted = (text: string): string[] => [...text.matchAll(/'([A-Za-z_]+)'/g)].map((m) => m[1]);
const sorted = (xs: readonly string[]) => [...xs].sort();

const newRaw = definition(sec, "private", FN); // with its comments: the marked block is cut out of this text
const newFn = definition(secSql, "private", FN);
const oldFn = definition(stripSqlComments(previous), "private", FN);
const MARK_OPEN = /[ \t]*-- >>> CR-018[^\n]*\n/;
const MARK_CLOSE = /-- <<< CR-018[^\n]*\n/;
const blockStart = newRaw.search(MARK_OPEN);
const closeMatch = MARK_CLOSE.exec(newRaw);
const blockEnd = closeMatch ? closeMatch.index + closeMatch[0].length : -1;
const block = blockStart >= 0 && blockEnd > blockStart ? newRaw.slice(blockStart, blockEnd) : "";
const withoutBlock = block ? newRaw.slice(0, blockStart) + newRaw.slice(blockEnd) : newRaw;
const rules = squash(stripSqlComments(block));

// ---------------------------------------------------------------------------------------------------------------------
describe("CR-018 phase F1 migrations: the files", () => {
  it("are two new files: the tables first (WS-BE block), the guard after them (WS-SEC block), both after every earlier file, and nothing sorts after them", () => {
    expect(be).not.toBe("");
    expect(sec).not.toBe("");
    expect(LAST_EARLIER_FILE < BE_FILE && BE_FILE < SEC_FILE).toBe(true);
    // (phases F2 to F4 add more files after these two; their own tests prove them: tests/security/sql-policies-cr018-f2.test.ts for the people search)
    expect(migrations.filter((m) => /_cr018_/.test(m.name) && m.name <= SEC_FILE).map((m) => m.name)).toEqual([BE_FILE, SEC_FILE]);
    expect(migrations.map((m) => m.name).filter((n) => n > LAST_EARLIER_FILE && n <= SEC_FILE)).toEqual([BE_FILE, SEC_FILE]);
  });

  it("both say in their header that they are NOT APPLIED, what they do not check and what they assume; the guard says the replaced files are never edited", () => {
    for (const text of [be, sec]) {
      expect(text).toMatch(/NOT APPLIED/);
      expect(text).toMatch(/NOT checked here \(code only/);
      expect(text).toMatch(/ASSUMPTIONS \(coordinator/);
    }
    expect(sec).toMatch(/are NEVER edited/);
  });

  it("nothing existing was edited: no older migration mentions an Autopilot table or function or the new column", () => {
    for (const m of migrations.filter((x) => x.name < BE_FILE)) {
      expect(stripSqlComments(m.sql), m.name).not.toMatch(/\b(?:autopilot_settings|autopilot_decisions|autopilot_counters|autopilot_take|approved_via)\b/i);
    }
  });

  it("only create: no drop of a table, column, function, policy or index, no rename, no truncate, no delete, no dynamic SQL; the only drops are this file's own constraints (so it can run twice) and the guard trigger", () => {
    for (const [name, sql] of [[BE_FILE, beSql], [SEC_FILE, secSql]] as const) {
      expect(sql, name).not.toMatch(/\bdrop\s+(?:table|column|schema|function|policy|index|type)\b/i);
      expect(sql, name).not.toMatch(/\brename\b|\btruncate\b|\bdelete\s+from\b/i);
      expect(sql, name).not.toMatch(/\bexecute\s+(?:format|'|\$)/i);
    }
    expect([...secSql.matchAll(/\bdrop\s+constraint\s+if\s+exists\s+(\w+)/gi)].map((m) => m[1])).toEqual(["drafts_approved_via_chk", "drafts_approved_via_no_approver_chk"]);
    expect([...secSql.matchAll(/\bdrop\s+trigger\s+if\s+exists\s+(\w+)/gi)].map((m) => m[1])).toEqual(["drafts_m5_guard"]);
  });

  it("creates exactly three tables and one function in the tables file, and exactly one column in the guard file", () => {
    expect([...beSql.matchAll(/create\s+table\s+if\s+not\s+exists\s+public\.(\w+)/gi)].map((m) => m[1])).toEqual([...TABLES]);
    expect([...beSql.matchAll(/create\s+or\s+replace\s+function\s+(\w+\.\w+)/gi)].map((m) => m[1])).toEqual(["public.autopilot_take"]);
    expect(secSql).not.toMatch(/\bcreate\s+table\b/i);
    expect([...secSql.matchAll(/alter\s+table\s+public\.(\w+)\s+add\s+column\s+if\s+not\s+exists\s+(\w+)\s+(\w+)\s+null/gi)].map((m) => `${m[1]}.${m[2]} ${m[3]}`)).toEqual(["drafts.approved_via text"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("deny by default: row security on, no policy, no signed-in privilege", () => {
  it.each(TABLES)("%s: row level security is on, there is no policy, nothing goes to anon, authenticated or public, and the server role gets select, insert and update only", (table) => {
    expect(beSql).toMatch(new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    expect(beSql).toMatch(new RegExp(`revoke all on public\\.${table} from public, anon, authenticated, service_role;`, "i"));
    expect(beSql).toMatch(new RegExp(`grant select, insert, update on public\\.${table} to service_role;`, "i"));
    expect(beSql).not.toMatch(new RegExp(`grant[^;]*\\bon public\\.${table} to (?:anon|authenticated|public)\\b`, "i"));
    expect(beSql).not.toMatch(/\bdelete\b[^;]*\bon public\.autopilot/i);
  });

  it("there is no policy, no disable of row security and no grant to anon, authenticated or public in either file", () => {
    for (const sql of [beSql, secSql]) {
      expect(sql).not.toMatch(/create policy|disable row level security/i);
      expect(sql).not.toMatch(/grant\b[^;]*\bto\s+(?:anon|authenticated|public)\b/i);
    }
  });

  it("autopilot_take: security invoker, an empty search_path, execute for the service role only", () => {
    const fn = definition(beSql, "public", "autopilot_take");
    expect(fn).toMatch(/^create or replace function public\.autopilot_take\(p_org uuid, p_day date, p_metric text, p_limit integer\)\s+returns boolean\s+language plpgsql\s+security invoker\s+set search_path = ''/i);
    expect(beSql).toMatch(/revoke all on function public\.autopilot_take\(uuid, date, text, integer\) from public, anon, authenticated;/i);
    expect(beSql).toMatch(/grant execute on function public\.autopilot_take\(uuid, date, text, integer\) to service_role;/i);
    // every table name inside is schema-qualified (the search_path is empty)
    for (const m of fn.matchAll(/\b(?:from|into|update|join)\s+(?!public\.)(\w+)/gi)) expect(["v_count", "c", "set"], m[0]).toContain(m[1]);
  });

  it("autopilot_take is ONE insert-or-update statement: it counts only when the new number is within the limit, and a limit of 0 or less never passes and writes nothing", () => {
    const fn = squash(definition(beSql, "public", "autopilot_take"));
    expect(fn).toContain("if p_limit is null or p_limit <= 0 then return false; end if;");
    expect(fn).toContain("insert into public.autopilot_counters as c (org_id, day, metric, count) values (p_org, p_day, p_metric, 1) on conflict (org_id, day, metric) do update set count = c.count + 1 where c.count < p_limit returning c.count into v_count;");
    expect(fn).toContain("return v_count is not null;");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the tables agree with the contract in both directions", () => {
  const settings = tableBody(beSql, "autopilot_settings");

  it("autopilot_settings: the switch is off by default, the lowest band is HIGH by default and only HIGH or MEDIUM, and the defaults are the contract's", () => {
    expect(settings).toMatch(/enabled boolean not null default false/i);
    expect(settings).toMatch(/min_band text not null default 'HIGH'/i);
    expect(sorted(quoted(checkConstraint(settings, "autopilot_settings_min_band_chk")))).toEqual(sorted(["min_band", "in", ...AUTOPILOT_MIN_BANDS].filter((x) => x === x.toUpperCase())));
    expect(AUTOPILOT_DEFAULTS.enabled).toBe(false);
    expect(AUTOPILOT_DEFAULTS.min_band).toBe("HIGH");
    expect(settings).toMatch(new RegExp(`discovery_runs_per_day integer not null default ${AUTOPILOT_DEFAULTS.discovery_runs_per_day}\\b`, "i"));
    expect(settings).toMatch(new RegExp(`companies_per_day integer not null default ${AUTOPILOT_DEFAULTS.companies_per_day}\\b`, "i"));
    expect(settings).toMatch(new RegExp(`follow_up_after_days integer not null default ${AUTOPILOT_DEFAULTS.follow_up_after_days}\\b`, "i"));
  });

  it("autopilot_settings: the ranges are the contract's ceilings and the follow-up delay range, from 0 (switched off) for the daily limits", () => {
    expect(checkConstraint(settings, "autopilot_settings_discovery_chk")).toBe(`constraint autopilot_settings_discovery_chk check (discovery_runs_per_day between 0 and ${AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day})`);
    expect(checkConstraint(settings, "autopilot_settings_companies_chk")).toBe(`constraint autopilot_settings_companies_chk check (companies_per_day between 0 and ${AUTOPILOT_LIMIT_CEILINGS.companies_per_day})`);
    expect(checkConstraint(settings, "autopilot_settings_follow_up_chk")).toBe(`constraint autopilot_settings_follow_up_chk check (follow_up_after_days between ${AUTOPILOT_FOLLOW_UP_DAYS.min} and ${AUTOPILOT_FOLLOW_UP_DAYS.max})`);
  });

  it("autopilot_settings: the pause reasons are the contract's, and the pause, its reason and its time go together", () => {
    expect(sorted(quoted(checkConstraint(settings, "autopilot_settings_pause_reason_chk")).filter((w) => w === w.toUpperCase()))).toEqual(sorted(AUTOPILOT_PAUSE_REASONS));
    expect(checkConstraint(settings, "autopilot_settings_pause_pair_chk")).toBe("constraint autopilot_settings_pause_pair_chk check (paused = (pause_reason is not null) and paused = (paused_at is not null))");
  });

  it("autopilot_settings: the primary key is the organization, removed with it, and the tick lease and the last tick are there", () => {
    expect(settings).toMatch(/org_id uuid primary key references public\.organizations \(id\) on delete cascade/i);
    for (const column of ["last_tick_at timestamptz null", "tick_lease_until timestamptz null", "tick_lease_owner uuid null", "updated_by uuid null references auth.users (id) on delete set null"]) expect(squash(settings)).toContain(column);
  });

  it("autopilot_decisions: one decision per draft version (the draft is the key and its delete removes the decision), RELEASED or HELD, with the contract's reasons as fixed words and no text column at all", () => {
    const decisions = tableBody(beSql, "autopilot_decisions");
    expect(decisions).toMatch(/draft_id uuid primary key references public\.drafts \(id\) on delete cascade/i);
    expect(sorted(quoted(checkConstraint(decisions, "autopilot_decisions_decision_chk")).filter((w) => w === w.toUpperCase()))).toEqual(["HELD", "RELEASED"]);
    // phase F4 added two reasons (NO_BOOKING_LINK, REPLY_TURN_LIMIT) to the contract and a NEW migration widens this constraint (tests/security/sql-policies-cr018-f4.test.ts proves it): the F1 file keeps its eleven
    const F4_REASONS = ["NO_BOOKING_LINK", "REPLY_TURN_LIMIT"];
    expect(sorted(quoted(checkConstraint(decisions, "autopilot_decisions_reasons_chk")))).toEqual(sorted(AUTOPILOT_HOLD_REASONS.filter((r) => !F4_REASONS.includes(r))));
    expect(AUTOPILOT_HOLD_REASONS).toHaveLength(13);
    expect(quoted(checkConstraint(decisions, "autopilot_decisions_reasons_chk"))).toContain("RESEARCH_NEEDS_LOOK");
    expect(sorted(quoted(checkConstraint(decisions, "autopilot_decisions_kind_chk")).filter((w) => w === w.toUpperCase()))).toEqual(["FIRST", "FOLLOW_UP"]);
    expect(checkConstraint(decisions, "autopilot_decisions_pair_chk")).toContain("decision = 'RELEASED' and cardinality(reasons) = 0 and first_held_at is null");
    expect(checkConstraint(decisions, "autopilot_decisions_pair_chk")).toContain("decision = 'HELD' and cardinality(reasons) >= 1 and first_held_at is not null");
    // the columns: ids, fixed words, a band, a number and times. No subject, no body, no name, no link, no comment.
    const columns = [...decisions.matchAll(/^\s{2}([a-z_]+)\s+(?:uuid|text|integer|timestamptz)\b/gim)].map((m) => m[1]);
    expect(columns).toEqual(["draft_id", "org_id", "decision", "reasons", "band", "overall", "draft_kind", "decided_at", "first_held_at"]);
  });

  it("autopilot_counters: the key is (organization, day, metric) and the metrics of the tables file are the seven numbers of a day of phase F1 (phase F2 relaxes the constraint to the contract's thirteen: sql-policies-cr018-f2.test.ts)", () => {
    const counters = tableBody(beSql, "autopilot_counters");
    expect(squash(counters)).toContain("constraint autopilot_counters_pkey primary key (org_id, day, metric)");
    const f1Numbers = ["discovery_runs", "companies_started", "drafts_written", "released", "held", "queued", "follow_ups_requested"];
    expect(sorted(quoted(checkConstraint(counters, "autopilot_counters_metric_chk")).filter((w) => w === w.toLowerCase() && w !== "metric" && w !== "in"))).toEqual(sorted(f1Numbers));
    expect(f1Numbers.every((k) => k in AutopilotDayNumbers.shape)).toBe(true);
    expect(checkConstraint(counters, "autopilot_counters_count_chk")).toBe("constraint autopilot_counters_count_chk check (count >= 0)");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the drafts guard: the latest applied function plus ONE marked block", () => {
  it("both functions are SECURITY DEFINER with an empty search_path and no argument", () => {
    expect(oldFn).not.toBe("");
    expect(newFn).not.toBe("");
    for (const f of [oldFn, newFn]) expect(f).toMatch(/^create or replace function private\.m5_check_drafts\(\)\s+returns trigger\s+language plpgsql\s+security definer\s+set search_path = ''/i);
  });

  it("the latest applied definition before this phase is the CR-015 phase D file, and no file between it and this phase defines the function", () => {
    // phase F4 adds one more file that replaces the function again (20261217050100_sec_cr018_answers_draft_guard.sql, proved by sql-policies-cr018-f4.test.ts): this test is about the files up to this phase
    const definers = migrations.filter((m) => m.name <= SEC_FILE && definition(stripSqlComments(m.sql), "private", FN) !== "").map((m) => m.name);
    expect(definers).toEqual([M5_GUARD_FILE, PREVIOUS_GUARD_FILE, SEC_FILE]);
  });

  it("with the marked block cut out, the new function is the applied CR-015 function word for word (comments aside): every rule a person's approval meets is unchanged", () => {
    expect(block).not.toBe("");
    expect(squash(stripSqlComments(withoutBlock))).toBe(squash(oldFn));
  });

  it("the person's approval rules are in the new function exactly as in the old one: the approver and the time, the reviewer or admin membership, the consent record for Germany", () => {
    const person = [
      "if v_new_state in ('APPROVED', 'EXPORTED') and (v_row ->> 'approved_by' is null or v_row ->> 'approved_at' is null) then raise exception 'an approved draft records who approved it and when' using errcode = '23514'; end if;",
      "if not exists ( select 1 from public.memberships m where m.org_id::text = v_row ->> 'org_id' and m.user_id::text = v_row ->> 'approved_by' and m.status = 'active' and m.roles && array['reviewer', 'admin'] ) then raise exception 'only an active reviewer or admin of the organization can approve a draft' using errcode = '23514'; end if;",
      "if exists ( select 1 from public.companies c where c.id::text = v_row ->> 'company_id' and upper(btrim(c.country::text)) = 'DE' ) and (v_row ->> 'consent_confirmed_by' is null or v_row ->> 'consent_confirmed_at' is null) then raise exception 'a draft for a company in Germany needs the recorded consent confirmation before it is approved' using errcode = '23514'; end if;",
    ];
    for (const rule of person) {
      expect(squash(oldFn)).toContain(rule);
      expect(squash(newFn)).toContain(rule);
    }
  });

  it("the block is exactly one block, in the function body, after the 'invalid draft' and 'rejection' checks and before the person's approval record rules", () => {
    expect((newRaw.match(/>>> CR-018/g) ?? []).length).toBe(1);
    expect((newRaw.match(/<<< CR-018/g) ?? []).length).toBe(1);
    expect(newRaw.indexOf(">>> CR-018")).toBeLessThan(newRaw.indexOf("<<< CR-018"));
    expect(newRaw.indexOf("a rejection needs a reason")).toBeLessThan(newRaw.indexOf(">>> CR-018"));
    expect(newRaw.indexOf("<<< CR-018")).toBeLessThan(newRaw.indexOf("-- the approval record (FR-LOG-3)"));
    expect(rules).toMatch(/^declare v_via text := v_row ->> 'approved_via'; v_old_via text := case when tg_op = 'UPDATE' then v_old ->> 'approved_via' else null end; begin /);
    expect(rules).toMatch(/ end;$/);
  });

  it("the kind of approval is 'person' or 'autopilot' (the contract's two), it is refused on a new draft, and it changes only with the move into APPROVED or when a revoked draft goes back to the queue", () => {
    expect(rules).toContain("if v_via is not null and v_via not in ('person', 'autopilot') then raise exception 'a draft is approved by a person or by the autopilot' using errcode = '23514'; end if;");
    expect([...APPROVED_VIA]).toEqual(["person", "autopilot"]);
    expect(rules).toContain("if tg_op = 'INSERT' then if v_via is not null then raise exception 'a new draft has no approval' using errcode = '23514'; end if;");
    expect(rules).toContain("elsif v_via is distinct from v_old_via then");
    expect(rules).toContain("(v_old_via is null and v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED') or (v_via is null and v_old_state = 'REVOKED' and v_new_state = 'DRAFT_READY')");
    expect(rules).toContain("raise exception 'draft field approved_via cannot be changed except with the approval and the revoke' using errcode = '23514';");
    // both moves exist in the transition table (the block does not invent an edge)
    expect(DRAFT_TRANSITIONS.DRAFT_READY).toContain("APPROVED");
    expect(DRAFT_TRANSITIONS.REVOKED).toContain("DRAFT_READY");
    expect(rules).toContain("if v_via is not null and v_new_state not in ('APPROVED', 'EXPORTED', 'REVOKED', 'VOIDED') then raise exception 'only an approved draft records how it was approved' using errcode = '23514'; end if;");
  });

  it("an approval by the autopilot has NO approver, a time and no consent confirmation, so 'autopilot' never stands in for a reviewer; the approver never changes afterwards", () => {
    expect(rules).toContain("if v_via = 'autopilot' then");
    expect(rules).toContain("if v_row ->> 'approved_by' is not null or v_row ->> 'approved_at' is null or v_row ->> 'consent_confirmed_by' is not null or v_row ->> 'consent_confirmed_at' is not null then raise exception 'an approval by the autopilot has a time, no approver and no consent confirmation' using errcode = '23514'; end if;");
    expect(rules).toContain("if tg_op = 'UPDATE' and v_row ->> 'approved_by' is distinct from v_old ->> 'approved_by' then raise exception 'draft field approved_by cannot be changed on an approval by the autopilot' using errcode = '23514'; end if;");
    // the table says the same in a constraint
    expect(secSql).toMatch(/add constraint drafts_approved_via_no_approver_chk check \(approved_via is distinct from 'autopilot' or approved_by is null\)/i);
    expect(secSql).toMatch(/add constraint drafts_approved_via_chk check \(approved_via is null or approved_via in \('person', 'autopilot'\)\)/i);
  });

  it("when a draft ENTERS the approved state the autopilot's approval needs a passed check, a switched-on and unpaused organization, a company that is not in Germany and not on hold or blocked", () => {
    const entering = /if v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED' then (.*?) end if; -- /.exec(rules)?.[1] ?? /if v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED' then (.*) return new; end if; end;$/.exec(rules)?.[1] ?? "";
    expect(entering).not.toBe("");
    expect(entering).toContain("if v_row -> 'validator_result' -> 'passed' is distinct from 'true'::jsonb then raise exception 'the autopilot approves only a draft whose validator result says passed' using errcode = '23514'; end if;");
    expect(entering).toContain("select 1 from public.autopilot_settings s where s.org_id::text = v_row ->> 'org_id' and s.enabled and not s.paused ) then raise exception 'the autopilot is not switched on for this organization, or it is paused' using errcode = '23514';");
    // the system releases only what the system wrote: a draft a person requested or edited (requested_by set) is refused, on entering APPROVED only
    expect(entering).toContain("if v_row ->> 'requested_by' is not null then raise exception 'the autopilot approves only a draft that no person asked for or edited' using errcode = '23514'; end if;");
    // Germany is refused outright: the consent rule is not exempted, the autopilot does not approve for DE at all
    expect(entering).toContain("select 1 from public.companies c where c.id::text = v_row ->> 'company_id' and upper(btrim(c.country::text)) = 'DE' ) then raise exception 'the autopilot does not approve a draft for a company in Germany' using errcode = '23514';");
    expect(entering).toContain("c.status in ('SUPPRESSED', 'BLOCKED_EXISTING_CLIENT', 'DUPLICATE', 'ON_HOLD') ) then raise exception 'the autopilot does not approve a draft for a company that is on hold or blocked' using errcode = '23514';");
  });

  it("the switch, the pause, Germany and the company status are checked ONLY on entering APPROVED: a pause or a switch-off between approval and delivery never blocks the delivery (APPROVED to EXPORTED), a revoke or a void", () => {
    const at = rules.indexOf("if v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED' then");
    expect(at).toBeGreaterThan(rules.indexOf("if v_via = 'autopilot' then"));
    // everything about the switch and the company sits after that condition, nothing before it
    const before = rules.slice(0, at);
    for (const word of ["autopilot_settings", "upper(btrim(c.country::text))", "'SUPPRESSED'", "validator_result"]) expect(before, word).not.toContain(word);
    for (const word of ["autopilot_settings", "upper(btrim(c.country::text))", "'SUPPRESSED'", "validator_result", "a draft that no person asked for or edited"]) expect(rules.slice(at), word).toContain(word);
  });

  it("the block ends the function for an approval by the autopilot (return new), so the person's rules below never apply to it and always apply to everything else", () => {
    expect(rules).toMatch(/return new; end if; end;$/);
    // the block's only `return new` is the one at its end; the function's own `return new` stays last
    expect((rules.match(/return new;/g) ?? []).length).toBe(1);
    expect(newFn.trim().endsWith("$$;")).toBe(true);
    expect(squash(newFn)).toMatch(/return new; end; \$\$;$/);
  });

  it("every refusal has the error code 23514 and names no row value", () => {
    const raises = [...block.matchAll(/raise exception ([^;]*);/g)].map((m) => m[1]);
    expect(raises.length).toBeGreaterThanOrEqual(10);
    for (const r of raises) {
      expect(r, r).toMatch(/using errcode = '23514'$/);
      expect(r, r).not.toMatch(/v_row ->>|v_old ->>|\bnew\.|\bold\./); // a message may hold a state or a field NAME, never a row value
    }
  });

  it("the state table, the start states and the frozen lists did not change (the contract and the guard agree as before)", () => {
    const now = parseDraftGuardSpec(sec);
    const before = parseDraftGuardSpec(previous);
    expect(now).toEqual(before);
    expect(guardFunctionSql(sec)).not.toBe("");
  });

  it("dollar quotes, if/end if, foreach/end loop and begin/end are balanced in the new function (a cheap syntax sanity check; the SQL is not executed here)", () => {
    const fn = newFn;
    expect((fn.match(/\$\$/g) ?? []).length).toBe(2);
    expect((fn.match(/\bforeach\b/gi) ?? []).length).toBe((fn.match(/\bend loop\b/gi) ?? []).length);
    expect((fn.match(/(?<!end\s)\bif\b/gi) ?? []).length).toBe((fn.match(/\bend if\b/gi) ?? []).length);
    // a nested block per marked block: the function's own begin, the CR-015 block's begin and this block's begin, each closed by an `end;` on its own line
    expect((fn.match(/\bbegin\b/gi) ?? []).length).toBe(3);
    expect((fn.match(/^\s*end;/gim) ?? []).length).toBe(3);
    expect(fn.match(/\bdeclare\b/gi)?.length).toBe(3);
  });

  it("the grants and the trigger: revoke from public, anon and authenticated; the trigger is dropped and created again on drafts, before insert or update, one row at a time; no grant, no policy", () => {
    expect(secSql).toMatch(/revoke all on function private\.m5_check_drafts\(\) from public, anon, authenticated;/i);
    expect(secSql).toMatch(/drop trigger if exists drafts_m5_guard on public\.drafts;\s+create trigger drafts_m5_guard\s+before insert or update on public\.drafts\s+for each row execute function private\.m5_check_drafts\(\);/i);
    expect(secSql).not.toMatch(/\bgrant\b/i);
    expect(secSql).not.toMatch(/create policy|enable row level security|disable row level security/i);
  });

  it("the new column is added behind to_regclass, so the file also runs when the table is not there yet; it is nullable and has no default (a draft that was never approved has none)", () => {
    expect(secSql).toMatch(/if to_regclass\('public\.drafts'\) is not null then\s+alter table public\.drafts add column if not exists approved_via text null;/i);
    expect(secSql).not.toMatch(/approved_via text[^;]*default/i);
  });
});
