/**
 * Offline SQL review tests (CR-018 phase F3, reading and classifying replies): the four migrations of WS-BE-2, all of them NOT APPLIED:
 *   20261217030000_be_cr018_replies.sql                      the `replies` table (RLS on, no policy, service role only)
 *   20261217030100_be_cr018_replies_guard.sql                the guard trigger of that table (every server-enforced rule has a database refusal behind it)
 *   20261217030200_be_cr018_outreach_system_outcome.sql      `outcome_source` on outreach_messages and a NEW version of the outreach guard (the system may record REPLIED or MEETING)
 *   20261217030300_be_cr018_bell_reply_kinds_guard.sql       the bell's read-mark guard learns `reply_needs_you` and `meeting_booked` (fourteen kinds)
 * Source of truth: lib/contracts/replies.ts (REPLY_STATES, REPLY_TRANSITIONS, REPLY_CLASSES, HAND_OVER_REASONS), lib/contracts/outreach.ts, lib/contracts/notifications.ts (NOTIFICATION_KINDS, NotificationKey).
 *
 * HONEST SCOPE: nothing here runs the SQL and nothing parses it (there is no SQL parser in this repository). The tests read the migration text, compare its constants with the contract in both directions
 * (a reason, a state or a kind added to the contract without a migration fails here), prove the security properties the text can show (no policy, no grant to a signed-in user, a fixed empty search_path,
 * a check violation for every refusal, no row value in a message) and prove "the same function plus marked blocks" by cutting the blocks out and comparing the rest with the earlier function word for word.
 * The live proof (the refusals with the service role, the unique index, the foreign keys, the trigger behaviour) needs the migrations applied, which needs the owner's separate yes.
 */
import { describe, expect, it } from "vitest";
import { HAND_OVER_REASONS, LINKEDIN_REPLY_TEXT_MAX_CHARS, NOTIFICATION_KINDS, NotificationKey, OUTREACH_OUTCOMES, REPLY_CLASSES, REPLY_STATES, REPLY_TRANSITIONS } from "@/lib/contracts";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const TABLE_FILE = "20261217030000_be_cr018_replies.sql";
const GUARD_FILE = "20261217030100_be_cr018_replies_guard.sql";
const OUTREACH_FILE = "20261217030200_be_cr018_outreach_system_outcome.sql";
const BELL_FILE = "20261217030300_be_cr018_bell_reply_kinds_guard.sql";
const MINE = [TABLE_FILE, GUARD_FILE, OUTREACH_FILE, BELL_FILE];
const CR016_OUTREACH_FILE = "20261215170000_sec_cr016_linkedin_guard.sql";
const CR016_BELL_FILE = "20261216010000_sec_cr016_bell_guard.sql";
const CR012_BELL_FILE = "20261208030100_sec_cr012_notifications_guard.sql";
const OUTREACH_FN = "cr015_check_outreach_messages";
const BELL_FN = "cr012_check_notification_owner";
const REPLY_FN = "cr018_check_replies";
/** One `raise exception '<sentence>' [, args] using errcode = ...;` (a sentence may hold a semicolon). */
const RAISE = /raise exception\s+'(?:[^']|'')*'[^;]*;/gi;

const migrations = readMigrations();
const raw = (name: string): string => migrations.find((m) => m.name === name)?.sql ?? "";
const sql = (name: string): string => stripSqlComments(raw(name));
const squash = (s: string): string => s.replace(/\s+/g, " ").trim();
const sorted = (xs: readonly string[]): string[] => [...xs].sort();
const quoted = (s: string): string[] => [...s.matchAll(/'([A-Za-z_]+)'/g)].map((m) => m[1]!);
/** The text of `create or replace function private.<name>() ... $$;` in `text`, or "". */
const fnOf = (text: string, name: string): string => new RegExp(`create or replace function private\\.${name}\\(\\)[\\s\\S]*?\\n\\$\\$;`, "i").exec(text)?.[0] ?? "";
/** The text inside `constraint <name> check ( ... )` (balanced), squashed, or "". */
function constraint(text: string, name: string): string {
  const start = text.search(new RegExp(`constraint ${name} check \\(`, "i"));
  if (start < 0) return "";
  const rest = text.slice(start);
  let depth = 0;
  for (let i = rest.indexOf("("); i < rest.length; i += 1) {
    if (rest[i] === "(") depth += 1;
    else if (rest[i] === ")") {
      depth -= 1;
      if (depth === 0) return squash(rest.slice(0, i + 1));
    }
  }
  return "";
}

// =====================================================================================================================
describe("the files: new, in WS-BE-2's range, never applied, never an edit of an older file", () => {
  it("all four exist, sort in this order after every earlier file of the phase, and are named _be_cr018_ inside the range 20261217030000 to 20261217049999", () => {
    for (const name of MINE) {
      expect(raw(name), name).not.toBe("");
      expect(name, name).toMatch(/^202612170[34][0-9]{4}_be_cr018_[a-z_]+\.sql$/);
      expect(name >= "20261217030000" && name < "20261217050000", name).toBe(true);
    }
    expect([...MINE].sort()).toEqual(MINE);
    const all = migrations.map((m) => m.name);
    expect(all.filter((n) => MINE.includes(n))).toEqual(MINE);
    for (const earlier of [CR016_OUTREACH_FILE, CR016_BELL_FILE, CR012_BELL_FILE]) expect(earlier < TABLE_FILE, earlier).toBe(true);
  });

  it("each says in its header that it is NOT APPLIED, and every one is idempotent (create if not exists, create or replace, drop trigger if exists, add column if not exists)", () => {
    for (const name of MINE) {
      expect(raw(name), name).toMatch(/NOT APPLIED/);
      expect(raw(name).split("\n")[0], name).toMatch(/^-- CR-018 phase F3 \(WS-BE-2\)/);
    }
    expect(sql(TABLE_FILE)).toMatch(/create table if not exists public\.replies/i);
    expect(sql(TABLE_FILE)).not.toMatch(/create index (?!if not exists)/i);
    expect(sql(GUARD_FILE)).toMatch(/drop trigger if exists replies_cr018_guard/i);
    expect(sql(OUTREACH_FILE)).toMatch(/add column if not exists outcome_source/i);
    expect(sql(OUTREACH_FILE)).toMatch(/drop constraint if exists outreach_messages_outcome_source_chk/i);
    expect(sql(OUTREACH_FILE)).toMatch(/drop trigger if exists outreach_messages_guard/i);
    expect(sql(BELL_FILE)).toMatch(/drop trigger if exists notification_reads_cr012_guard/i);
  });

  it("no older migration creates, alters or mentions the replies table or the outcome_source column: nothing existing was edited to make room", () => {
    for (const m of migrations.filter((x) => !MINE.includes(x.name) && x.name < TABLE_FILE)) {
      expect(stripSqlComments(m.sql), m.name).not.toMatch(/public\.replies\b|outcome_source/i);
    }
  });

  it("none of the four drops a table, truncates, deletes rows, switches row level security off or grants anything to a signed-in user", () => {
    for (const name of MINE) {
      const s = sql(name);
      expect(s, name).not.toMatch(/\b(drop\s+table|truncate|delete\s+from)\b/i);
      expect(s, name).not.toMatch(/disable\s+row\s+level\s+security/i);
      expect(s, name).not.toMatch(/\bgrant\b[^;]*\bto\b[^;]*\b(anon|authenticated|public)\b/i);
    }
  });
});

// =====================================================================================================================
describe("the replies table", () => {
  const s = sql(TABLE_FILE);

  it("creates exactly one table, replies, with row level security on and NO policy; the only grant is select, insert and update to the service role (no delete), after everything else is revoked", () => {
    expect(createdTables(raw(TABLE_FILE))).toEqual(["replies"]);
    expect(parsePolicies(raw(TABLE_FILE))).toEqual([]);
    expect(s).not.toMatch(/\bcreate\s+policy\b/i);
    expect(s).toMatch(/alter table public\.replies enable row level security;/i);
    expect(s).toMatch(/revoke all on public\.replies from public, anon, authenticated, service_role;/i);
    const grants = [...s.matchAll(/\bgrant\b[^;]*;/gi)].map((m) => squash(m[0]));
    expect(grants).toEqual(["grant select, insert, update on public.replies to service_role;"]);
    expect(s.indexOf("revoke all on public.replies")).toBeLessThan(s.indexOf("grant select, insert, update on public.replies"));
  });

  it("states, classes and hand-over reasons are the contract's lists, in both directions (a reason added to the contract without a migration fails here)", () => {
    expect(sorted(quoted(constraint(s, "replies_state_chk")))).toEqual(sorted(REPLY_STATES));
    expect(sorted(quoted(constraint(s, "replies_class_chk")))).toEqual(sorted(REPLY_CLASSES));
    const reasons = constraint(s, "replies_hand_over_chk");
    expect(sorted(quoted(reasons))).toEqual(sorted(HAND_OVER_REASONS));
    expect(reasons).toMatch(/hand_over <@ array\[/);
    expect(reasons).toContain(`cardinality(hand_over) <= ${HAND_OVER_REASONS.length}`);
    for (const reason of ["NOT_ALLOWED", "CANNOT_RECORD", "ANSWERING_OFF"]) expect(reasons, reason).toContain(`'${reason}'`);
    expect(constraint(s, "replies_class_source_chk")).toMatch(/'rule'.*'ai'/);
    expect(HAND_OVER_REASONS).toHaveLength(12);
  });

  it("a class is set exactly when the reply has left NEW, and a class always has a source; the text is 1 to the contract's longest reply or null; the hash is 64 lower-case hex characters; the retention time is not before the receiving time", () => {
    expect(constraint(s, "replies_class_pair_chk")).toBe("constraint replies_class_pair_chk check ((class is null) = (class_source is null) and (state = 'NEW') = (class is null))");
    expect(constraint(s, "replies_text_chk")).toContain(`char_length(text) between 1 and ${LINKEDIN_REPLY_TEXT_MAX_CHARS}`);
    expect(constraint(s, "replies_text_chk")).toMatch(/^constraint replies_text_chk check \(text is null or /);
    expect(constraint(s, "replies_text_hash_chk")).toContain("'^[0-9a-f]{64}$'");
    expect(constraint(s, "replies_expires_chk")).toContain("expires_at >= received_at");
    expect(constraint(s, "replies_attempts_chk")).toMatch(/classify_attempts between 0 and 10/);
    expect(constraint(s, "replies_answer_state_chk")).toMatch(/answer_draft_id is null or state in \('ANSWERED', 'HANDED_OVER', 'CLOSED'\)/);
  });

  it("the same text of the same contact is stored once (a unique key, the real guard behind the code's check), and every foreign key says what happens when the other row goes", () => {
    expect(s).toMatch(/constraint replies_contact_text_key unique \(org_id, contact_id, text_hash\)/);
    expect(s).toMatch(/org_id uuid not null references public\.organizations \(id\) on delete cascade/);
    expect(s).toMatch(/company_id uuid not null references public\.companies \(id\) on delete cascade/);
    expect(s).toMatch(/contact_id uuid not null references public\.outreach_contacts \(id\) on delete cascade/);
    expect(s).toMatch(/outreach_id uuid null references public\.outreach_messages \(id\) on delete set null/);
    expect(s).toMatch(/answer_draft_id uuid null references public\.drafts \(id\) on delete set null/);
    expect(s).toMatch(/state text not null default 'NEW'/);
    expect(s).toMatch(/hand_over text\[\] not null default '\{\}'/);
  });

  it("has the indexes the code reads through: the screen's order, the state reads, the retention job, and one for each foreign key", () => {
    for (const index of [
      /replies_org_received_idx on public\.replies \(org_id, received_at desc, id desc\)/,
      /replies_org_state_idx on public\.replies \(org_id, state, received_at, id\)/,
      /replies_expires_idx on public\.replies \(expires_at, id\) where text is not null/,
      /replies_company_idx on public\.replies \(company_id\)/,
      /replies_contact_idx on public\.replies \(contact_id\)/,
      /replies_outreach_idx on public\.replies \(outreach_id\)/,
      /replies_answer_draft_idx on public\.replies \(answer_draft_id\)/,
    ]) {
      expect(s).toMatch(index);
    }
  });

  it("says in its comments that the text is personal data, kept 30 days after the thread was last active, and never in an audit row, a log line or an error", () => {
    expect(raw(TABLE_FILE)).toMatch(/PERSONAL DATA/);
    expect(raw(TABLE_FILE)).toMatch(/never in an audit/);
    expect(raw(TABLE_FILE)).toMatch(/REPLY_RETENTION_DAYS \(30\)/);
  });
});

// =====================================================================================================================
describe("the replies guard", () => {
  const fn = fnOf(sql(GUARD_FILE), REPLY_FN);

  it("is SECURITY DEFINER with an empty search_path, revoked from the API roles, never granted, and attached as a before insert or update row trigger behind to_regclass (safe when the table is missing)", () => {
    expect(fn).not.toBe("");
    expect(fn).toMatch(/returns trigger/i);
    expect(fn).toMatch(/\bsecurity\s+definer\b/i);
    expect(fn).toMatch(/\bset\s+search_path\s*=\s*''/i);
    const s = sql(GUARD_FILE);
    expect(s).toMatch(new RegExp(`revoke all on function private\\.${REPLY_FN}\\(\\) from public, anon, authenticated;`, "i"));
    expect(s).not.toMatch(/\bgrant\b/i);
    expect(s).toMatch(/to_regclass\('public\.replies'\) is not null/);
    expect(s).toMatch(/create trigger replies_cr018_guard\s+before insert or update on public\.replies\s+for each row execute function private\.cr018_check_replies\(\);/i);
    expect(s.replace(fn, "").replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "")).not.toMatch(/create\s+trigger/i);
  });

  it("v_moves is REPLY_TRANSITIONS: every edge of the contract is in the guard and every edge of the guard is in the contract", () => {
    const moves = /v_moves constant text\[\] := array\[([^\]]*)\]/.exec(fn)?.[1] ?? "";
    const inGuard = [...moves.matchAll(/'([A-Z_]+>[A-Z_]+)'/g)].map((m) => m[1]!);
    const inContract = REPLY_STATES.flatMap((from) => REPLY_TRANSITIONS[from].map((to) => `${from}>${to}`));
    expect(inGuard.length).toBeGreaterThan(0);
    expect(sorted(inGuard)).toEqual(sorted(inContract));
    expect(new Set(inGuard).size).toBe(inGuard.length); // none twice
    expect(inGuard.some((m) => m.startsWith("CLOSED>"))).toBe(false); // a closed reply never moves
    expect(fn).toMatch(/not \(\(v_from \|\| '>' \|\| v_to\) = any \(v_moves\)\)/);
  });

  it("refuses what must never be stored: another organization's company, contact or message; a row that does not start as NEW; a change of identity, text, retention or counters; a class that changes; reasons or an answer draft that change where they must not", () => {
    expect(fn).toMatch(/c\.id::text = v_row ->> 'company_id' and c\.org_id::text = v_row ->> 'org_id'/);
    expect(fn).toMatch(/k\.id::text = v_row ->> 'contact_id' and k\.org_id::text = v_row ->> 'org_id' and k\.company_id::text = v_row ->> 'company_id'/);
    expect(fn).toMatch(/m\.id::text = v_row ->> 'outreach_id' and m\.org_id::text = v_row ->> 'org_id' and m\.company_id::text = v_row ->> 'company_id'/);
    expect(fn).toMatch(/v_row ->> 'state' is distinct from 'NEW'/);
    expect(fn).toMatch(/v_identity constant text\[\] := array\['id', 'org_id', 'company_id', 'contact_id', 'text_hash', 'received_at', 'created_at'\]/);
    expect(fn).toMatch(/\(v_row ->> 'expires_at'\)::timestamptz < \(v_old ->> 'expires_at'\)::timestamptz/);
    expect(fn).toMatch(/v_row -> 'text' is distinct from v_old -> 'text' and v_row ->> 'text' is not null/);
    expect(fn).toMatch(/v_old ->> 'class' is not null\s+and \(v_row ->> 'class' is distinct from v_old ->> 'class' or v_row ->> 'class_source' is distinct from v_old ->> 'class_source'\)/);
    expect(fn).toMatch(/v_row -> 'hand_over' is distinct from v_old -> 'hand_over' and v_from not in \('NEW', 'CLASSIFIED'\)/);
    expect(fn).toMatch(/v_to is distinct from 'ANSWERED' or v_from is distinct from 'CLASSIFIED'/);
    expect(fn).toMatch(/d\.id::text = v_row ->> 'answer_draft_id' and d\.org_id::text = v_row ->> 'org_id' and d\.company_id::text = v_row ->> 'company_id'/);
  });

  it("every refusal is a check violation (23514) with a fixed sentence: no row value in a message (the only placeholder is a column NAME), every table is written with its schema, and nothing is raised below an exception", () => {
    const raises = fn.match(RAISE) ?? [];
    expect(raises.length).toBeGreaterThan(10);
    for (const r of raises) {
      expect(r, r).toMatch(/using errcode = '23514';$/);
      const args = /raise exception\s+'(?:[^']|'')*'(.*?) using errcode/i.exec(r)?.[1] ?? "";
      expect(args.trim() === "" || args.trim() === ", v_field", r).toBe(true); // v_field is the name of a column, never a value
    }
    expect(fn).not.toMatch(/\braise\s+(?:notice|warning|info|log|debug)\b/i);
    for (const m of fn.matchAll(/\b(?:from|join|update)\s+([a-z_][a-z0-9_]*)(?=[\s(;])/gi)) {
      if (/^v_/i.test(m[1]!)) continue;
      expect(["public", "pg_catalog", "private"], `unqualified table ${m[1]}`).toContain(m[1]!.toLowerCase());
    }
  });

  it("dollar quotes and begin/end are balanced (a cheap syntax sanity check; the SQL is not executed here)", () => {
    const s = sql(GUARD_FILE);
    expect((s.match(/\$\$/g) ?? []).length % 2).toBe(0);
    expect((fn.match(/\bbegin\b/gi) ?? []).length).toBe(1);
    expect((fn.match(/^end;/gim) ?? []).length).toBe(1);
    expect((fn.match(/(?<!end\s)\bif\b/gi) ?? []).length).toBe((fn.match(/\bend if\b/gi) ?? []).length);
  });
});

// =====================================================================================================================
describe("the outreach guard replaced: the CR-016 function with the outcome block exchanged, and nothing else", () => {
  const fn = fnOf(raw(OUTREACH_FILE), OUTREACH_FN);
  const old = fnOf(raw(CR016_OUTREACH_FILE), OUTREACH_FN);
  const MARKED = /[ \t]*--[ \t]*>>> CR-018 phase F3[^\n]*\r?\n[\s\S]*?[ \t]*--[ \t]*<<< CR-018 phase F3[^\n]*\r?\n/g;
  const blocks = fn.match(MARKED) ?? [];
  const without = fn.replace(MARKED, "");
  /** The CR-016 function's outcome rule: from its comment to the reminder rule that follows it. */
  const OLD_OUTCOME = /[ \t]*-- the outcome: one of the four, or none; its time and its person[\s\S]*?(?=[ \t]*-- a reply, a meeting or a bounce ends the reminders)/;

  it("is defined in the CR-016 file and, replaced once more, in this file; the CR-012-to-CR-016 history is untouched", () => {
    expect(old).not.toBe("");
    expect(fn).not.toBe("");
    const definers = migrations.filter((m) => fnOf(stripSqlComments(m.sql), OUTREACH_FN) !== "").map((m) => m.name);
    expect(definers).toContain(CR016_OUTREACH_FILE);
    expect(definers).toContain(OUTREACH_FILE);
    expect(definers.filter((n) => n < OUTREACH_FILE).at(-1)).toBe(CR016_OUTREACH_FILE);
    expect(OUTREACH_FILE > CR016_OUTREACH_FILE).toBe(true);
  });

  it("outside its two marked blocks it is the CR-016 function word for word, comments included, once the CR-015 outcome rule is cut out of the old text", () => {
    expect(blocks).toHaveLength(2); // the declarations and the outcome rule
    expect(fn.match(/>>> CR-018 phase F3/g)).toHaveLength(2);
    expect(fn.match(/<<< CR-018 phase F3/g)).toHaveLength(2);
    expect(OLD_OUTCOME.test(old)).toBe(true);
    expect(squash(without)).toBe(squash(old.replace(OLD_OUTCOME, "")));
    // the CR-015 and CR-016 blocks that were there before are all still there
    for (const marker of ["CR-015 phase C: the campaign rule", "CR-016 phase E1: the source rule"]) expect(without).toContain(marker);
  });

  it("the first block only declares who set an outcome and what the system may set; the second block holds the whole outcome rule", () => {
    const [declarations, rule] = blocks;
    expect(squash(declarations!.replace(/--[^\n]*/g, ""))).toBe("v_source text := v_row ->> 'outcome_source'; v_sources constant text[] := array['person', 'autopilot']; v_system_outcomes constant text[] := array['REPLIED', 'MEETING'];");
    const body = squash(stripSqlComments(rule!));
    expect(body).toContain("if v_outcome is not null and not (v_outcome = any (v_outcomes)) then raise exception 'an outreach outcome is REPLIED, MEETING, NO_REPLY, BOUNCED or none' using errcode = '23514'; end if;");
    expect(body).toContain("if v_source is not null and not (v_source = any (v_sources)) then raise exception 'an outcome source is person or autopilot' using errcode = '23514'; end if;");
    // no outcome: its time, its person and its source are all cleared
    expect(body).toContain("if v_outcome is null then if v_row ->> 'outcome_at' is not null or v_row ->> 'outcome_by' is not null or v_source is not null then raise exception");
    // a set or changed outcome (a new outcome, or a new source) needs its time; the system's has no person, is REPLIED or MEETING and never lowers a meeting; a person's has their id
    expect(body).toContain("elsif tg_op = 'INSERT' or v_old ->> 'outcome' is distinct from v_outcome or v_old ->> 'outcome_source' is distinct from v_source then");
    expect(body).toContain("if v_row ->> 'outcome_at' is null then raise exception 'an outcome is set together with outcome_at'");
    expect(body).toContain("if v_source = 'autopilot' then if v_row ->> 'outcome_by' is not null then raise exception 'an outcome set by the system has no person'");
    expect(body).toContain("if not (v_outcome = any (v_system_outcomes)) then raise exception 'the system sets only REPLIED or MEETING'");
    expect(body).toContain("if tg_op = 'UPDATE' and v_old ->> 'outcome' = 'MEETING' and v_outcome is distinct from 'MEETING' then raise exception 'the system never lowers a meeting'");
    expect(body).toContain("else if v_row ->> 'outcome_by' is null then raise exception 'an outcome set by a person needs outcome_by'");
    // every refusal is a check violation
    const raises = body.match(RAISE) ?? [];
    expect(raises).toHaveLength(8);
    for (const r of raises) expect(r).toMatch(/using errcode = '23514';$/);
  });

  it("the outcomes and sources it names are the contract's: its four outcomes are OUTREACH_OUTCOMES, the system's two are among them, and the follow-up clearing still holds", () => {
    const outcomes = /v_outcomes constant text\[\] := array\[([^\]]*)\]/.exec(fn)?.[1] ?? "";
    expect(sorted(quoted(outcomes))).toEqual(sorted(OUTREACH_OUTCOMES));
    for (const o of ["REPLIED", "MEETING"]) expect(OUTREACH_OUTCOMES as readonly string[]).toContain(o);
    expect(fn).toMatch(/v_clearing constant text\[\] := array\['REPLIED', 'MEETING', 'BOUNCED'\]/);
    expect(fn).toMatch(/raise exception 'a reply, a meeting or a bounce clears the follow-up date'/);
  });

  it("keeps the security properties: SECURITY DEFINER, empty search_path, revoked from the API roles, the trigger re-created on the same function, behind to_regclass", () => {
    expect(fn).toMatch(/\bsecurity\s+definer\b/i);
    expect(fn).toMatch(/\bset\s+search_path\s*=\s*''/i);
    const s = sql(OUTREACH_FILE);
    expect(s).toMatch(new RegExp(`revoke all on function private\\.${OUTREACH_FN}\\(\\) from public, anon, authenticated;`, "i"));
    expect(s).toMatch(/to_regclass\('public\.outreach_messages'\) is not null/);
    expect(s).toMatch(/create trigger outreach_messages_guard\s+before insert or update on public\.outreach_messages\s+for each row execute function private\.cr015_check_outreach_messages\(\);/i);
    for (const m of fn.matchAll(/\b(?:from|join|update)\s+([a-z_][a-z0-9_]*)(?=[\s(;])/gi)) {
      if (/^v_/i.test(m[1]!)) continue;
      expect(["public", "pg_catalog", "private"], `unqualified table ${m[1]}`).toContain(m[1]!.toLowerCase());
    }
  });

  it("the column: nullable, backfilled as 'person' BEFORE the function is replaced (so the new rules never see an old outcome without a source), two table checks, and the bell's meeting index", () => {
    const s = sql(OUTREACH_FILE);
    expect(s).toMatch(/alter table public\.outreach_messages add column if not exists outcome_source text null;/i);
    const backfill = s.search(/update public\.outreach_messages set outcome_source = 'person' where outcome is not null and outcome_source is null;/i);
    expect(backfill).toBeGreaterThan(-1);
    expect(backfill).toBeLessThan(s.search(/create or replace function private\.cr015_check_outreach_messages/i));
    expect(backfill).toBeGreaterThan(s.search(/add column if not exists outcome_source/i));
    expect(constraint(s.replace(/alter table public\.outreach_messages add constraint (\w+) check/gi, "constraint $1 check"), "outreach_messages_outcome_source_chk")).toContain("(outcome is null and outcome_source is null) or (outcome is not null and (outcome_source is null or outcome_source in ('person', 'autopilot')))");
    expect(s).toMatch(/outcome_source is distinct from 'autopilot' or \(outcome_by is null and outcome in \('REPLIED', 'MEETING'\)\)/);
    expect(s).toMatch(/create index if not exists outreach_messages_org_meeting_idx on public\.outreach_messages \(org_id, outcome_at\) where outcome = 'MEETING';/);
  });

  it("changes no table of its own and creates no policy or grant (the table stays deny-by-default)", () => {
    expect(createdTables(raw(OUTREACH_FILE))).toEqual([]);
    expect(parsePolicies(raw(OUTREACH_FILE))).toEqual([]);
    expect(sql(OUTREACH_FILE)).not.toMatch(/\b(grant|create\s+policy|create\s+table)\b/i);
  });
});

// =====================================================================================================================
describe("the bell's read-mark guard: the CR-016 function with two more kinds", () => {
  const KEY_PATTERN = /!~ '(\^[^']+\$)'/;
  const kindsOf = (pattern: string) => /\^\(([^)]+)\)/.exec(pattern)?.[1]?.split("|") ?? [];
  const fn = fnOf(sql(BELL_FILE), BELL_FN);
  const previous = fnOf(sql(CR016_BELL_FILE), BELL_FN);
  const pattern = KEY_PATTERN.exec(fn)?.[1] ?? "";
  const previousPattern = KEY_PATTERN.exec(previous)?.[1] ?? "";
  const LATER = ["reply_needs_you", "meeting_booked"] as const;

  it("is the fourth definition of the function (CR-012, CR-015, CR-016, this file) and this file is the latest", () => {
    const definers = migrations.filter((m) => fnOf(stripSqlComments(m.sql), BELL_FN) !== "").map((m) => m.name);
    expect(definers.slice(0, 3)).toEqual([CR012_BELL_FILE, "20261215050000_sec_cr015_bell_follow_up_guard.sql", CR016_BELL_FILE]);
    expect(definers).toContain(BELL_FILE);
    expect(definers.filter((n) => n < BELL_FILE).at(-1)).toBe(CR016_BELL_FILE);
  });

  it("lists exactly the contract's fourteen kinds, in the contract's order (a kind added to NOTIFICATION_KINDS without a new guard file fails here)", () => {
    expect(NOTIFICATION_KINDS).toHaveLength(14);
    expect(kindsOf(pattern)).toEqual([...NOTIFICATION_KINDS]);
    for (const kind of LATER) expect(kindsOf(pattern)).toContain(kind);
    expect(fn).toMatch(/tg_table_name = 'notification_reads'/);
  });

  it("accepts and refuses exactly what the contract's NotificationKey does, and the CR-016 pattern refuses the two new kinds (that is why the function is replaced)", () => {
    expect(pattern).not.toBe("");
    const re = new RegExp(pattern);
    const ID = "0a0a0a0a-0000-4000-8000-000000000001";
    const samples = [
      ...NOTIFICATION_KINDS.map((k) => `${k}:${ID}`),
      ...LATER.flatMap((k) => [
        `${k}:${ID.toUpperCase()}`, `${k}:reply_1`, `${k}:${ID} `, ` ${k}:${ID}`, `${k}:${ID}\n`, `${k}:${ID}:x`, `${k}:${ID.slice(0, -1)}`, `${k}${ID}`, `${k.toUpperCase()}:${ID}`,
        `${k}_x:${ID}`, `${k}s:${ID}`, `x_${k}:${ID}`, `${k.replace(/_/g, "-")}:${ID}`, `${k.replace(/_/g, " ")}:${ID}`, `${k}:${ID.replace(/-/g, "")}`, `${k}:`, `${k}:${ID},${k}:${ID}`,
      ]),
      `reply:${ID}`, `meeting:${ID}`, `reply_needs:${ID}`, `meeting_booked_reply_needs_you:${ID}`, `unknown:${ID}`, "",
    ];
    for (const s of samples) expect(re.test(s), JSON.stringify(s)).toBe(NotificationKey.safeParse(s).success);
    for (const kind of LATER) {
      expect(re.test(`${kind}:${ID}`)).toBe(true);
      expect(new RegExp(previousPattern).test(`${kind}:${ID}`), `the CR-016 pattern refuses ${kind}`).toBe(false);
    }
  });

  it("keeps every kind the CR-016 pattern had, in the same order, and adds only the two new ones at the end", () => {
    expect(kindsOf(pattern)).toEqual([...kindsOf(previousPattern), ...LATER]);
    expect(pattern.replace(`|${LATER.join("|")}`, "")).toBe(previousPattern);
  });

  it("is word for word the CR-016 function apart from the key pattern, and keeps the security properties", () => {
    expect(squash(fn.replace(pattern, "PATTERN"))).toBe(squash(previous.replace(previousPattern, "PATTERN")));
    expect(fn).toMatch(/\bsecurity definer\b/i);
    expect(fn).toMatch(/set search_path = ''/i);
    expect(fn).toMatch(/v_row jsonb := to_jsonb\(new\)/);
    expect(sql(BELL_FILE)).toMatch(/revoke all on function private\.cr012_check_notification_owner\(\) from public, anon, authenticated/i);
    const raises = fn.match(/raise exception/gi) ?? [];
    expect(raises).toHaveLength(3);
    expect((fn.match(/using errcode = '23514'/g) ?? []).length).toBe(raises.length);
    expect(fn).toMatch(/m\.status = 'active'/);
  });

  it("re-creates the two triggers idempotently behind to_regclass, creates nothing else and grants nothing", () => {
    const s = sql(BELL_FILE);
    for (const t of ["notification_cursors", "notification_reads"]) {
      expect(s).toMatch(new RegExp(`to_regclass\\('public\\.${t}'\\) is not null`));
      expect(s).toMatch(new RegExp(`drop trigger if exists ${t}_cr012_guard on public\\.${t}`, "i"));
      expect(s).toMatch(new RegExp(`create trigger ${t}_cr012_guard\\s+before insert or update on public\\.${t}\\s+for each row execute function private\\.cr012_check_notification_owner\\(\\)`, "i"));
    }
    expect(createdTables(raw(BELL_FILE))).toEqual([]);
    expect(parsePolicies(raw(BELL_FILE))).toEqual([]);
    expect(s).not.toMatch(/\bcreate\s+(table|index|unique\s+index|policy|type)\b|\bgrant\b|alter\s+table|disable\s+row\s+level\s+security/i);
    expect(s.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "").replace(fn, "")).not.toMatch(/public\.notification_|create\s+trigger/i);
  });
});
