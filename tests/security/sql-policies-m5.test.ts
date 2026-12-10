/**
 * Offline SQL review tests (WS-SEC M5, drafts): users read their organization's drafts, EVERY write is the server's (ERR-CO-025), and the guard trigger keeps
 * the state machine, the approved text, the approval and consent records and the SENT ban in the database, whoever writes.
 * No database needed. Source of truth: project-docs/m5-kickoff.md decisions 8 to 13, lib/contracts/draft.ts (DRAFT_TRANSITIONS, RejectDraftInput) and
 * PRD v2.2 FR-APR-1/2/4/5/6/7, FR-LOG-3, P1, P7.
 *
 * HONEST SCOPE: nothing here runs the SQL. The tests read the migration text. The state table and the lists inside the trigger are parsed back out of the
 * SQL (lib/security/draft-guard.ts) and run over all 144 pairs of states against the contract, so "the SQL agrees with DRAFT_TRANSITIONS" is proved for the
 * data. The other rules (approver role, consent, reason, validator result, same organization) are proved by their text only. The live proof, which executes
 * the trigger in Postgres, is tests/security/rls-m5.test.ts (skips without credentials; the coordinator runs it after the be and sec M5 migrations are applied).
 *
 * ASSUMPTIONS (WS-BE lands in parallel; coordinator please check against the BE migration): table `drafts` with the M0 columns and the kickoff additions
 * requested_by, evidence, consent_confirmed_at (kickoff, "Migration timestamp blocks"). The BE migration sorts before this one.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canDraftTransition, DRAFT_TRANSITIONS, DraftProposal, RejectDraftInput } from "@/lib/contracts/draft";
import { DraftState, Role } from "@/lib/contracts/status";
import { contractMoveKeys, DRAFT_GUARDED_TEXT_FIELDS, evaluateDraftGuard, guardFunctionSql, parseDraftGuardSpec, parseGuardArray } from "@/lib/security/draft-guard";
import { createdTables, parsePolicies, readMigrations, stripSqlComments } from "@/lib/security/sql";

const migrations = readMigrations();
const secM5 = migrations.filter((m) => /_sec_m5_/.test(m.name));
const file = secM5.find((m) => m.name === "20261210030000_sec_m5_drafts_guard.sql");
const raw = file?.sql ?? "";
const sql = stripSqlComments(raw);
const fn = guardFunctionSql(raw);
const spec = parseDraftGuardSpec(raw);
const STATES = DraftState.options as readonly string[];

describe("sec M5 migration: the file", () => {
  it("is one file in the WS-SEC block 20261210030000-20261210039999", () => {
    expect(secM5.map((m) => m.name)).toEqual(["20261210030000_sec_m5_drafts_guard.sql"]);
    const ts = Number(secM5[0].name.slice(0, 14));
    expect(ts).toBeGreaterThanOrEqual(20261210030000);
    expect(ts).toBeLessThanOrEqual(20261210039999);
  });
  it("creates no table, never disables RLS, never grants to anon or public", () => {
    expect(createdTables(raw)).toEqual([]);
    expect(sql).not.toMatch(/disable\s+row\s+level\s+security/i);
    expect(sql).not.toMatch(/\bbypassrls\b/i);
    expect(sql.replace(/revoke[^;]*;/gi, "")).not.toMatch(/\bto\s+(anon|public)\b/i);
    expect(sql).not.toMatch(/\bgrant\b[^;]*\bto\b[^;]*\b(anon|public)\b/i);
  });
  it("sorts after the WS-BE and WS-AI M5 migrations it depends on (when those exist in the tree)", () => {
    for (const m of migrations.filter((x) => /_(be|ai)_m5_/.test(x.name))) expect(m.name < secM5[0].name, m.name).toBe(true);
  });
  it("is safe when the table is missing: grants and trigger sit behind to_regclass; no statement touches public.drafts outside the guarded blocks", () => {
    expect(sql).toMatch(/to_regclass\('public\.drafts'\) is not null/);
    const outside = sql.replace(/do\s+\$\$[\s\S]*?\$\$\s*;/gi, "").replace(/create or replace function private\.m5_check_drafts[\s\S]*?\$\$;/i, "");
    // the policy statements name the table by design (the M0 table exists); nothing else does
    expect(outside.replace(/drop policy if exists drafts_select_own_org on public\.drafts;/i, "").replace(/create policy drafts_select_own_org on public\.drafts[\s\S]*?;/i, "")).not.toMatch(/public\.drafts/);
  });
  it("is idempotent: create or replace, drop policy if exists, drop trigger if exists, REVOKE and GRANT only", () => {
    expect(sql).toMatch(/create or replace function private\.m5_check_drafts/i);
    expect(sql).toMatch(/drop policy if exists drafts_select_own_org on public\.drafts/i);
    expect(sql).toMatch(/drop trigger if exists drafts_m5_guard on public\.drafts/i);
    expect(sql).not.toMatch(/\bcreate\s+(table|index|type)\b/i);
  });
  it("dollar quotes are balanced and every foreach has its end loop (a cheap syntax sanity check; the SQL is not executed here)", () => {
    expect((sql.match(/\$\$/g) ?? []).length % 2).toBe(0);
    expect((fn.match(/\bforeach\b/gi) ?? []).length).toBe((fn.match(/\bend loop\b/gi) ?? []).length);
  });
  it("says in its header that it is not applied by WS-SEC and lists what is NOT checked in SQL", () => {
    expect(raw).toMatch(/NOT APPLIED by WS-SEC/);
    expect(raw).toMatch(/NOT checked here \(code only\)/);
    expect(raw).toMatch(/ASSUMPTIONS \(coordinator/);
  });
});

describe("drafts grants: users read, the server writes (ERR-CO-025)", () => {
  it("authenticated gets SELECT and nothing else; every other privilege is revoked first, anon too", () => {
    expect(sql).toMatch(/revoke all on public\.drafts from authenticated/i);
    expect(sql).toMatch(/revoke all on public\.drafts from anon/i);
    const toAuth = [...sql.matchAll(/grant\s+([^;]*?)\s+on\s+public\.drafts\s+to\s+authenticated/gi)].map((m) => m[1].trim().toLowerCase());
    expect(toAuth).toEqual(["select"]);
  });
  it("grants no column-level write to authenticated, so a column added later (evidence, approved_by, state) cannot be written through the Data API", () => {
    expect(sql).not.toMatch(/grant\s+(insert|update)\s*\(/i);
    expect(sql).not.toMatch(/grant\s+[^;]*\b(insert|update|delete|truncate|references|trigger|all)\b[^;]*\bto\s+authenticated/i);
  });
  it("the service role keeps select, insert, update and delete (the 12 month retention job deletes drafts, NFR-PRIV-2); no truncate, no references, no trigger", () => {
    expect(sql).toMatch(/revoke all on public\.drafts from service_role/i);
    expect(sql).toMatch(/grant select, insert, update, delete on public\.drafts to service_role/i);
    expect(sql).not.toMatch(/grant[^;]*\b(truncate|references|trigger)\b[^;]*service_role/i);
  });
});

describe("drafts policy: every role reads its own organization, nothing else", () => {
  const policies = secM5.flatMap((m) => parsePolicies(m.sql));
  it("exactly one policy: select, to authenticated, scoped by private.current_org_id(); no insert, update, delete or all policy", () => {
    expect(policies).toHaveLength(1);
    const p = policies[0];
    expect(p.name).toBe("drafts_select_own_org");
    expect(p.table).toBe("drafts");
    expect(p.command).toBe("select");
    expect(p.roles).toEqual(["authenticated"]);
    expect(p.using?.replace(/\s+/g, " ")).toBe("org_id = (select private.current_org_id())");
    expect(p.withCheck).toBeNull();
  });
  it("is not role specific: a Researcher reads the queue and a draft too (kickoff decision 10: view is open to all roles)", () => {
    expect(policies[0].statement).not.toMatch(/has_role|reviewer|researcher|admin/i);
  });
  it("no other migration gives users a write policy on drafts", () => {
    for (const m of migrations) {
      for (const p of parsePolicies(m.sql).filter((x) => x.table === "drafts")) {
        expect(p.command, `${m.name}: ${p.name}`).toBe("select");
      }
    }
  });
});

describe("guard trigger: shape", () => {
  it("is a SECURITY DEFINER trigger with a fixed search_path, executable by nobody but the owner, before insert or update, one row at a time", () => {
    expect(fn).not.toBe("");
    expect(fn).toMatch(/security definer/i);
    expect(fn).toMatch(/set search_path = ''/i);
    expect(sql).toMatch(/revoke all on function private\.m5_check_drafts\(\) from public, anon, authenticated/i);
    expect(sql).toMatch(/before insert or update on public\.drafts\s+for each row execute function private\.m5_check_drafts\(\)/i);
  });
  it("reads the row through to_jsonb(new) and to_jsonb(old), so it runs whatever the BE column set is", () => {
    expect(fn).toMatch(/to_jsonb\(new\)/i);
    expect(fn).not.toMatch(/\bnew\.\w+/i);
    expect(fn).not.toMatch(/\bold\.\w+/i);
  });
  it("every refusal is a check violation (23514) and every public table is named with its schema (search_path is empty)", () => {
    const raises = [...fn.matchAll(/raise exception/gi)].length;
    expect(raises).toBeGreaterThanOrEqual(12);
    expect([...fn.matchAll(/using errcode = '23514'/gi)].length).toBe(raises);
    const tables = [...fn.matchAll(/select 1\s+from\s+(\S+)/gi)].map((m) => m[1]);
    expect(tables.length).toBeGreaterThanOrEqual(4);
    for (const t of tables) expect(t, "unqualified table").toMatch(/^public\.(companies|memberships)$/);
  });
});

describe("(a) the state machine: the SQL table agrees with DRAFT_TRANSITIONS in lib/contracts/draft.ts", () => {
  it("v_moves holds exactly the contract's edges, no more and no fewer, none twice", () => {
    expect(spec.moves.length).toBeGreaterThan(0);
    expect(new Set(spec.moves).size).toBe(spec.moves.length);
    expect([...spec.moves].sort()).toEqual(contractMoveKeys());
  });
  it("every state named in v_moves is a real DraftState", () => {
    for (const k of spec.moves) {
      const [from, to] = k.split(">");
      expect(STATES, k).toContain(from);
      expect(STATES, k).toContain(to);
    }
  });
  it("for ALL 144 pairs of states: an UPDATE is allowed exactly when the state stays the same or the contract allows the move; SENT is always refused", () => {
    let checked = 0;
    for (const from of STATES) {
      for (const to of STATES) {
        const expected = to === "SENT" ? "SENT" : from === to || canDraftTransition(from as DraftState, to as DraftState) ? null : "MOVE";
        expect(evaluateDraftGuard(spec, { op: "UPDATE", from, to, textChanged: false }), `${from} -> ${to}`).toBe(expected);
        checked++;
      }
    }
    expect(checked).toBe(STATES.length * STATES.length);
  });
  it("the terminal states of the contract (REJECTED, VOIDED, EXPORTED, SENT) can go nowhere in SQL either, and APPROVED cannot go back to a draft without REVOKED", () => {
    for (const s of ["REJECTED", "VOIDED", "EXPORTED", "SENT"]) expect(spec.moves.filter((k) => k.startsWith(`${s}>`)), s).toEqual([]);
    expect(spec.moves).not.toContain("APPROVED>DRAFT_READY");
    expect(spec.moves).toContain("APPROVED>REVOKED");
    expect(spec.moves).toContain("REVOKED>DRAFT_READY");
  });
  it("an invalid draft has no way to ready: NEEDS_RESOLUTION and REGENERATING never lead to DRAFT_READY or APPROVED", () => {
    for (const s of ["NEEDS_RESOLUTION", "REGENERATING", "EDITED"]) {
      expect(spec.moves).not.toContain(`${s}>DRAFT_READY`);
      expect(spec.moves).not.toContain(`${s}>APPROVED`);
    }
    expect(spec.moves).not.toContain("VALIDATING>APPROVED");
    expect(spec.moves).not.toContain("GENERATING>DRAFT_READY");
  });
  it("the refusal message names states only, never draft text", () => {
    expect(fn).toMatch(/illegal draft state move from % to %', v_old_state, v_new_state/);
  });
});

describe("(c) SENT: nothing is sent by the product (F1 stays off, P1)", () => {
  it("no edge of the contract or of the SQL table leads to or leaves SENT", () => {
    for (const s of STATES) {
      expect(canDraftTransition(s as DraftState, "SENT"), `${s} -> SENT (contract)`).toBe(false);
      expect(spec.moves, `${s} -> SENT (sql)`).not.toContain(`${s}>SENT`);
    }
    expect(DRAFT_TRANSITIONS.SENT).toEqual([]);
    expect(spec.moves.filter((k) => k.includes("SENT"))).toEqual([]);
  });
  it("the first thing the trigger does with the new state is refuse SENT, on insert and on update, from every state", () => {
    expect(fn).toMatch(/if v_new_state = 'SENT' then\s+raise exception 'the state SENT is not reachable: the product sends nothing'/);
    expect(fn.indexOf("v_new_state = 'SENT'")).toBeLessThan(fn.indexOf("tg_op = 'INSERT' then"));
    for (const from of STATES) expect(evaluateDraftGuard(spec, { op: "UPDATE", from, to: "SENT" }), from).toBe("SENT");
    expect(evaluateDraftGuard(spec, { op: "INSERT", to: "SENT" })).toBe("SENT");
  });
});

describe("a new draft starts in a production state, never in a decision or an end state", () => {
  it("v_start is the production states only", () => {
    expect([...spec.start].sort()).toEqual(["DRAFT_READY", "EDITED", "GENERATING", "NEEDS_RESOLUTION", "REGENERATING", "VALIDATING"]);
  });
  it("an INSERT straight into APPROVED, EXPORTED, REJECTED, REVOKED, VOIDED or SENT is refused; the production states are allowed", () => {
    for (const to of ["APPROVED", "EXPORTED", "REJECTED", "REVOKED", "VOIDED", "SENT"]) expect(evaluateDraftGuard(spec, { op: "INSERT", to }), to).not.toBeNull();
    for (const to of ["GENERATING", "VALIDATING", "REGENERATING", "EDITED", "DRAFT_READY", "NEEDS_RESOLUTION"]) expect(evaluateDraftGuard(spec, { op: "INSERT", to }), to).toBeNull();
  });
  it("every state a row cannot start in is reached in the contract only by a move out of another state (so nothing is unreachable by accident), except SENT", () => {
    for (const s of STATES.filter((x) => !spec.start.includes(x) && x !== "SENT")) {
      const incoming = Object.entries(DRAFT_TRANSITIONS).filter(([, tos]) => tos.includes(s as DraftState));
      expect(incoming.length, s).toBeGreaterThan(0);
    }
  });
});

describe("(b) the approved text is exactly what was checked: subject, segments and evidence are fixed", () => {
  it("compares exactly subject, segments and evidence", () => {
    expect(fn).toMatch(/foreach v_field in array array\['subject', 'segments', 'evidence'\] loop/);
    expect([...DRAFT_GUARDED_TEXT_FIELDS]).toEqual(["subject", "segments", "evidence"]);
    // the text of the contract's draft is the subject and the segments; the evidence snapshot is the column of kickoff decision 7
    for (const k of Object.keys(DraftProposal.shape)) expect([...DRAFT_GUARDED_TEXT_FIELDS], k).toContain(k);
  });
  it("is fixed in APPROVED, EXPORTED and REJECTED (the brief), in the same statement that moves a draft into them, and after REVOKED, VOIDED and NEEDS_RESOLUTION", () => {
    expect([...spec.frozenInto].sort()).toEqual(["APPROVED", "EXPORTED", "REJECTED"]);
    for (const s of ["APPROVED", "EXPORTED", "REJECTED", "REVOKED", "VOIDED", "NEEDS_RESOLUTION", "SENT"]) expect(spec.frozenAfter, s).toContain(s);
    for (const s of ["GENERATING", "VALIDATING", "REGENERATING", "EDITED", "DRAFT_READY"]) expect(spec.frozenAfter, s).not.toContain(s);
  });
  it("a text change is refused in every state the brief names, on every move out of it and on every move into it, and in place", () => {
    for (const s of ["APPROVED", "EXPORTED", "REJECTED"]) {
      expect(evaluateDraftGuard(spec, { op: "UPDATE", from: s, to: s, textChanged: true }), `${s} in place`).toBe("TEXT_FROZEN");
      for (const to of STATES.filter((t) => canDraftTransition(s as DraftState, t as DraftState))) expect(evaluateDraftGuard(spec, { op: "UPDATE", from: s, to, textChanged: true }), `${s} -> ${to}`).toBe("TEXT_FROZEN");
      for (const from of STATES.filter((f) => canDraftTransition(f as DraftState, s as DraftState))) expect(evaluateDraftGuard(spec, { op: "UPDATE", from, to: s, textChanged: true }), `${from} -> ${s}`).toBe("TEXT_FROZEN");
    }
  });
  it("the approving statement itself cannot swap the text: DRAFT_READY -> APPROVED with a changed subject, segments or evidence is refused", () => {
    expect(evaluateDraftGuard(spec, { op: "UPDATE", from: "DRAFT_READY", to: "APPROVED", textChanged: true })).toBe("TEXT_FROZEN");
    expect(evaluateDraftGuard(spec, { op: "UPDATE", from: "DRAFT_READY", to: "APPROVED", textChanged: false })).toBeNull();
  });
  it("revoking cannot be used to rewrite an approved draft and put it back as ready: REVOKED -> DRAFT_READY keeps the text", () => {
    expect(evaluateDraftGuard(spec, { op: "UPDATE", from: "APPROVED", to: "REVOKED", textChanged: true })).toBe("TEXT_FROZEN");
    expect(evaluateDraftGuard(spec, { op: "UPDATE", from: "REVOKED", to: "DRAFT_READY", textChanged: true })).toBe("TEXT_FROZEN");
    expect(evaluateDraftGuard(spec, { op: "UPDATE", from: "REVOKED", to: "DRAFT_READY", textChanged: false })).toBeNull();
  });
  it("while a draft is still being produced the text may change (generation, regeneration), including in the statement that makes it ready", () => {
    for (const [from, to] of [["GENERATING", "GENERATING"], ["GENERATING", "VALIDATING"], ["VALIDATING", "DRAFT_READY"], ["VALIDATING", "REGENERATING"], ["REGENERATING", "GENERATING"], ["VALIDATING", "NEEDS_RESOLUTION"]]) {
      expect(evaluateDraftGuard(spec, { op: "UPDATE", from, to, textChanged: true }), `${from} -> ${to}`).toBeNull();
    }
  });
  it("compares jsonb values (not text), so the order of keys never matters; an absent evidence column is null on both sides", () => {
    expect(fn).toMatch(/v_row -> v_field is distinct from v_old -> v_field/);
    expect(fn).not.toMatch(/v_row ->> v_field/);
  });
  it("the refusal names the column and the states, never the text", () => {
    expect(fn).toMatch(/raise exception 'the % of a draft cannot change in state % \(an edit makes a new version\)', v_field, v_old_state/);
  });
});

describe("the approval record, who may approve, and the consent record for Germany", () => {
  it("an APPROVED or EXPORTED draft always records who approved it and when (FR-LOG-3)", () => {
    expect(fn).toMatch(/v_new_state in \('APPROVED', 'EXPORTED'\) and \(v_row ->> 'approved_by' is null or v_row ->> 'approved_at' is null\)/);
  });
  it("entering APPROVED needs an ACTIVE member of the draft's OWN organization who holds reviewer or admin (P7, AC27, kickoff decision 10: Admin counts as every role)", () => {
    expect(fn).toMatch(/v_new_state = 'APPROVED' and v_old_state is distinct from 'APPROVED'/);
    expect(fn).toMatch(/m\.org_id::text = v_row ->> 'org_id' and m\.user_id::text = v_row ->> 'approved_by'/);
    expect(fn).toMatch(/m\.status = 'active' and m\.roles && array\['reviewer', 'admin'\]/);
  });
  it("only roles that may approve appear: the researcher role is nowhere in the guard, and reviewer and admin are real roles", () => {
    expect(fn).not.toMatch(/researcher/i);
    for (const r of ["reviewer", "admin"]) expect(Role.options as readonly string[], r).toContain(r);
  });
  it("self-approval is not blocked in SQL (F8: a Reviewer may approve a draft they requested; the audit row says self_approved), so no comparison of requested_by and approved_by exists", () => {
    expect(fn).not.toMatch(/requested_by[^;]*approved_by|approved_by[^;]*requested_by/);
  });
  it("a draft for a company in Germany needs consent_confirmed_by AND consent_confirmed_at before it is approved (F5, AC28)", () => {
    expect(fn).toMatch(/upper\(btrim\(c\.country::text\)\) = 'DE'/);
    expect(fn).toMatch(/v_row ->> 'consent_confirmed_by' is null or v_row ->> 'consent_confirmed_at' is null/);
    expect(fn.indexOf("'DE'")).toBeGreaterThan(fn.indexOf("only an active reviewer or admin"));
  });
  it("a non-German company needs no consent record in SQL (the rule is conditional on the country)", () => {
    expect(fn).toMatch(/if exists \(\s*select 1 from public\.companies c\s+where c\.id::text = v_row ->> 'company_id' and upper\(btrim\(c\.country::text\)\) = 'DE'\s*\) and \(/);
  });
});

describe("a REJECTED draft has a reason; a DRAFT_READY draft has a passed validator result", () => {
  it("the reason is at least as long as the contract's RejectDraftInput (3 characters after trimming)", () => {
    const m = /length\(btrim\(coalesce\(v_row ->> 'rejection_reason', ''\)\)\) < (\d+)/.exec(fn);
    expect(m, "reason bound").not.toBeNull();
    const n = Number(m![1]);
    expect(RejectDraftInput.safeParse({ reason: "x".repeat(n) }).success).toBe(true);
    expect(RejectDraftInput.safeParse({ reason: "x".repeat(n - 1) }).success).toBe(false);
  });
  it("a draft is ready only when validator_result.passed is the JSON value true (AC25: never shown as ready after a failed check)", () => {
    expect(fn).toMatch(/v_new_state = 'DRAFT_READY' and v_row -> 'validator_result' -> 'passed' is distinct from 'true'::jsonb/);
  });
});

describe("a new draft belongs to its own organization", () => {
  it("the company must belong to the same organization, and the requester (when recorded) must be an active member of it (NFR-SEC-1, P8)", () => {
    expect(fn).toMatch(/c\.id::text = v_row ->> 'company_id' and c\.org_id::text = v_row ->> 'org_id'/);
    expect(fn).toMatch(/v_row ->> 'requested_by' is not null and not exists/);
    expect(fn).toMatch(/m\.user_id::text = v_row ->> 'requested_by' and m\.status = 'active'/);
  });
  it("id, org_id, company_id, version and created_at never change on update; requested_by never changes once set (the self-approval log depends on it)", () => {
    expect(parseGuardArray("x constant text[] := array['id', 'org_id'];", "x")).toEqual(["id", "org_id"]);
    expect(fn).toMatch(/foreach v_field in array array\['id', 'org_id', 'company_id', 'version', 'created_at'\] loop/);
    expect(fn).toMatch(/v_old ->> 'requested_by' is not null and v_row -> 'requested_by' is distinct from v_old -> 'requested_by'/);
  });
});

describe("no draft text in the database's own errors (FR-LOG-5, NFR-SEC-1)", () => {
  it("every raise exception message is a fixed sentence; its only arguments are the state names and the column name", () => {
    const stmts = [...fn.matchAll(/raise exception\s+'((?:[^']|'')*)'\s*(?:,\s*([^;]*?))?\s*using errcode/gi)];
    expect(stmts.length).toBeGreaterThanOrEqual(12);
    for (const [, message, args] of stmts) {
      for (const a of (args ?? "").split(",").map((s) => s.trim()).filter(Boolean)) expect(a, message).toMatch(/^v_(field|new_state|old_state)$/);
      expect(message).not.toMatch(/subject|segments text|quote|snippet|claim/i);
    }
  });
  it("the function never selects or returns text columns into a variable that a message could print", () => {
    expect(fn).not.toMatch(/v_row ->> 'subject'|v_row ->> 'segments'|v_row ->> 'evidence'|v_old ->> 'subject'/);
  });
});

describe("rls-matrix.md documents the M5 drafts policy and guard", () => {
  const matrix = readFileSync(join(process.cwd(), "project-docs", "security", "rls-matrix.md"), "utf8");
  it("names the migration, the policy, the guard function and the rules", () => {
    expect(matrix).toContain("20261210030000_sec_m5_drafts_guard.sql");
    expect(matrix).toContain("drafts_select_own_org");
    expect(matrix).toContain("private.m5_check_drafts()");
    expect(matrix).toMatch(/SENT/);
  });
});
