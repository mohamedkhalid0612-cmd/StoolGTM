/**
 * Offline SQL review tests (CR-018 phase F4, answers to replies): the column file (`20261217050000_be_cr018_answers_drafts.sql`) and the guard file (`20261217050100_sec_cr018_answers_draft_guard.sql`).
 * No database needed. Source of truth: lib/contracts/replies.ts, lib/contracts/autopilot.ts, lib/contracts/draft.ts.
 *
 * HONEST SCOPE: nothing here runs the SQL and nothing parses it (there is no SQL parser in this repository). The tests read the migration text, compare its constants with the contract in both directions,
 * prove the security properties the text can show (no grant, no policy, a fixed empty search_path, a check violation for every refusal, nothing granted to a signed-in user) and prove "the same function plus
 * ONE changed line and ONE marked block" by cutting the block out and comparing the rest with the earlier function (the Autopilot's approval guard) word for word. The live proof (the refusals with the
 * service role, the unique index, the foreign key's set-null on a deleted reply) needs the migrations applied, which needs the owner's separate yes.
 */
import { describe, expect, it } from "vitest";
import { AUTOPILOT_HOLD_REASONS, AUTOPILOT_REPLY_TURN_LIMIT, AutopilotDraftKind, DraftSequence } from "@/lib/contracts";
import { guardFunctionSql, parseDraftGuardSpec } from "@/lib/security/draft-guard";
import { readMigrations, stripSqlComments } from "@/lib/security/sql";

const COLUMN_FILE = "20261217050000_be_cr018_answers_drafts.sql";
const GUARD_FILE = "20261217050100_sec_cr018_answers_draft_guard.sql";
const PREVIOUS_GUARD_FILE = "20261216040000_sec_cr018_draft_autopilot_guard.sql";
const REPLIES_FILE = "20261217030000_be_cr018_replies.sql";
const REPLIES_GUARD_FILE = "20261217030100_be_cr018_replies_guard.sql";
const LATEST_PHASE_F3_FILE = "20261217030300_be_cr018_bell_reply_kinds_guard.sql";

const migrations = readMigrations();
const text = (name: string): string => migrations.find((m) => m.name === name)?.sql ?? "";
const columnRaw = text(COLUMN_FILE);
const guardRaw = text(GUARD_FILE);
const column = stripSqlComments(columnRaw);
const guard = stripSqlComments(guardRaw);
const previous = text(PREVIOUS_GUARD_FILE);

const squash = (s: string): string => s.replace(/\s+/g, " ").trim();
const quoted = (s: string): string[] => [...s.matchAll(/'([A-Za-z_]+)'/g)].map((m) => m[1]!);
const sorted = (xs: readonly string[]): string[] => [...xs].sort();
const constraint = (sql: string, name: string): string => {
  const start = sql.search(new RegExp(`add constraint ${name} check \\(`, "i"));
  if (start < 0) return "";
  const rest = sql.slice(start);
  let depth = 0;
  for (let i = rest.indexOf("("); i < rest.length; i += 1) {
    if (rest[i] === "(") depth += 1;
    else if (rest[i] === ")") {
      depth -= 1;
      if (depth === 0) return squash(rest.slice(0, i + 1));
    }
  }
  return "";
};

const MARK_OPEN = /[ \t]*-- >>> CR-018 phase F4[^\n]*\n/;
const MARK_CLOSE = /-- <<< CR-018 phase F4[^\n]*\n/;
const fnRaw = /create or replace function private\.m5_check_drafts\(\)[\s\S]*?\n\$\$;/i.exec(guardRaw)?.[0] ?? "";
const open = fnRaw.search(MARK_OPEN);
const closeMatch = MARK_CLOSE.exec(fnRaw);
const close = closeMatch ? closeMatch.index + closeMatch[0].length : -1;
const block = open >= 0 && close > open ? fnRaw.slice(open, close) : "";
const withoutBlock = block ? fnRaw.slice(0, open) + fnRaw.slice(close) : fnRaw;
const rules = squash(stripSqlComments(block));
const previousFn = squash(guardFunctionSql(previous));

describe("CR-018 phase F4 migrations: the files", () => {
  it("are two new files that sort after the replies files and the earlier guard, and nothing but later phases sorts after them", () => {
    expect(columnRaw).not.toBe("");
    expect(guardRaw).not.toBe("");
    for (const earlier of [PREVIOUS_GUARD_FILE, REPLIES_FILE, REPLIES_GUARD_FILE, LATEST_PHASE_F3_FILE]) expect(earlier < COLUMN_FILE, earlier).toBe(true);
    expect(COLUMN_FILE < GUARD_FILE).toBe(true);
    // the range of this phase's files (WS-BE-3): 20261217050000 to 20261217069999
    for (const name of [COLUMN_FILE, GUARD_FILE]) expect(name >= "20261217050000" && name < "20261217070000", name).toBe(true);
  });

  it("both say in their header that they are NOT APPLIED, what they do not check and what they assume; the guard says the replaced files are never edited", () => {
    for (const t of [columnRaw, guardRaw]) {
      expect(t).toMatch(/NOT APPLIED/);
      expect(t).toMatch(/NOT checked here \(code only/);
      expect(t).toMatch(/ASSUMPTIONS \(coordinator/);
    }
    expect(guardRaw).toMatch(/NEVER\s+(?:--\s*)?edited/);
    expect(columnRaw).toMatch(/20261217030000_be_cr018_replies\.sql/); // the dependency on the replies table is written down
  });

  it("nothing existing was edited: the earlier migrations never mention reply_to_id", () => {
    for (const m of migrations.filter((x) => x.name < COLUMN_FILE)) expect(stripSqlComments(m.sql), m.name).not.toMatch(/\breply_to_id\b/i);
  });

  it("only create or relax: no drop of a table, column, function, policy or index, no rename, no truncate, no delete, no dynamic SQL; the only drops are this phase's own named constraints and the guard trigger", () => {
    for (const [name, sql] of [[COLUMN_FILE, column], [GUARD_FILE, guard]] as const) {
      expect(sql, name).not.toMatch(/\bdrop\s+(?:table|column|schema|function|policy|index|type)\b/i);
      expect(sql, name).not.toMatch(/\brename\b|\btruncate\b|\bdelete\s+from\b/i);
      expect(sql, name).not.toMatch(/\bexecute\s+(?:format|'|\$)/i);
    }
    expect([...column.matchAll(/\bdrop\s+constraint\s+if\s+exists\s+(\w+)/gi)].map((m) => m[1])).toEqual([
      "drafts_sequence_chk",
      "drafts_follow_up_chk",
      "autopilot_decisions_kind_chk",
      "autopilot_decisions_reasons_chk",
    ]);
    expect([...guard.matchAll(/\bdrop\s+trigger\s+if\s+exists\s+(\w+)/gi)].map((m) => m[1])).toEqual(["drafts_m5_guard"]);
  });

  it("grants nothing, makes no policy and turns no row security off: nothing for anon, authenticated or public", () => {
    for (const [name, sql] of [[COLUMN_FILE, column], [GUARD_FILE, guard]] as const) {
      expect(sql, name).not.toMatch(/\bcreate\s+policy\b/i);
      expect(sql, name).not.toMatch(/\bdisable\s+row\s+level\s+security\b/i);
      expect(sql, name).not.toMatch(/\bgrant\b/i);
    }
  });

  it("does not replace edit_draft_version (an edit of an answer would insert a sequence 3 row without a reply, which the guard refuses; the server refuses it first)", () => {
    expect(guard).not.toMatch(/edit_draft_version/i);
    expect(column).not.toMatch(/create\s+(?:or\s+replace\s+)?function/i);
  });
});

describe("CR-018 phase F4: the column file", () => {
  it("adds drafts.reply_to_id as a nullable uuid that references replies with ON DELETE SET NULL", () => {
    expect(squash(column)).toContain("alter table public.drafts add column if not exists reply_to_id uuid null references public.replies (id) on delete set null;");
  });

  it("one answer per reply: a partial unique index on reply_to_id where it is not null", () => {
    expect(squash(column)).toContain("create unique index if not exists drafts_reply_to_key on public.drafts (reply_to_id) where reply_to_id is not null;");
  });

  it("the sequence check accepts exactly the contract's sequences (1, 2, 3)", () => {
    expect(DraftSequence.options.map((o) => o.value)).toEqual([1, 2, 3]);
    expect(constraint(column, "drafts_sequence_chk")).toBe("add constraint drafts_sequence_chk check (sequence in (1, 2, 3))");
  });

  it("the follow-up check: a first message has no parent and no reply, a follow-up has a parent and no reply, an answer has no parent (its reply is the guard's rule, because the foreign key may set it null)", () => {
    const c = constraint(column, "drafts_follow_up_chk");
    expect(c).toContain("(sequence = 1 and parent_draft_id is null and reply_to_id is null)");
    expect(c).toContain("(sequence = 2 and parent_draft_id is not null and reply_to_id is null)");
    expect(c).toContain("(sequence = 3 and parent_draft_id is null)");
    expect(c).not.toMatch(/sequence = 3 and [^)]*reply_to_id is not null/);
  });

  it("the unique (company_id, sequence, version) key of CR-015 is left alone", () => {
    expect(column).not.toMatch(/drafts_company_sequence_version_key/);
  });

  it("autopilot_decisions accepts the kind REPLY and every reason of the contract, and nothing else", () => {
    expect([...AutopilotDraftKind.options]).toEqual(["FIRST", "FOLLOW_UP", "REPLY"]);
    expect(sorted(quoted(constraint(column, "autopilot_decisions_kind_chk")))).toEqual(sorted(AutopilotDraftKind.options));
    expect(sorted(quoted(constraint(column, "autopilot_decisions_reasons_chk")))).toEqual(sorted(AUTOPILOT_HOLD_REASONS));
    expect(AUTOPILOT_HOLD_REASONS).toHaveLength(13);
    expect(quoted(constraint(column, "autopilot_decisions_reasons_chk"))).toEqual(expect.arrayContaining(["NO_BOOKING_LINK", "REPLY_TURN_LIMIT"]));
  });

  it("keeps the band and the overall number nullable for an answer (it has no reader score): the file does not touch those checks", () => {
    expect(column).not.toMatch(/autopilot_decisions_band_chk|autopilot_decisions_overall_chk|autopilot_decisions_pair_chk/);
  });
});

describe("CR-018 phase F4: the guard function", () => {
  it("is the earlier function plus ONE changed line and ONE marked block, word for word", () => {
    expect(fnRaw).not.toBe("");
    expect(block).not.toBe("");
    expect(fnRaw.split(">>> CR-018 phase F4").length).toBe(2);
    expect(fnRaw.split("<<< CR-018 phase F4").length).toBe(2);
    const now = squash(stripSqlComments(withoutBlock));
    const expected = previousFn.replace("if v_seq not in ('1', '2') then", "if v_seq not in ('1', '2', '3') then");
    expect(expected).not.toBe(previousFn); // the changed line was there
    expect(now).toBe(expected);
  });

  it("keeps the state table, the start states and the frozen lists exactly as before (so the contract's transitions still match)", () => {
    expect(parseDraftGuardSpec(guard)).toEqual(parseDraftGuardSpec(previous));
  });

  it("is SECURITY DEFINER with a fixed empty search_path, and nothing is executable by a signed-in user or by public", () => {
    const head = squash(stripSqlComments(fnRaw)).slice(0, 220);
    expect(head).toContain("returns trigger language plpgsql security definer set search_path = ''");
    expect(squash(guard)).toContain("revoke all on function private.m5_check_drafts() from public, anon, authenticated;");
    expect(guard).toMatch(/create trigger drafts_m5_guard\s+before insert or update on public\.drafts\s+for each row execute function private\.m5_check_drafts\(\)/i);
  });

  it("the block sits BEFORE the Autopilot's approval block (that block ends with `return new` for an approval by the autopilot, which would skip this one)", () => {
    const f4 = fnRaw.indexOf(">>> CR-018 phase F4");
    const autopilot = fnRaw.indexOf(">>> CR-018: the Autopilot's approval");
    expect(f4).toBeGreaterThan(0);
    expect(autopilot).toBeGreaterThan(f4);
    expect(fnRaw.indexOf("<<< CR-018 phase F4")).toBeLessThan(autopilot);
    expect(rules).not.toMatch(/return new/);
  });

  it("every refusal in the block is a check violation (23514) with a fixed message that names no row value", () => {
    const raises = [...stripSqlComments(block).matchAll(/raise exception ('(?:[^']|'')*')\s+using errcode = '(\w+)'/g)];
    expect(raises.length).toBeGreaterThanOrEqual(16);
    for (const [, message, code] of raises) {
      expect(code).toBe("23514");
      expect(message).not.toContain("%");
    }
    expect([...stripSqlComments(block).matchAll(/raise exception/g)].length).toBe(raises.length);
  });

  it("an answer that is not sequence 3 may not name a reply; an inserted answer needs its reply, no parent, no requester, and a reply of the same organization and company the system may still answer", () => {
    expect(rules).toContain("if v_a_seq <> '3' then");
    expect(rules).toMatch(/v_row ->> 'reply_to_id' is not null then raise exception 'only an answer to a reply \(sequence 3\) names a reply'/);
    for (const refusal of [
      "an answer draft needs the reply it answers",
      "an answer draft has no parent",
      "an answer draft is written by the system: no person asked for it",
      "the reply of an answer draft does not exist",
      "the reply of an answer draft must belong to the same organization",
      "the reply of an answer draft must belong to the same company",
      "only an INTERESTED or QUESTION reply is answered",
      "only a classified or answered reply is answered",
      "a reply with a hand-over reason is answered by a person",
    ]) {
      expect(rules, refusal).toContain(`'${refusal}'`);
    }
    expect(rules).toContain("coalesce(v_a_reply ->> 'class', '') not in ('INTERESTED', 'QUESTION')");
    expect(rules).toContain("coalesce(v_a_reply ->> 'state', '') not in ('CLASSIFIED', 'ANSWERED')");
  });

  it("the reply an answer names is immutable, except that it may become null (the foreign key's set-null when the reply is deleted)", () => {
    expect(rules).toContain("elsif tg_op = 'UPDATE' then");
    expect(rules).toContain("if v_row ->> 'reply_to_id' is not null and v_row -> 'reply_to_id' is distinct from v_old -> 'reply_to_id' then raise exception 'draft field reply_to_id cannot be changed'");
  });

  it("any answer that enters APPROVED needs its reply and a contact who did not ask to be left alone (a person's approval too)", () => {
    expect(rules).toContain("if v_a_seq = '3' and v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED' then");
    expect(rules).toContain("'an answer whose reply is gone cannot be approved'");
    expect(rules).toContain("where r.id::text = v_row ->> 'reply_to_id' and c.do_not_contact ) then raise exception 'an answer for a contact who asked to be left alone cannot be approved'");
  });

  it("an answer approved by the autopilot also needs: the switch and a saved link, an answerable reply, an open conversation, a known country, and fewer than the turn limit answers (columns read directly, so a missing column fails closed)", () => {
    expect(rules).toContain("if v_row ->> 'approved_via' = 'autopilot' then");
    expect(rules).toContain("s.org_id::text = v_row ->> 'org_id' and s.answer_replies and length(btrim(coalesce(s.booking_link, ''))) > 0");
    expect(rules).toContain("r.state in ('CLASSIFIED', 'ANSWERED') and r.class in ('INTERESTED', 'QUESTION') and cardinality(r.hand_over) = 0");
    expect(rules).toContain("not c.do_not_contact and c.thread_closed_at is null");
    expect(rules).toContain("btrim(coalesce(c.country::text, '')) <> ''");
    expect(rules).toContain("d.sequence = 3 and d.state in ('APPROVED', 'EXPORTED')");
    expect(rules).toMatch(/if v_a_turns >= (\d+) then/);
    expect(Number(/if v_a_turns >= (\d+) then/.exec(rules)?.[1])).toBe(AUTOPILOT_REPLY_TURN_LIMIT);
    // the contract's own sentence about the limit, in words, in the refusal
    expect(rules).toContain(`'the autopilot approves at most ${AUTOPILOT_REPLY_TURN_LIMIT} answers in one conversation'`);
  });

  it("Germany, a blocked company and a switch that is off stay with the existing Autopilot block (this block does not repeat them), and the answer's checks name no table the function could not read", () => {
    expect(rules).not.toMatch(/'DE'/);
    expect(rules).not.toMatch(/SUPPRESSED|BLOCKED_EXISTING_CLIENT|ON_HOLD/);
    const tables = [...rules.matchAll(/\b(?:from|join)\s+public\.(\w+)/g)].map((m) => m[1]);
    expect([...new Set(tables)].sort()).toEqual(["autopilot_settings", "companies", "drafts", "outreach_contacts", "replies"]);
  });

  it("a failed answer can never wait for a decision: the existing rule for a ready draft (a passed validator result) is still in the function", () => {
    expect(squash(stripSqlComments(fnRaw))).toContain("if v_new_state = 'DRAFT_READY' and v_row -> 'validator_result' -> 'passed' is distinct from 'true'::jsonb then raise exception 'a draft is ready only when its validator result says passed'");
  });
});
