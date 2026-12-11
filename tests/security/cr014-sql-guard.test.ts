/**
 * Offline SQL review tests (WS-SEC CR-014, persona scoring): draft_persona_scores is deny-by-default for every signed-in user, the server reads and writes, and the
 * guard trigger keeps the state machine, the final rows, the binding to ONE version of a draft of the SAME organization, and the three-scorings limit in the database.
 * No database needed. Source of truth: project-docs/cr014-persona-scoring.md (P5, P6, P8, section 6, PS-AC1 to PS-AC16) and lib/contracts/persona-score.ts.
 *
 * HONEST SCOPE: nothing here runs the SQL. The tests read the migration text, parse the constants out of it (states, moves, scoreable states, bands, the attempt limit,
 * the number of readers, the whole-number pattern) and compare them with the contract in both directions. The rules themselves (organization match, version match, final
 * rows, the cascade-only delete) are proved by their text only. The live proof, which executes the trigger in Postgres, is tests/security/rls-cr014.test.ts (skips without
 * credentials; the coordinator runs it after the WS-BE and WS-SEC CR-014 migrations are applied, which needs the owner's yes).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  computePersonaResult,
  PERSONA_COUNT,
  PERSONA_CRITERIA,
  PERSONA_SCORE_MAX_PER_VERSION,
  PERSONA_SCOREABLE_STATES,
  PersonaScoreResult,
  PersonaScoreProposal,
} from "@/lib/contracts/persona-score";
import { PersonaBand, PersonaScoreState } from "@/lib/contracts/status";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const TABLE = "draft_persona_scores";
const migrations = readMigrations();
const secCr014 = migrations.filter((m) => /_sec_cr014_/.test(m.name));
const file = secCr014.find((m) => m.name === "20261211030000_sec_cr014_persona_scores_guard.sql");
const raw = file?.sql ?? "";
const sql = stripSqlComments(raw);
const FN_NAME = "private.cr014_check_persona_scores";
const fn = (/create or replace function private\.cr014_check_persona_scores[\s\S]*?\n\$\$;/i.exec(sql)?.[0] ?? "").trim();

const textArray = (name: string): string[] => {
  const m = new RegExp(`${name}\\s+constant\\s+text\\[\\]\\s*:=\\s*array\\[([^\\]]*)\\]`, "i").exec(fn);
  return m ? [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]) : [];
};
const intConst = (name: string): number | null => {
  const m = new RegExp(`${name}\\s+constant\\s+integer\\s*:=\\s*(\\d+)`, "i").exec(fn);
  return m ? Number(m[1]) : null;
};

const moves = textArray("v_moves");
const dbStates = textArray("v_states");
const scoreable = textArray("v_scoreable");
const bands = textArray("v_bands");
const identity = textArray("v_identity");
const wholeNumber = /v_number !~ '([^']+)'/.exec(fn)?.[1] ?? "";

describe("sec CR-014 migration: the file", () => {
  it("is one file in the WS-SEC block 20261211030000-20261211039999", () => {
    expect(secCr014.map((m) => m.name)).toEqual(["20261211030000_sec_cr014_persona_scores_guard.sql"]);
    const ts = Number(secCr014[0].name.slice(0, 14));
    expect(ts).toBeGreaterThanOrEqual(20261211030000);
    expect(ts).toBeLessThanOrEqual(20261211039999);
  });
  it("creates no table, never disables RLS, never grants to anon, authenticated or public", () => {
    expect(createdTables(raw)).toEqual([]);
    expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
    expect(sql).not.toMatch(/\bbypassrls\b/i);
    expect(sql).not.toMatch(/\bgrant\b[^;]*\bto\b[^;]*\b(anon|authenticated|public)\b/i);
  });
  it("sorts after the WS-BE and WS-AI CR-014 migrations it depends on (when those exist in the tree)", () => {
    for (const m of migrations.filter((x) => /_(be|ai)_cr014_/.test(x.name))) expect(m.name < secCr014[0].name, m.name).toBe(true);
  });
  it("is safe when the table is missing: grants and trigger sit behind to_regclass; no statement touches the table outside the guarded blocks", () => {
    expect(sql).toMatch(/to_regclass\('public\.draft_persona_scores'\) is not null/);
    const outside = sql.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "").replace(/create or replace function private\.cr014_check_persona_scores[\s\S]*?\n\$\$;/i, "");
    expect(outside).not.toMatch(/draft_persona_scores/);
  });
  it("is idempotent: create or replace, drop trigger if exists, REVOKE and GRANT only", () => {
    expect(sql).toMatch(/create or replace function private\.cr014_check_persona_scores/i);
    expect(sql).toMatch(/drop trigger if exists draft_persona_scores_guard on public\.draft_persona_scores/i);
    expect(sql).not.toMatch(/\bcreate\s+(table|index|type|policy)\b/i);
    expect(sql).not.toMatch(/\b(drop\s+table|truncate|alter\s+table\s+\S+\s+(drop|alter)\s+column)\b/i);
  });
  it("dollar quotes are balanced, every foreach has its end loop, every if has its end if (a cheap syntax sanity check; the SQL is not executed here)", () => {
    expect((sql.match(/\$\$/g) ?? []).length % 2).toBe(0);
    expect(fn).not.toBe("");
    expect((fn.match(/\bforeach\b/gi) ?? []).length).toBe((fn.match(/\bend loop\b/gi) ?? []).length);
    const ifs = (fn.match(/(?<!end\s)\bif\b/gi) ?? []).length; // `elsif` is not matched by \bif\b, and `end if` is excluded
    expect(ifs).toBe((fn.match(/\bend if\b/gi) ?? []).length);
    expect((fn.match(/\bbegin\b/gi) ?? []).length).toBe(1);
    expect((fn.match(/\bend;/gi) ?? []).length).toBe(1);
  });
  it("says in its header that it is not applied by WS-SEC, what is not checked in SQL, and what it assumes of the WS-BE table", () => {
    expect(raw).toMatch(/NOT APPLIED by WS-SEC/);
    expect(raw).toMatch(/NOT checked here \(code only/);
    expect(raw).toMatch(/ASSUMPTIONS \(coordinator/);
    expect(raw).toMatch(/ON DELETE CASCADE/);
  });
});

describe("draft_persona_scores grants: deny-by-default for every signed-in user, the server reads and writes (ERR-CO-025, PS-AC15)", () => {
  it("PUBLIC, anon and authenticated lose every privilege, and NOTHING is granted back to any of them (a signed-in user cannot read a scoring through the Data API)", () => {
    expect(sql).toMatch(/revoke all on public\.draft_persona_scores from public;/i);
    expect(sql).toMatch(/revoke all on public\.draft_persona_scores from anon;/i);
    expect(sql).toMatch(/revoke all on public\.draft_persona_scores from authenticated;/i);
    expect(sql).not.toMatch(/grant\s+[^;]*\bon\s+(?:table\s+)?(?:public\.)?draft_persona_scores\s+to\s+[^;]*\b(authenticated|anon|public)\b/i);
    expect(sql).not.toMatch(/grant\s+[^;]*\([^)]*\)\s+on\s+public\.draft_persona_scores/i); // no column grant either
  });
  it("no migration in the tree grants a privilege on the table to authenticated, anon or public (column grants included)", () => {
    for (const m of migrations) {
      const body = stripSqlComments(m.sql);
      expect(body, m.name).not.toMatch(/grant\s+[^;]*\bon\s+(?:table\s+)?(?:public\.)?draft_persona_scores\s+to\s+[^;]*\b(authenticated|anon|public)\b/i);
      expect(body, m.name).not.toMatch(/grant\s+[^;]*\bon\s+all\s+tables\s+in\s+schema\s+public\s+to\s+[^;]*\b(authenticated|anon|public)\b/i);
    }
  });
  it("row level security stays on and is never forced off", () => {
    expect(sql).toMatch(/alter table public\.draft_persona_scores enable row level security/i);
    expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
  });
  it("the service role keeps select, insert, update and delete only: no truncate (a truncate would reset the three-scorings limit), no references, no trigger", () => {
    expect(sql).toMatch(/revoke all on public\.draft_persona_scores from service_role/i);
    expect(sql).toMatch(/grant select, insert, update, delete on public\.draft_persona_scores to service_role/i);
    expect(sql).not.toMatch(/grant[^;]*\b(truncate|references|trigger)\b[^;]*service_role/i);
  });
});

describe("draft_persona_scores policy: NONE, for any command and any role (every read goes through the server routes)", () => {
  it("the WS-SEC migration creates no policy", () => {
    expect(secCr014.flatMap((m) => parsePolicies(m.sql))).toEqual([]);
    expect(sql).not.toMatch(/\bcreate\s+policy\b/i);
  });
  it("no migration in the tree gives a signed-in user a policy on the table (read, insert, update, delete or all), including the WS-BE one once merged", () => {
    for (const m of migrations) expect(parsePolicies(m.sql).filter((x) => x.table === TABLE).map((x) => x.name), m.name).toEqual([]);
  });
  it("the migration header records the principle: deny-by-default, no policy, no grant", () => {
    expect(raw).toMatch(/there is NO policy of any kind/);
    expect(raw).toMatch(/THE SERVER READS AND WRITES, A SIGNED-IN USER DOES NEITHER/);
  });
});

describe("guard trigger: shape", () => {
  it("is a SECURITY DEFINER trigger with a fixed search_path, executable by nobody but the owner, before insert, update or delete, one row at a time, named draft_persona_scores_guard", () => {
    expect(fn).toMatch(/security definer/i);
    expect(fn).toMatch(/set search_path = ''/i);
    expect(sql).toMatch(/revoke all on function private\.cr014_check_persona_scores\(\) from public, anon, authenticated/i);
    expect(sql).toMatch(/create trigger draft_persona_scores_guard\s+before insert or update or delete on public\.draft_persona_scores\s+for each row execute function private\.cr014_check_persona_scores\(\)/i);
    expect(FN_NAME).toBe("private.cr014_check_persona_scores");
  });
  it("reads the row through to_jsonb(new) and to_jsonb(old), so it runs whatever the WS-BE column set is", () => {
    expect(fn).toMatch(/to_jsonb\(new\)/i);
    expect(fn).toMatch(/to_jsonb\(old\)/i);
    expect(fn).not.toMatch(/\bnew\.\w+/i);
    expect(fn).not.toMatch(/\bold\.\w+/i);
  });
  it("a DELETE never touches `new` (it is not assigned in a delete trigger) and returns `old`; an insert or update returns `new`", () => {
    const del = /if tg_op = 'DELETE' then([\s\S]*?)\n  end if;/i.exec(fn)?.[1] ?? "";
    expect(del).not.toBe("");
    expect(del).not.toMatch(/\bnew\b/i);
    expect(del).toMatch(/return old;/);
    expect(fn.indexOf("to_jsonb(new)")).toBeGreaterThan(fn.indexOf("if tg_op = 'DELETE' then"));
    expect(fn).toMatch(/return new;\s*end;/i);
    expect(fn).not.toMatch(/return null/i); // returning null from a BEFORE trigger would silently skip the write
  });
  it("every refusal is a check violation (23514) and every table is named with its schema (search_path is empty)", () => {
    const raises = [...fn.matchAll(/raise exception/gi)].length;
    expect(raises).toBeGreaterThanOrEqual(20);
    expect([...fn.matchAll(/using errcode = '23514'/gi)].length).toBe(raises);
    const tables = [...fn.matchAll(/\b(?:from|join)\s+((?:[a-z_]+\.)?[a-z_]+)\s+[a-z]\b/g)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThanOrEqual(5);
    for (const t of tables) expect(t, "unqualified table").toMatch(/^public\.(drafts|organizations|memberships)$/);
  });
  it("uses a uuid cast (not a text cast of the column) to look the draft up, so the primary key index is used", () => {
    expect(fn).toMatch(/d\.id = \(v_row ->> 'draft_id'\)::uuid/);
    expect(fn).not.toMatch(/\.id::text/);
  });
});

describe("the constants in the SQL agree with lib/contracts/persona-score.ts, in both directions", () => {
  it("states: the database states are the contract's states except NOT_SCORED (which is the absence of a row)", () => {
    expect([...dbStates].sort()).toEqual(PersonaScoreState.options.filter((s) => s !== "NOT_SCORED").sort());
  });
  it("moves: exactly PENDING to READY and PENDING to FAILED, nothing else, none twice", () => {
    expect([...moves].sort()).toEqual(["PENDING>FAILED", "PENDING>READY"]);
    for (const k of moves) for (const s of k.split(">")) expect(dbStates, k).toContain(s);
  });
  it("for ALL 9 pairs of states an UPDATE changes the state exactly when it stays the same or the move is PENDING to READY or FAILED (a READY or FAILED row is final)", () => {
    let checked = 0;
    for (const from of dbStates) {
      for (const to of dbStates) {
        const allowed = from === to || moves.includes(`${from}>${to}`);
        expect(allowed, `${from} -> ${to}`).toBe(from === to || (from === "PENDING" && (to === "READY" || to === "FAILED")));
        checked++;
      }
    }
    expect(checked).toBe(9);
  });
  it("scoreable states: exactly PERSONA_SCOREABLE_STATES (P8: NEEDS_RESOLUTION, REJECTED, VOIDED, REVOKED, EXPORTED, SENT and the rest are never scored)", () => {
    expect([...scoreable].sort()).toEqual([...PERSONA_SCOREABLE_STATES].sort());
    for (const s of ["NEEDS_RESOLUTION", "REJECTED", "VOIDED", "REVOKED", "EXPORTED", "SENT", "GENERATING", "VALIDATING", "REGENERATING"]) expect(scoreable, s).not.toContain(s);
  });
  it("the attempt limit is PERSONA_SCORE_MAX_PER_VERSION and the reader count is PERSONA_COUNT", () => {
    expect(intConst("v_max_attempt")).toBe(PERSONA_SCORE_MAX_PER_VERSION);
    expect(intConst("v_persona_count")).toBe(PERSONA_COUNT);
  });
  it("bands: HIGH, MEDIUM and LOW, the contract's PersonaBand", () => {
    expect([...bands].sort()).toEqual([...PersonaBand.options].sort());
  });
  it("the thresholds of the band are NOT in the SQL (they live in one place in the contract and can change without a migration)", () => {
    expect(fn).not.toMatch(/\b(75|60|55|40)\b/);
  });
  it("identity columns never change on an update, in any state", () => {
    expect([...identity].sort()).toEqual(["attempt", "automatic", "created_at", "draft_id", "draft_version", "id", "org_id"]);
  });
});

describe("a real result passes the SQL shape check, and a malformed one does not", () => {
  const ROLES = ["Head of Marketing", "Managing Director", "Operations Manager", "Finance Director", "IT Manager"];
  const proposal = (rating: number) =>
    PersonaScoreProposal.parse({
      personas: ROLES.map((role) => ({
        role,
        role_from: "ICP",
        priority: "Finding new clients",
        concern: "Generic messages",
        ratings: PERSONA_CRITERIA.map((criterion) => ({ criterion, rating })),
        comment: "Clear enough.",
      })),
    });
  /** The same rules as the SQL (object, five personas, a band, whole numbers from 0 to 100), with the constants read OUT of the SQL. */
  const sqlAccepts = (result: unknown): boolean => {
    if (result === null || typeof result !== "object" || Array.isArray(result)) return false;
    const r = result as Record<string, unknown>;
    if (!Array.isArray(r.personas) || r.personas.length !== intConst("v_persona_count")) return false;
    if (typeof r.band !== "string" || !bands.includes(r.band)) return false;
    for (const f of ["overall", "lowest"]) {
      if (typeof r[f] !== "number") return false;
      if (!new RegExp(wholeNumber).test(String(r[f]))) return false;
    }
    return true;
  };
  it("the pattern for a whole number accepts 0 to 100 and nothing else, like the contract's int().min(0).max(100)", () => {
    expect(wholeNumber).not.toBe("");
    const re = new RegExp(wholeNumber);
    for (let n = -5; n <= 105; n++) expect(re.test(String(n)), String(n)).toBe(n >= 0 && n <= 100);
    for (const s of ["78.0", "7.5", "1e2", "01", "+5", " 5", "5 ", "", "NaN", "Infinity", "100.0", "99.9"]) expect(re.test(s), JSON.stringify(s)).toBe(false);
  });
  it("every result computePersonaResult can produce passes, for every possible rating of a uniform answer", () => {
    for (const rating of [1, 2, 3, 4, 5]) {
      const result = computePersonaResult(proposal(rating));
      expect(PersonaScoreResult.safeParse(result).success).toBe(true);
      expect(sqlAccepts(JSON.parse(JSON.stringify(result))), `rating ${rating}`).toBe(true);
    }
  });
  it("a result that is not what computePersonaResult makes is refused: not an object, no or too few personas, an unknown band, a fractional or out-of-range number", () => {
    const good = JSON.parse(JSON.stringify(computePersonaResult(proposal(4))));
    expect(sqlAccepts(good)).toBe(true);
    for (const bad of [null, [], "READY", 5, { ...good, personas: undefined }, { ...good, personas: good.personas.slice(1) }, { ...good, personas: [...good.personas, good.personas[0]] }, { ...good, band: "high" }, { ...good, band: undefined }, { ...good, overall: 77.5 }, { ...good, overall: "78" }, { ...good, lowest: -1 }, { ...good, lowest: 101 }, { ...good, overall: null }]) {
      expect(sqlAccepts(bad), JSON.stringify(bad)?.slice(0, 60)).toBe(false);
    }
  });
});

describe("the rules in the guard (text proof; the live proof is rls-cr014.test.ts)", () => {
  it("INSERT: starts as PENDING only; the attempt is from 1 to the limit; result, failure and scored time are empty", () => {
    expect(fn).toMatch(/if v_state <> 'PENDING' then\s+raise exception 'a persona scoring starts as PENDING'/);
    expect(fn).toMatch(/v_attempt is null or v_attempt < 1 or v_attempt > v_max_attempt/);
    expect(fn).toMatch(/v_row ->> 'result' is not null or v_row ->> 'failure' is not null or v_row ->> 'scored_at' is not null/);
  });
  it("INSERT: the draft must exist, belong to the row's organization, carry the row's version, be in a scoreable state and be the newest version of its company", () => {
    expect(fn).toMatch(/select to_jsonb\(d\) into v_draft from public\.drafts d where d\.id = \(v_row ->> 'draft_id'\)::uuid/);
    expect(fn).toMatch(/if v_draft is null then\s+raise exception 'a persona scoring must belong to an existing draft'/);
    expect(fn).toMatch(/v_draft ->> 'org_id' is distinct from v_row ->> 'org_id'/);
    expect(fn).toMatch(/v_draft ->> 'version' is distinct from v_row ->> 'draft_version'/);
    expect(fn).toMatch(/not \(\(v_draft ->> 'state'\) = any \(v_scoreable\)\)/);
    expect(fn).toMatch(/n\.company_id = \(v_draft ->> 'company_id'\)::uuid and n\.version > \(v_draft ->> 'version'\)::integer/);
  });
  it("INSERT: the checks run in the order existence, organization, version, state, newest version (a clear first reason, never a foreign key error that names a row)", () => {
    const order = ["an existing draft", "of its own organization", "carry the version", "passed its checks", "newest version"].map((s) => fn.indexOf(s));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("INSERT: a requester, when recorded, must be an ACTIVE member of the row's own organization", () => {
    expect(fn).toMatch(/v_row ->> 'requested_by' is not null and not exists/);
    expect(fn).toMatch(/m\.org_id = \(v_row ->> 'org_id'\)::uuid and m\.user_id = \(v_row ->> 'requested_by'\)::uuid and m\.status = 'active'/);
  });
  it("UPDATE: org_id, draft_id and attempt never change (and the rest of the identity columns), whatever the state; requested_by never changes once set", () => {
    expect(fn).toMatch(/foreach v_field in array v_identity loop\s+if v_row -> v_field is distinct from v_old -> v_field then/);
    for (const c of ["org_id", "draft_id", "attempt", "draft_version"]) expect(identity, c).toContain(c);
    expect(fn).toMatch(/v_old ->> 'requested_by' is not null and v_row -> 'requested_by' is distinct from v_old -> 'requested_by'/);
  });
  it("UPDATE: an illegal move is refused and the message names states only", () => {
    expect(fn).toMatch(/v_state is distinct from v_old_state and not \(\(v_old_state \|\| '>' \|\| v_state\) = any \(v_moves\)\)/);
    expect(fn).toMatch(/illegal persona scoring state move from % to %', v_old_state, v_state/);
  });
  it("UPDATE: a READY or FAILED row is frozen as a whole (result, scored_at, prompt_version, requested_by and every other column), not just the columns the brief lists", () => {
    expect(fn).toMatch(/v_old_state = any \(array\['READY', 'FAILED'\]\) and v_row is distinct from v_old/);
    expect(fn).toMatch(/raise exception 'a finished persona scoring cannot change'/);
  });
  it("compares whole jsonb values (not text), so the order of keys in a result never matters", () => {
    expect(fn).not.toMatch(/v_row ->> v_field/);
    expect(fn).toMatch(/v_row is distinct from v_old/);
  });
  it("INSERT and UPDATE: result is present (and shaped) exactly when READY, failure is present exactly when FAILED, a PENDING row has neither", () => {
    expect(fn).toMatch(/if v_state = 'PENDING' then/);
    expect(fn).toMatch(/elsif v_state = 'READY' then\s+if v_row ->> 'failure' is not null then/);
    expect(fn).toMatch(/jsonb_typeof\(v_row -> 'result'\) is distinct from 'object'/);
    expect(fn).toMatch(/jsonb_array_length\(v_row -> 'result' -> 'personas'\) <> v_persona_count/);
    expect(fn).toMatch(/if v_row ->> 'result' is not null then\s+raise exception 'a failed persona scoring has no result'/);
    expect(fn).toMatch(/length\(btrim\(coalesce\(v_row ->> 'failure', ''\)\)\) < 1/);
    // jsonb_array_length raises on a non-array, and SQL does not promise to stop at the first true operand of an OR: the type check is its own statement
    expect(fn.indexOf("jsonb_typeof(v_row -> 'result' -> 'personas')")).toBeLessThan(fn.indexOf("jsonb_array_length"));
  });
  it("DELETE: refused while BOTH the draft and the organization exist; allowed as a cascade (the retention job, deleting an organization, test cleanup)", () => {
    expect(fn).toMatch(/if pg_trigger_depth\(\) <= 1\s+and exists \(select 1 from public\.drafts d where d\.id = \(v_old ->> 'draft_id'\)::uuid\)\s+and exists \(select 1 from public\.organizations o where o\.id = \(v_old ->> 'org_id'\)::uuid\) then\s+raise exception 'a persona scoring cannot be deleted while its draft exists'/);
  });
});

describe("no draft text, persona wording or quote in the database's own errors (FR-LOG-5, NFR-SEC-1)", () => {
  it("every raise exception message is a fixed sentence; its only arguments are a state name, a column name or a fixed number", () => {
    const stmts = [...fn.matchAll(/raise exception\s+'((?:[^']|'')*)'\s*(?:,\s*([^;]*?))?\s*using errcode/gi)];
    expect(stmts.length).toBe([...fn.matchAll(/raise exception/gi)].length);
    for (const [, message, args] of stmts) {
      for (const a of (args ?? "").split(",").map((s) => s.trim()).filter(Boolean)) expect(a, message).toMatch(/^v_(field|state|old_state|max_attempt|persona_count)$/);
      expect(message).not.toMatch(/comment|priority|concern|quote|snippet|subject|segments|claim|role\b/i);
    }
  });
  it("the function never copies the result, a comment or a draft column into a variable that a message could print", () => {
    expect(fn).not.toMatch(/v_draft ->> 'subject'|v_draft ->> 'segments'|v_draft ->> 'evidence'|v_row -> 'result' -> 'personas' ->>/);
    expect(fn).not.toMatch(/raise\s+(notice|warning|info|log|debug)/i);
  });
});

describe("rls-matrix.md documents the CR-014 table (the coordinator owns project-docs)", () => {
  const matrix = readFileSync(join(process.cwd(), "project-docs", "security", "rls-matrix.md"), "utf8");
  const documented = matrix.includes("20261211030000_sec_cr014_persona_scores_guard.sql");
  if (!documented) console.warn("[cr014-sql-guard] SKIPPED: project-docs/security/rls-matrix.md has no CR-014 row yet (the coordinator owns project-docs); add one naming 20261211030000_sec_cr014_persona_scores_guard.sql, private.cr014_check_persona_scores() and 'no policy'");
  it.skipIf(!documented)("names the migration, the guard function, the deny-by-default rule and the final-row rule", () => {
    expect(matrix).toContain("private.cr014_check_persona_scores()");
    expect(matrix).toContain("draft_persona_scores");
    expect(matrix).toMatch(/no policy/i);
  });
});
