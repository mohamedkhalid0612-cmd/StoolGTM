/**
 * Spec reader and reference evaluator for the M5 drafts guard trigger (WS-SEC M5; supabase/migrations/20261210030000_sec_m5_drafts_guard.sql).
 *
 * The trigger keeps its state table and its lists as constant text arrays at the top of `private.m5_check_drafts()`. This module reads them back
 * out of the migration text and runs the state and text rules over them, so a test can prove for EVERY pair of states that the database agrees
 * with `DRAFT_TRANSITIONS` in lib/contracts/draft.ts (the contract), without a database. It is NOT run by the product: the product's state machine is
 * lib/domain/draft-states.ts (WS-BE). This is only the offline proof that the SQL data and the contract say the same thing.
 * Honest limit: it evaluates the state, start and text rules only. The approver, consent, reason and validator-result rules are plain SQL conditions
 * and are checked by their text in tests/security/sql-policies-m5.test.ts and by the live test tests/security/rls-m5.test.ts.
 */
import { DRAFT_TRANSITIONS } from "@/lib/contracts/draft";
import { stripSqlComments } from "./sql";

/** The text columns the guard fixes once a draft has left production. */
export const DRAFT_GUARDED_TEXT_FIELDS = ["subject", "segments", "evidence"] as const;

export interface DraftGuardSpec {
  /** 'FROM>TO', one per allowed edge. */
  moves: string[];
  /** States a new row may start in. */
  start: string[];
  /** The text is fixed when the OLD state is one of these. */
  frozenAfter: string[];
  /** The text is fixed in the same statement that moves a draft INTO one of these. */
  frozenInto: string[];
}

/** The guard function's own text (comments stripped) out of a migration file, or "" when it is not there. */
export function guardFunctionSql(migrationSql: string): string {
  return /create or replace function private\.m5_check_drafts[\s\S]*?\$\$;/i.exec(stripSqlComments(migrationSql))?.[0] ?? "";
}

/** The items of `name constant text[] := array[ ... ];` inside the guard function; null when the array is missing. */
export function parseGuardArray(fnSql: string, name: string): string[] | null {
  const m = new RegExp(`${name}\\s+constant\\s+text\\[\\]\\s*:=\\s*array\\[([\\s\\S]*?)\\]\\s*;`, "i").exec(fnSql);
  if (!m) return null;
  return [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
}

export function parseDraftGuardSpec(migrationSql: string): DraftGuardSpec {
  const fn = guardFunctionSql(migrationSql);
  const get = (n: string) => parseGuardArray(fn, n) ?? [];
  return { moves: get("v_moves"), start: get("v_start"), frozenAfter: get("v_frozen_after"), frozenInto: get("v_frozen_into") };
}

/** Every edge of the contract's transition table as 'FROM>TO', sorted. */
export function contractMoveKeys(): string[] {
  return Object.entries(DRAFT_TRANSITIONS)
    .flatMap(([from, tos]) => tos.map((to) => `${from}>${to}`))
    .sort();
}

export type DraftGuardRefusal = "SENT" | "START" | "MOVE" | "TEXT_FROZEN";

export interface DraftWrite {
  op: "INSERT" | "UPDATE";
  /** The state before the write (UPDATE only). */
  from?: string;
  /** The state after the write. */
  to: string;
  /** True when subject, segments or evidence differ from the old row (UPDATE only). */
  textChanged?: boolean;
}

/** The state and text rules of the trigger, in the order the SQL applies them. Returns the first refusal, or null when the write is allowed. */
export function evaluateDraftGuard(spec: DraftGuardSpec, w: DraftWrite): DraftGuardRefusal | null {
  if (w.to === "SENT") return "SENT";
  if (w.op === "INSERT") return spec.start.includes(w.to) ? null : "START";
  const from = w.from ?? "";
  if (from !== w.to && !spec.moves.includes(`${from}>${w.to}`)) return "MOVE";
  if ((spec.frozenAfter.includes(from) || spec.frozenInto.includes(w.to)) && w.textChanged) return "TEXT_FROZEN";
  return null;
}
