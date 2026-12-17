/**
 * Offline SQL review tests (CR-015 phase D, the follow-up draft): the `drafts` table learns two columns (`sequence`, `parent_draft_id`), a new unique key per company, sequence and version, and the
 * function `edit_draft_version` works per sequence (WS-BE file); and the M5 drafts guard `private.m5_check_drafts()` is REPLACED by a new function that differs from the applied one by exactly ONE
 * marked block with the follow-up rules (WS-SEC file). No database needed. Source of truth: project-docs/cr015-kickoff.md (decisions 11 to 13 and "Phase D design" D1, D2, D4, D7, D8),
 * lib/contracts/followup.ts and lib/contracts/draft.ts.
 *
 * HONEST SCOPE: nothing here runs the SQL. The tests read the migration text, compare the constants with the contract in both directions, and prove "the same function plus one block" by cutting the
 * marked block out and comparing the rest with the applied M5 text. The rules themselves are proved by their text only. The live proof (the guard refusals with the service role: a parent in a wrong
 * state, another organization's or company's parent, outcome REPLIED, sequence or parent changed, a third sequence, the unique key) is a later test: it needs the migrations applied, which needs the
 * owner's separate yes.
 */
import { describe, expect, it } from "vitest";
import { DRAFT_TRANSITIONS } from "@/lib/contracts/draft";
import { DraftSequence } from "@/lib/contracts/status";
import { OUTREACH_CLEARING_OUTCOMES, OUTREACH_OUTCOMES } from "@/lib/contracts/outreach";
import { contractMoveKeys, parseDraftGuardSpec } from "@/lib/security/draft-guard";
import { createdTables, readMigrations, stripSqlComments } from "@/lib/security/sql";

const BE_FILE = "20261215110000_be_cr015_followup_drafts.sql";
const SEC_FILE = "20261215130000_sec_cr015_followup_guard.sql";
const M5_FILE = "20261210030000_sec_m5_drafts_guard.sql";
const M5_COLUMNS_FILE = "20261210010000_be_m5_drafts_columns.sql";
const CAMPAIGNS_GUARD_FILE = "20261215090000_sec_cr015_campaigns_guard.sql";
const OUTREACH_TABLE_FILE = "20261215010000_be_cr015_outreach_messages.sql";
const FN = "m5_check_drafts";
const migrations = readMigrations();
const be = migrations.find((m) => m.name === BE_FILE)?.sql ?? "";
const sec = migrations.find((m) => m.name === SEC_FILE)?.sql ?? "";
const m5 = migrations.find((m) => m.name === M5_FILE)?.sql ?? "";
const beSql = stripSqlComments(be);
const secSql = stripSqlComments(sec);

const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const definition = (sql: string, name: string): string => new RegExp(`create or replace function private\\.${name}\\(\\)[\\s\\S]*?\\r?\\n\\$\\$;`, "i").exec(sql)?.[0] ?? "";
const newRaw = definition(sec, FN); // with its comments: the marked block is cut out of this text
const newFn = definition(secSql, FN);
const oldFn = definition(stripSqlComments(m5), FN);
const MARK_OPEN = /[ \t]*-- >>> CR-015 phase D[^\n]*\n/;
const MARK_CLOSE = /-- <<< CR-015 phase D[^\n]*\n/;
const blockStart = newRaw.search(MARK_OPEN);
const closeMatch = MARK_CLOSE.exec(newRaw);
const blockEnd = closeMatch ? closeMatch.index + closeMatch[0].length : -1;
const block = blockStart >= 0 && blockEnd > blockStart ? newRaw.slice(blockStart, blockEnd) : "";
const withoutBlock = block ? newRaw.slice(0, blockStart) + newRaw.slice(blockEnd) : newRaw;
const rules = squash(stripSqlComments(block));
const editFn = (sql: string): string => /create or replace function public\.edit_draft_version\([\s\S]*?\r?\n\$\$;/i.exec(sql)?.[0] ?? "";

describe("CR-015 phase D migrations: the files", () => {
  it("are two new files: the columns first (WS-BE block), the guard after them (WS-SEC block); together with phases A to C they are exactly the seven CR-015 files", () => {
    expect(be).not.toBe("");
    expect(sec).not.toBe("");
    expect(BE_FILE < SEC_FILE).toBe(true);
    for (const earlier of [OUTREACH_TABLE_FILE, CAMPAIGNS_GUARD_FILE]) expect(earlier < BE_FILE, earlier).toBe(true);
    expect(migrations.filter((m) => /_cr015_/.test(m.name)).map((m) => m.name)).toEqual([
      "20261215010000_be_cr015_outreach_messages.sql",
      "20261215030000_sec_cr015_outreach_guard.sql",
      "20261215050000_sec_cr015_bell_follow_up_guard.sql",
      "20261215070000_be_cr015_campaigns.sql",
      CAMPAIGNS_GUARD_FILE,
      BE_FILE,
      SEC_FILE,
    ]);
    // the guard has to come after the columns it reads, and nothing sorts between this phase's two files
    // (a later phase's files sort after this phase's: CR-016 phase E1 is 20261215150000 and 20261215170000, and CR-018 phase F1 is 20261216030000 and 20261216040000, so they are left out of this list)
    expect(migrations.map((m) => m.name).filter((n) => n > BE_FILE && !/_cr016_|_cr018_|_m6_/.test(n))).toEqual([SEC_FILE]);
  });

  it("nothing existing was edited: no older migration mentions the new columns or the new key, and the applied function still has its own definition", () => {
    for (const m of migrations.filter((x) => x.name < BE_FILE)) {
      expect(stripSqlComments(m.sql), m.name).not.toMatch(/\bparent_draft_id\b|drafts_company_sequence_version_key|drafts_follow_up_chk/);
    }
    const definers = migrations.filter((m) => definition(stripSqlComments(m.sql), FN) !== "").map((m) => m.name);
    expect(definers.filter((n) => !/_cr018_/.test(n))).toEqual([M5_FILE, SEC_FILE]); // defined in the M5 file (untouched) and, replaced, in this phase's file: never edited in place (CR-018 phase F1 replaces it once more, in its own file: sql-policies-cr018.test.ts)
    expect(stripSqlComments(m5)).not.toMatch(/follow-up|sequence/i);
    const editors = migrations.filter((m) => editFn(stripSqlComments(m.sql)) !== "").map((m) => m.name);
    expect(editors).toEqual([M5_COLUMNS_FILE, BE_FILE]);
  });

  it("both say in their header that they are NOT APPLIED; the security file says what it does not check, what it assumes and that the function it replaces is never edited", () => {
    expect(be).toMatch(/NOT APPLIED/);
    expect(sec).toMatch(/NOT APPLIED/);
    expect(be).toMatch(/NOT checked here \(code only/);
    expect(sec).toMatch(/NOT checked here \(code only/);
    expect(be).toMatch(/ASSUMPTIONS \(coordinator/);
    expect(sec).toMatch(/ASSUMPTIONS \(coordinator/);
    expect(sec).toMatch(/NEVER edited/);
  });

  it("neither file creates a table, and neither drops a table or a column or truncates", () => {
    expect(createdTables(be)).toEqual([]);
    expect(createdTables(sec)).toEqual([]);
    for (const sql of [beSql, secSql]) {
      expect(sql).not.toMatch(/\bcreate\s+table\b/i);
      expect(sql).not.toMatch(/\b(drop\s+table|truncate|alter\s+table\s+\S+\s+drop\s+column|drop\s+column)\b/i);
    }
  });
});

describe("WS-BE file: the columns, the check, the key", () => {
  it("sequence is a smallint that defaults to 1 (every existing draft is a first message) and may only be 1 or 2 in this file (a later file adds 3), matching the contract", () => {
    expect(beSql).toMatch(/alter table public\.drafts add column if not exists sequence smallint not null default 1;/i);
    const allowed = (/check \(sequence in \(([^)]*)\)\)/i.exec(beSql)?.[1] ?? "").split(",").map((x) => Number(x.trim()));
    expect(allowed).toEqual([1, 2]);
    // CR-018 phase F4 replaces this check in ITS OWN file (this file is never edited): the contract allows what the LATEST file allows, which is 1, 2 and 3 (the answer to a reply)
    const f4 = stripSqlComments(migrations.find((m) => m.name === "20261217050000_be_cr018_answers_drafts.sql")?.sql ?? "");
    const latest = (/check \(sequence in \(([^)]*)\)\)/i.exec(f4)?.[1] ?? "").split(",").map((x) => Number(x.trim()));
    expect(latest).toEqual([1, 2, 3]);
    for (const n of [1, 2, 3, 0]) expect(DraftSequence.safeParse(n).success, String(n)).toBe(latest.includes(n));
  });

  it("parent_draft_id is a foreign key to drafts WITHOUT a cascade; a first message has no parent and a follow-up has one", () => {
    const line = /alter table public\.drafts add column if not exists parent_draft_id[^;]*;/i.exec(beSql)?.[0] ?? "";
    expect(line).toMatch(/parent_draft_id uuid references public\.drafts \(id\);/i);
    expect(line).not.toMatch(/on delete/i);
    expect(squash(beSql)).toContain("check ((sequence = 1 and parent_draft_id is null) or (sequence = 2 and parent_draft_id is not null))");
  });

  it("the constraints are dropped if they exist first, so the file can run again; the parent index is partial", () => {
    for (const name of ["drafts_sequence_chk", "drafts_follow_up_chk", "drafts_company_sequence_version_key"]) {
      const drop = beSql.indexOf(`drop constraint if exists ${name};`);
      const add = beSql.indexOf(`add constraint ${name}`);
      expect(drop, name).toBeGreaterThanOrEqual(0);
      expect(add, name).toBeGreaterThan(drop);
    }
    expect(beSql).toMatch(/create index if not exists drafts_parent_draft_idx on public\.drafts \(parent_draft_id\) where parent_draft_id is not null;/i);
  });

  it("the unique key becomes (company_id, sequence, version): the new key exists BEFORE the old one is dropped, and the old default name is the one that is dropped", () => {
    const create = beSql.indexOf("add constraint drafts_company_sequence_version_key unique (company_id, sequence, version);");
    const dropOld = beSql.indexOf("drop constraint if exists drafts_company_id_version_key;");
    expect(create).toBeGreaterThanOrEqual(0);
    expect(dropOld).toBeGreaterThan(create);
    // the original table declared unique (company_id, version); Postgres names it drafts_company_id_version_key
    const table = migrations.find((m) => m.name === "20261123000100_be_m0_schema_draft.sql")?.sql ?? "";
    expect(stripSqlComments(table)).toMatch(/unique \(company_id, version\)/);
  });
});

describe("WS-BE file: edit_draft_version per sequence", () => {
  const newEdit = editFn(beSql);
  const oldEdit = editFn(stripSqlComments(migrations.find((m) => m.name === M5_COLUMNS_FILE)?.sql ?? ""));
  const args = (f: string) => squash(/edit_draft_version\(([\s\S]*?)\)\s*returns/i.exec(f)?.[1] ?? "");

  it("has the same name, argument list, return type, language, security and search path as the applied function, and the same grants", () => {
    expect(newEdit).not.toBe("");
    expect(oldEdit).not.toBe("");
    expect(args(newEdit)).toBe(args(oldEdit));
    expect(squash(newEdit)).toMatch(/returns setof public\.drafts language plpgsql security invoker set search_path = ''/);
    expect(squash(oldEdit)).toMatch(/returns setof public\.drafts language plpgsql security invoker set search_path = ''/);
    const grants = (sql: string) => squash(sql).match(/(?:revoke|grant) [^;]*edit_draft_version[^;]*;/gi) ?? [];
    expect(grants(beSql)).toEqual(grants(stripSqlComments(migrations.find((m) => m.name === M5_COLUMNS_FILE)?.sql ?? "")));
    expect(grants(beSql)).toEqual([
      "revoke all on function public.edit_draft_version(uuid, uuid, uuid, text, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;",
      "grant execute on function public.edit_draft_version(uuid, uuid, uuid, text, jsonb, jsonb, jsonb, uuid) to service_role;",
    ]);
  });

  it("chooses the newest version per company AND sequence, and the edited version keeps the sequence and the parent", () => {
    const f = squash(newEdit);
    expect(f).toContain("select max(version) into newest from public.drafts where company_id = d_old.company_id and sequence = d_old.sequence;");
    expect(f).toContain("insert into public.drafts (id, org_id, company_id, version, sequence, parent_draft_id, subject, segments, validator_result, evidence, state, requested_by)");
    expect(f).toContain("values (p_new_id, p_org_id, d_old.company_id, d_old.version + 1, d_old.sequence, d_old.parent_draft_id, p_subject, p_segments, p_validator, p_evidence, 'DRAFT_READY', p_requested_by)");
    // the old function took the newest of the whole company: that line is gone
    expect(f).not.toContain("where company_id = d_old.company_id; if newest");
    // the rest of the function is unchanged: lock, DRAFT_READY only, mark the old EDITED, unique violation means "another request won"
    for (const keep of ["for update;", "d_old.state <> 'DRAFT_READY'", "update public.drafts set state = 'EDITED' where id = d_old.id;", "when unique_violation then return;"]) expect(f, keep).toContain(keep);
  });
});

describe("WS-SEC file: the guard function is the applied M5 function plus ONE marked block", () => {
  it("both functions exist, and the new text is a create or replace of the same name and signature (the old file is never edited)", () => {
    expect(oldFn).not.toBe("");
    expect(newFn).not.toBe("");
    for (const f of [oldFn, newFn]) expect(f).toMatch(/^create or replace function private\.m5_check_drafts\(\)\s+returns trigger\s+language plpgsql\s+security definer\s+set search_path = ''/i);
  });

  it("with the marked block cut out, the new function is the applied M5 function word for word (comments aside)", () => {
    expect(block).not.toBe("");
    expect(squash(stripSqlComments(withoutBlock))).toBe(squash(oldFn));
  });

  it("the block is exactly one block, in the function body, between the existing checks and the 'invalid draft is never ready' check", () => {
    expect((newRaw.match(/>>> CR-015 phase D/g) ?? []).length).toBe(1);
    expect((newRaw.match(/<<< CR-015 phase D/g) ?? []).length).toBe(1);
    expect(newRaw.indexOf(">>> CR-015 phase D")).toBeLessThan(newRaw.indexOf("<<< CR-015 phase D"));
    expect(newRaw.indexOf("<<< CR-015 phase D")).toBeLessThan(newRaw.indexOf("-- an invalid draft is never ready"));
    expect(rules).toMatch(/^declare v_seq text := coalesce\(v_row ->> 'sequence', '1'\); v_parent jsonb; v_outcome text; begin /);
    expect(rules).toMatch(/ end;$/);
  });

  it("an UPDATE never changes the sequence or the parent", () => {
    expect(rules).toContain("if tg_op = 'UPDATE' then");
    expect(rules).toMatch(/foreach v_field in array array\['sequence', 'parent_draft_id'\] loop if v_row -> v_field is distinct from v_old -> v_field then raise exception 'draft field % cannot be changed', v_field using errcode = '23514'; end if; end loop;/);
  });

  it("an INSERT must be sequence 1 or 2, and a first message names no parent", () => {
    expect(rules).toContain("if v_seq not in ('1', '2') then raise exception 'there is no draft sequence %: a draft is a first message or a follow-up', v_seq using errcode = '23514'; end if;");
    expect(rules).toContain("if v_seq = '1' and v_row ->> 'parent_draft_id' is not null then raise exception 'a first message draft has no parent' using errcode = '23514'; end if;");
  });

  it("a follow-up insert is refused with its own message for each rule: no parent, parent missing, another organization, another company, parent not a first message, parent not EXPORTED, never marked as sent, outcome REPLIED, MEETING or BOUNCED", () => {
    const refusals: [string, string][] = [
      ["v_row ->> 'parent_draft_id' is null", "a follow-up draft needs the first message it follows"],
      ["v_parent is null", "the first message of a follow-up draft does not exist"],
      ["v_parent ->> 'org_id' is distinct from v_row ->> 'org_id'", "the first message of a follow-up draft must belong to the same organization"],
      ["v_parent ->> 'company_id' is distinct from v_row ->> 'company_id'", "the first message of a follow-up draft must belong to the same company"],
      ["coalesce(v_parent ->> 'sequence', '1') <> '1'", "a follow-up draft can only follow a first message"],
      ["v_parent ->> 'state' is distinct from 'EXPORTED'", "a follow-up draft can only follow a first message that was exported"],
      ["not found", "a follow-up draft can only follow a first message that was marked as sent"],
      ["v_outcome is not null and v_outcome <> 'NO_REPLY'", "a follow-up draft is not written when the first message has a reply, a meeting or a bounce"],
    ];
    const messages = new Set<string>();
    for (const [condition, message] of refusals) {
      expect(rules, condition).toContain(`if ${condition} then raise exception '${message}' using errcode = '23514'; end if;`);
      messages.add(message);
    }
    expect(messages.size).toBe(refusals.length); // each refusal has its own message
    // every raise in the block is a check violation with a plain message that names no text
    const raises = [...rules.matchAll(/raise exception '([^']*)'[^;]*;/g)];
    expect(raises.length).toBe(refusals.length + 3); // + the two INSERT sequence rules and the UPDATE identity rule
    for (const r of raises) expect(r[0], r[1]).toContain("using errcode = '23514'");
  });

  it("the parent is looked up by id as a uuid, and its outreach row by draft and organization; only NO_REPLY and 'none yet' pass, matching the outcomes of the contract", () => {
    expect(rules).toContain("select to_jsonb(d) into v_parent from public.drafts d where d.id = (v_row ->> 'parent_draft_id')::uuid;");
    expect(rules).toContain("select o.outcome into v_outcome from public.outreach_messages o where o.draft_id = (v_row ->> 'parent_draft_id')::uuid and o.org_id::text = v_row ->> 'org_id';");
    expect([...OUTREACH_OUTCOMES]).toContain("NO_REPLY");
    expect(OUTREACH_CLEARING_OUTCOMES).toEqual(OUTREACH_OUTCOMES.filter((o) => o !== "NO_REPLY"));
    // the rule refuses every outcome except NO_REPLY (and none), which is every clearing outcome
    const sqlOutcomes = ["REPLIED", "MEETING", "NO_REPLY", "BOUNCED"];
    expect([...OUTREACH_OUTCOMES].sort()).toEqual([...sqlOutcomes].sort());
  });

  it("the block reads the outreach table only for a follow-up insert (a first message never depends on it) and writes nothing", () => {
    const outreachAt = rules.indexOf("public.outreach_messages");
    expect(outreachAt).toBeGreaterThan(rules.indexOf("if v_seq = '2' then"));
    expect(rules).not.toMatch(/\b(insert|update|delete)\b\s+(into\s+|from\s+)?public\./i);
    expect(rules).not.toMatch(/\b(grant|revoke|create|drop|alter)\b/i);
  });

  it("everything M5's guard refused is still refused: the states, the start states, the frozen text, the SENT ban and the approval rules are the applied ones", () => {
    const spec = parseDraftGuardSpec(sec);
    expect(spec).toEqual(parseDraftGuardSpec(m5));
    expect([...spec.moves].sort()).toEqual(contractMoveKeys());
    expect(Object.keys(DRAFT_TRANSITIONS).length).toBeGreaterThan(0);
    expect(newFn).toMatch(/if v_new_state = 'SENT' then\s+raise exception 'the state SENT is not reachable: the product sends nothing'/);
    expect(newFn).toContain("only an active reviewer or admin of the organization can approve a draft");
    expect(newFn).toContain("a draft for a company in Germany needs the recorded consent confirmation before it is approved");
  });
});

describe("WS-SEC file: grants, trigger, header", () => {
  it("the function is revoked from public, anon and authenticated, and the M5 trigger is restated on the same function (insert and update, per row)", () => {
    expect(secSql).toMatch(/revoke all on function private\.m5_check_drafts\(\) from public, anon, authenticated;/i);
    expect(secSql).toMatch(/drop trigger if exists drafts_m5_guard on public\.drafts;\s+create trigger drafts_m5_guard\s+before insert or update on public\.drafts\s+for each row execute function private\.m5_check_drafts\(\);/i);
    expect(secSql).toMatch(/to_regclass\('public\.drafts'\) is not null/);
  });

  it("changes no grant of the drafts table (it stays server-only) and creates no policy", () => {
    expect(secSql).not.toMatch(/\bgrant\b/i);
    expect(secSql).not.toMatch(/create policy|enable row level security|disable row level security/i);
    expect(beSql).not.toMatch(/create policy|disable row level security/i);
    expect(beSql).not.toMatch(/\bgrant\b(?![^;]*edit_draft_version)/i);
  });

  it("dollar quotes, if/end if, foreach/end loop and begin/end are balanced in the new function (a cheap syntax sanity check; the SQL is not executed here)", () => {
    const fn = newFn;
    expect((fn.match(/\$\$/g) ?? []).length).toBe(2);
    expect((fn.match(/\bforeach\b/gi) ?? []).length).toBe((fn.match(/\bend loop\b/gi) ?? []).length);
    expect((fn.match(/(?<!end\s)\bif\b/gi) ?? []).length).toBe((fn.match(/\bend if\b/gi) ?? []).length);
    // a nested block: the function's own begin and the block's begin, each closed by an `end;` on its own line
    expect((fn.match(/\bbegin\b/gi) ?? []).length).toBe(2);
    expect((fn.match(/^\s*end;/gim) ?? []).length).toBe(2);
    expect(fn.match(/\bdeclare\b/gi)?.length).toBe(2);
  });
});
