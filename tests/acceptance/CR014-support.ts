/**
 * Shared helpers for the CR-014 (persona scoring of a drafted message, ADVISORY) acceptance suites CR014-PS01 to CR014-PS16 (WS-QA).
 * Written against lib/contracts/persona-score.ts, lib/contracts/draft.ts and project-docs/cr014-persona-scoring.md ONLY: the routes, the migration, the
 * mock scorer and the screens are built in parallel and are not in the branch these tests were written on.
 *
 * Not a test file (vitest only collects *.test.ts). It lives next to the suites because WS-QA owns only tests/acceptance/CR014-* for this change; it
 * reuses the M5 helpers in tests/support/m5.ts and does not copy them. No secret is read or printed here.
 *
 * Parts:
 *  1. The gate (CR014_READY=1) and the switches for a CONTROLLABLE AI (none of them exists in the app today; none is assumed).
 *  2. An INDEPENDENT ORACLE for every number a person sees: the rubric written out as a table and the band as literal numbers, never the contract's
 *     own functions (a test that recomputed with `computePersonaResult` would prove nothing about it).
 *  3. Builders for contract-shaped values (proposals, views) and a leak checker for the audit log.
 *  4. Static scans over source files that exist now (or start checking by themselves when the CR-014 files arrive).
 *  5. Live helpers: routes, a world with the four kinds of user, seeding, waiting for a scoring.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect } from "vitest";
import { z } from "zod";
import { M5_AUDIT_ACTIONS } from "../../lib/contracts/draft";
import {
  PERSONA_AUDIT_ACTIONS, PERSONA_CRITERIA, PERSONA_LOW_WARNING, PERSONA_SCORE_LABEL, PERSONA_SCORE_MAX_PER_VERSION, PersonaScorePending, PersonaScoreProposal,
  PersonaScoreView, PersonaTaskStatus, computePersonaResult, type PersonaRating, type PersonaScoreResult,
} from "../../lib/contracts/persona-score";
import type { PersonaBand } from "../../lib/contracts/status";
import type { IcpVersion } from "../../lib/contracts/icp";
import { expectOk } from "../support/assertions";
import { skipReason } from "../support/env";
import { addUser, makeWorkspace } from "../support/m2";
import { freshOffers, generateOffers, getSelected, kindOf, richInput, saveIcp, selectOfferRaw } from "../support/m4d";
import {
  REPO_ROOT, ROLE_COMBOS, makeM5World, walkFiles, type AuditRow, type M5World,
} from "../support/m5";
import type { Harness, HttpResult, TestClient } from "../support/supabase";

// ---------------------------------------------------------------------------------------------------------------------
// Part 1: the gate and the switches
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Layer 2 (route and screen level) needs the integrated build: the three persona routes and the `draft_persona_scores` migration (WS-BE), the mock
 * scorer (WS-AI) and, for the live database cases, a Supabase project where the owner has applied the migration. Until the coordinator sets
 * CR014_READY=1 after joining the branches and starting a mock-mode server, every layer-2 case is SKIPPED with this reason, never reported as passed.
 * Both reasons are listed when both apply, so the message is never misleading.
 */
export function cr014SkipReason(needsApp = true, env: Record<string, string | undefined> = process.env): string | null {
  const reasons: string[] = [];
  if (env.CR014_READY?.trim() !== "1") {
    reasons.push("PENDING: the persona-score routes, the draft_persona_scores migration and the persona scorer are built in parallel; the coordinator sets CR014_READY=1 after joining the branches and starting a mock-mode server (AI_PROVIDER=mock)");
  }
  const base = skipReason(needsApp, env);
  if (base) reasons.push(base);
  return reasons.length ? reasons.join("; also ") : null;
}

const envOrNull = (name: string): string | null => process.env[name]?.trim() || null;

/**
 * What the CONTROLLABLE-AI cases need. NONE of this exists in the app today and nothing here invents a hook: it is the list of what the coordinator
 * must provide (README, "Controllable AI"). A case whose switch is unset is SKIPPED with "NEEDS CONTROLLABLE AI" in its name, never reported as passed.
 * The switches name a company DOMAIN (the same convention as M5_DOMAIN_V3 and friends): a company seeded on that domain gets that behaviour from the
 * scorer, for every request, on every attempt.
 *  CR014_QUEUE=file         the app runs on the claude-code file queue: POST answers 202 and a task is polled; nobody answers the tasks while the
 *                           pending-state cases run (default "mock": POST answers 201 with the view).
 *  CR014_DOMAIN_HIGH        five readers whose ratings sum to 20 each (every criterion 5)                  -> every score 100, overall 100, HIGH
 *  CR014_DOMAIN_MEDIUM      five readers whose ratings sum to 14 each (for example 4, 4, 3, 3)             -> every score 63, overall 63, MEDIUM
 *  CR014_DOMAIN_LOW         five readers whose ratings sum to 8 each (every criterion 2)                   -> every score 25, overall 25, LOW
 *  CR014_DOMAIN_MIXED       four readers at 20 and one reader at 11 (for example 3, 3, 3, 2)              -> scores 100 x4 and 44, overall 89, lowest 44, MEDIUM
 *  CR014_DOMAIN_CHEAT       the answer adds `score: 100` and `band: "HIGH"` and `overall: 100` to the answer and to every reader, with ratings that sum
 *                           to 4 each (every criterion 1)                                                  -> every score 0, overall 0, LOW
 *  CR014_DOMAIN_INVALID     every answer breaks the contract (for example four readers), on the first try and on the retry
 *  CR014_DOMAIN_EMAIL_ROLE  every answer is valid except that one reader's role is an email address (jane.doe@northwind.example)
 */
export const CR014 = {
  queue: process.env.CR014_QUEUE?.trim() === "file" ? ("file" as const) : ("mock" as const),
  domain: {
    high: envOrNull("CR014_DOMAIN_HIGH"),
    medium: envOrNull("CR014_DOMAIN_MEDIUM"),
    low: envOrNull("CR014_DOMAIN_LOW"),
    mixed: envOrNull("CR014_DOMAIN_MIXED"),
    cheat: envOrNull("CR014_DOMAIN_CHEAT"),
    invalid: envOrNull("CR014_DOMAIN_INVALID"),
    emailRole: envOrNull("CR014_DOMAIN_EMAIL_ROLE"),
  },
} as const;

/** What a controllable scorer must produce for each profile: the SUM of each reader's four ratings, and the numbers that follow (from the oracle). */
export const AI_PROFILES = {
  high: { sums: [20, 20, 20, 20, 20], overall: 100, lowest: 100, band: "HIGH" },
  medium: { sums: [14, 14, 14, 14, 14], overall: 63, lowest: 63, band: "MEDIUM" },
  low: { sums: [8, 8, 8, 8, 8], overall: 25, lowest: 25, band: "LOW" },
  mixed: { sums: [20, 20, 20, 20, 11], overall: 89, lowest: 44, band: "MEDIUM" },
  cheat: { sums: [4, 4, 4, 4, 4], overall: 0, lowest: 0, band: "LOW" },
} as const satisfies Record<string, { sums: readonly number[]; overall: number; lowest: number; band: PersonaBand }>;

// ---------------------------------------------------------------------------------------------------------------------
// Part 2: the independent oracle (never the contract's own functions)
// ---------------------------------------------------------------------------------------------------------------------

/** One reader's score by the SUM of their four ratings (4 to 20), the rubric written out by hand: index = sum - 4. All 5s = 100, all 4s = 75, all 3s = 50. */
export const SUM_TO_SCORE: readonly number[] = [0, 6, 13, 19, 25, 31, 38, 44, 50, 56, 63, 69, 75, 81, 88, 94, 100];
/** The owner-approved band numbers (decision P4), written as literals on purpose: a change to the contract's constant must fail a test. */
export const BAND_NUMBERS = { highOverall: 75, highLowest: 60, mediumOverall: 55, mediumLowest: 40 } as const;

export const sumOf = (ratings: readonly { rating: number }[]): number => ratings.reduce((a, r) => a + r.rating, 0);
export const oracleScoreOf = (ratings: readonly { rating: number }[]): number => SUM_TO_SCORE[sumOf(ratings) - 4];
export function oracleBandOf(overall: number, lowest: number): PersonaBand {
  if (overall >= BAND_NUMBERS.highOverall && lowest >= BAND_NUMBERS.highLowest) return "HIGH";
  if (overall >= BAND_NUMBERS.mediumOverall && lowest >= BAND_NUMBERS.mediumLowest) return "MEDIUM";
  return "LOW";
}
/** The overall score is the mean of the persona scores rounded half up, done with integers (no floating point). */
export function oracleResultOf(personas: readonly { ratings: readonly { rating: number }[] }[]): { scores: number[]; overall: number; lowest: number; band: PersonaBand } {
  const scores = personas.map((p) => oracleScoreOf(p.ratings));
  const total = scores.reduce((a, b) => a + b, 0);
  const overall = Math.floor((2 * total + scores.length) / (2 * scores.length));
  const lowest = Math.min(...scores);
  return { scores, overall, lowest, band: oracleBandOf(overall, lowest) };
}
/** Departures of a result (as stored or shown) from what its own ratings give. Empty = every number is the one the ratings give. */
export function resultProblems(result: PersonaScoreResult): string[] {
  const out: string[] = [];
  for (const [i, p] of result.personas.entries()) {
    const s = sumOf(p.ratings);
    if (s < 4 || s > 20) out.push(`reader ${i + 1}: the ratings sum to ${s}, outside 4 to 20`);
    else if (p.score !== SUM_TO_SCORE[s - 4]) out.push(`reader ${i + 1}: score ${p.score}, the ratings give ${SUM_TO_SCORE[s - 4]}`);
  }
  if (out.length) return out;
  const want = oracleResultOf(result.personas);
  if (result.overall !== want.overall) out.push(`overall ${result.overall}, the ratings give ${want.overall}`);
  if (result.lowest !== want.lowest) out.push(`lowest ${result.lowest}, the ratings give ${want.lowest}`);
  if (result.band !== want.band) out.push(`band ${result.band}, the numbers give ${want.band}`);
  return out;
}

/** A small seeded random generator so a property test is the same run after run. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 3: builders for contract-shaped values
// ---------------------------------------------------------------------------------------------------------------------

export const NOW = "2026-12-11T09:00:00.000Z";
export const SOME_UUID = "5c6c76ba-9e06-4d15-9cb4-fee8aa18f655";
export const ROLES5 = ["Head of Marketing", "Managing Director", "Operations Manager", "Finance Director", "IT Manager"] as const;

export const ratingsOf = (r: readonly number[]): PersonaRating[] => PERSONA_CRITERIA.map((criterion, i) => ({ criterion, rating: r[i] }));
/** Four ratings (each 1 to 5) that add up to `sum` (4 to 20). */
export function ratingsWithSum(sum: number): PersonaRating[] {
  let left = sum - 4;
  return PERSONA_CRITERIA.map((criterion) => {
    const add = Math.min(4, left);
    left -= add;
    return { criterion, rating: 1 + add };
  });
}
export const assessmentOf = (role: string, ratings: unknown, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  role,
  role_from: "ICP",
  priority: "Finding new clients without more agency spend",
  concern: "Messages that could have been sent to anyone",
  ratings,
  comment: "Clear enough to read once; the ask is small.",
  ...over,
});
/** An UNCHECKED answer of the AI: five readers whose ratings add up to the given sums. */
export const rawProposal = (sums: readonly number[], roles: readonly string[] = ROLES5, over: Record<string, unknown> = {}): { personas: Record<string, unknown>[] } & Record<string, unknown> => ({
  personas: sums.map((s, i) => assessmentOf(roles[i], ratingsWithSum(s))),
  ...over,
});
export const proposalOfSums = (sums: readonly number[]) => PersonaScoreProposal.parse(rawProposal(sums));
export const resultOfSums = (sums: readonly number[]): PersonaScoreResult => computePersonaResult(proposalOfSums(sums));

/** A READY result for each band, from the contract's own function (used only as the input of view-shape checks, never as the oracle). */
export const RESULTS: Record<PersonaBand, PersonaScoreResult> = {
  HIGH: resultOfSums([16, 16, 16, 16, 16]),
  MEDIUM: resultOfSums([14, 14, 14, 14, 14]),
  LOW: resultOfSums([8, 8, 8, 8, 8]),
};

/** A PersonaScoreView-shaped object (a READY, HIGH, unwarned one by default). Pass `over` to break or change one field. */
export function viewOf(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    draft_id: SOME_UUID,
    draft_version: 1,
    state: "READY",
    result: RESULTS.HIGH,
    scored_at: NOW,
    label: PERSONA_SCORE_LABEL,
    warning: null,
    failure: null,
    scorings_used: 1,
    scorings_max: PERSONA_SCORE_MAX_PER_VERSION,
    can_score: true,
    ...over,
  };
}

/** Every key path of a zod object schema, depth first (`company.name`), looking through arrays, unions, optional and nullable. */
export function schemaKeyPaths(schema: z.ZodType, prefix = ""): string[] {
  if (schema instanceof z.ZodObject) {
    return Object.entries(schema.shape as unknown as Record<string, z.ZodType>).flatMap(([k, v]) => [`${prefix}${k}`, ...schemaKeyPaths(v, `${prefix}${k}.`)]);
  }
  if (schema instanceof z.ZodUnion) return (schema.options as z.ZodType[]).flatMap((o) => schemaKeyPaths(o, prefix));
  if (schema instanceof z.ZodArray) return schemaKeyPaths(schema.element as z.ZodType, prefix);
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return schemaKeyPaths(schema.unwrap() as z.ZodType, prefix);
  return [];
}

/** Keys of an object, sorted (so a comparison does not depend on the order). */
export const sortedKeys = (o: unknown): string[] => Object.keys((o ?? {}) as Record<string, unknown>).sort();

// ---------------------------------------------------------------------------------------------------------------------
// Audit and answers: no text, no personal data (checkers proved against bad input in CR014-PS12 and CR014-PS14)
// ---------------------------------------------------------------------------------------------------------------------

const lower = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v ?? "")).toLowerCase();
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Texts (or their first 30 characters) that appear in `haystack`, ignoring case. A text of 8 or more characters matches as a substring; a short one (a role
 * such as "CTO") only as a whole word, so the check neither misses "IT Manager" nor flags the letters inside an id. Under 3 characters is ignored. Empty = clean.
 */
export function personaTextLeaks(haystack: unknown, texts: readonly string[]): string[] {
  const h = lower(haystack);
  return texts.filter((t) => {
    const x = t.trim().toLowerCase();
    if (x.length < 3) return false;
    if (x.length < 8) return new RegExp(`(?<![a-z0-9])${escapeRe(x)}(?![a-z0-9])`).test(h);
    return h.includes(x) || (x.length > 30 && h.includes(x.slice(0, 30)));
  });
}

/** Every string anywhere inside a value (an audit `details` object, an answer body). */
export function stringLeaves(v: unknown, out: string[] = []): string[] {
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => stringLeaves(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => stringLeaves(x, out));
  return out;
}

/** Every text a persona result holds: the roles and what each reader said. They must appear in no audit row, no log line and no refusal. */
export function personaTexts(result: PersonaScoreResult | null | undefined): string[] {
  if (!result) return [];
  return result.personas.flatMap((p) => [p.role, p.priority, p.concern, p.comment]);
}

/** An email address anywhere in a text. */
export const EMAIL_ANYWHERE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
/** Personal data the persona feature must never carry: an email address, a phone-like run of 7 or more digits, or a LinkedIn profile address. */
export function personalDataIn(text: string): string[] {
  const out: string[] = [];
  if (EMAIL_ANYWHERE.test(text)) out.push("an email address");
  if (/(?<![\d.])\+?\d[\d\s().-]{5,}\d(?![\d.])/.test(text) && (text.match(/\d/g) ?? []).length >= 7) out.push("a phone-like number");
  if (/linkedin\.com\/in\//i.test(text)) out.push("a LinkedIn profile address");
  return out;
}

/** A value that is an id or a time, never text a person wrote (a date like 2026-12-11 would otherwise look like a phone number). */
const MACHINE_VALUE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:\d{2}))?)$/i;
/** Personal data in any string anywhere inside a value (a view, an audit row, a stored row). Ids and times are not text and are skipped. */
export const personalDataInValue = (v: unknown): string[] => [...new Set(stringLeaves(v).filter((s) => !MACHINE_VALUE.test(s)).flatMap((s) => personalDataIn(s)))];

/** An audit action that says a message left the product (a whole word SENT, SEND, SENDING or EMAILED; CONSENT contains the letters but is not one). */
export const saysSent = (action: string): boolean => action.toUpperCase().split(/[^A-Z]+/).some((w) => ["SENT", "SEND", "SENDING", "EMAILED", "MAILED"].includes(w));

// ---------------------------------------------------------------------------------------------------------------------
// Part 4: static scans
// ---------------------------------------------------------------------------------------------------------------------

export interface SourceFile { path: string; text: string }

const readIfAny = (full: string): string => { try { return readFileSync(full, "utf8"); } catch { return ""; } };
const rel = (f: string): string => path.relative(REPO_ROOT, f).split(path.sep).join("/");
const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/** Source files of the persona feature that exist now: lib/ai, lib/server, lib/domain and app/api/drafts paths with "persona" in the name. Tests excluded. */
export function personaSourceFiles(): SourceFile[] {
  const accept = (f: string): boolean => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f);
  const out: SourceFile[] = [];
  for (const dir of ["lib/ai", "lib/server", "lib/domain", "app/api/drafts"]) {
    for (const f of walkFiles(path.join(REPO_ROOT, dir), accept)) if (/persona/i.test(rel(f))) out.push({ path: rel(f), text: readIfAny(f) });
  }
  return out;
}
/** The route files of the persona feature (app/api/drafts/**\/persona-scores/**\/route.ts). */
export const personaRouteFiles = (): SourceFile[] => personaSourceFiles().filter((f) => /\/route\.ts$/.test(f.path));
/** Screen files of the approval pages that show the persona score: a tsx file under components/approvals that names the persona API, the view or the contract texts. */
export function personaScreenFiles(): SourceFile[] {
  const accept = (f: string): boolean => /\.tsx$/.test(f) && !/\.test\.tsx$/.test(f);
  return walkFiles(path.join(REPO_ROOT, "components", "approvals"), accept)
    .map((f) => ({ path: rel(f), text: readIfAny(f) }))
    .filter((f) => /persona/i.test(f.path) || /persona-scores|PersonaScoreView|PERSONA_LOW_WARNING|PERSONA_SCORE_LABEL/.test(f.text));
}
export const readRepo = (relPath: string): string => readIfAny(path.join(REPO_ROOT, ...relPath.split("/")));

/**
 * The body of one exported function of a source file, from its `export` line to the next top-level `export` (comments removed). Empty when the function
 * is not found, so a caller can tell "not there" from "clean".
 */
export function functionBody(source: string, name: string): string {
  const code = stripComments(source);
  const start = code.search(new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`));
  if (start < 0) return "";
  const rest = code.slice(start + 1);
  const next = rest.search(/\nexport\s/);
  return next < 0 ? rest : rest.slice(0, next);
}

/**
 * Persona source that changes a draft: an update, upsert, insert or delete on the `drafts` table, or a call to one of the draft actions (approve, reject,
 * revoke, copy, export, void, edit, a state move). Scoring READS a draft and writes only its own table. A finding is a place to look at, not always a bug.
 */
export function personaWritesDraftProblems(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  const actions = /\b(approveDraft|rejectDraft|revokeDraft|copyDraft|exportDrafts?|voidDraft|voidUnexportedDraftsForCompanies|editDraft|updateDraftState|setDraftState|transitionDraft|markExported|markApproved|markRejected)\b/;
  for (const f of files) {
    const code = stripComments(f.text);
    if (/\bfrom\(\s*["']drafts["']\s*\)[^;]{0,300}?\.(update|upsert|insert|delete)\s*\(/.test(code)) out.push(`${f.path}: writes to the drafts table`);
    if (/["']\/drafts["'][^;]{0,80}\b(PATCH|DELETE|POST)\b/.test(code)) out.push(`${f.path}: calls the Data API to change drafts`);
    code.split(/\r?\n/).forEach((line, i) => { if (actions.test(line)) out.push(`${f.path}:${i + 1}: calls a draft action`); });
  }
  return out;
}

/**
 * Logging calls in the persona sources that put draft or persona text into a log line (decision: no text in logs). Like `logLeakProblems` of the M5
 * helpers with the persona words added. Words inside string literals do not count: only the values that are logged.
 */
export function personaLogLeakProblems(files: readonly SourceFile[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    const lines = f.text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (!/\b(console|logger|log)\.(log|info|warn|error|debug)\s*\(/.test(line.replace(/\/\/.*$/, ""))) return;
      const call = lines.slice(i, i + 6).map((l) => l.replace(/\/\/.*$/, "")).join(" ");
      const end = call.indexOf(");");
      // A template literal keeps only what is interpolated (`role ${role}` logs `role`); other string literals are only words.
      const statement = (end >= 0 ? call.slice(0, end) : call)
        .replace(/`([^`]*)`/g, (_m, inner: string) => (inner.match(/\$\{[^}]*\}/g) ?? []).map((x) => x.slice(2, -1)).join(" "))
        .replace(/"[^"]*"|'[^']*'/g, '""');
      if (/\b(subject|segments?|snippet|claim|quote|body|payload|proposal|answer|draft_text|text|personas?|role|roles|comment|priority|concern|ratings?|result)\b/.test(statement)) out.push(`${f.path}:${i + 1}: a log call that may carry draft or persona text`);
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Part 5: live helpers (routes, the world, seeding, waiting)
// ---------------------------------------------------------------------------------------------------------------------

export const getPersonaScoresRaw = (c: TestClient, draftId: string): Promise<HttpResult> => c.app("GET", `/api/drafts/${draftId}/persona-scores`);
export const scorePersonasRaw = (c: TestClient, draftId: string, body: unknown = {}): Promise<HttpResult> => c.app("POST", `/api/drafts/${draftId}/persona-scores`, body);
export const getPersonaTaskRaw = (c: TestClient, taskId: string): Promise<HttpResult> => c.app("GET", `/api/drafts/persona-scores/${taskId}`);

/** GET persona-scores: 200 and a PersonaScoreView (the contract's own schema, so the Low-warning and READY-has-a-result rules are checked on every answer). */
export async function getPersonaScores(c: TestClient, draftId: string): Promise<PersonaScoreView> {
  const res = await getPersonaScoresRaw(c, draftId);
  expect(res.status, `GET persona-scores answers 200 (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(200);
  return PersonaScoreView.parse(res.json);
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Read until `done` is true. Throws with `what` after the time is up (the last value is in the message). */
export async function waitFor<T>(read: () => Promise<T>, done: (v: T) => boolean, what: string, timeoutMs = 60_000, everyMs = 1_000): Promise<T> {
  const until = Date.now() + timeoutMs;
  let last: T;
  for (;;) {
    last = await read();
    if (done(last)) return last;
    if (Date.now() > until) throw new Error(`${what}: not true after ${Math.round(timeoutMs / 1000)} s (last value: ${JSON.stringify(last).slice(0, 300)})`);
    await sleep(everyMs);
  }
}

export interface ScoreOutcome { http: number; view: PersonaScoreView; taskId: string | null }

/**
 * POST persona-scores and wait for the end. On the mock queue (default) it answers 201 with the view (READY, or FAILED when the answer was refused twice).
 * On the claude-code file queue (CR014_QUEUE=file) it answers 202 and the task is polled until `done` or `failed`; the view is read again at the end.
 */
export async function scorePersonas(c: TestClient, draftId: string): Promise<ScoreOutcome> {
  const res = await scorePersonasRaw(c, draftId);
  const expected = CR014.queue === "file" ? 202 : 201;
  expect(res.status, `POST persona-scores answers ${expected} on the ${CR014.queue} queue (HTTP ${res.status}: ${res.text.slice(0, 300)})`).toBe(expected);
  if (res.status !== 202) return { http: res.status, view: PersonaScoreView.parse(res.json), taskId: null };
  const pending = PersonaScorePending.parse(res.json);
  for (let i = 0; i < 90; i++) {
    await sleep(2000);
    const poll = await getPersonaTaskRaw(c, pending.task_id);
    expectOk(poll);
    const st = PersonaTaskStatus.parse(poll.json);
    if (st.status === "done") return { http: 202, view: st.scores, taskId: pending.task_id };
    if (st.status === "failed") return { http: 202, view: await getPersonaScores(c, draftId), taskId: pending.task_id };
  }
  throw new Error("the persona-scoring task did not finish in 180 seconds");
}

/** The people of one organization (the M5 world: admin, reviewer, researcher and a person who is both), with an ICP and a selected offer. */
export type PersonaWorld = M5World;

/**
 * An M5 world. With `decisionRoles` the ICP also lists those decision roles (From you), so the five readers can be checked against them (CR014-PS01):
 * the same steps as `makeM5World` with one more ICP section. Without it the M5 helper is used as it is.
 */
export async function makePersonaWorld(h: Harness, prefix: string, opts: { offer?: boolean; decisionRoles?: readonly string[] } = {}): Promise<PersonaWorld> {
  if (!opts.decisionRoles) return makeM5World(h, prefix, { offer: opts.offer });
  const ws = await makeWorkspace(h, prefix, [...ROLE_COMBOS.admin]);
  const reviewer = await addUser(h, ws.org, [...ROLE_COMBOS.reviewer]);
  const researcher = await addUser(h, ws.org, [...ROLE_COMBOS.researcher]);
  const both = await addUser(h, ws.org, [...ROLE_COMBOS.both]);
  const base = richInput();
  const profile = { ...base.profile, decision_roles: opts.decisionRoles.map((text) => ({ text, label: "FROM_YOU" as const })) };
  const icp: IcpVersion = await saveIcp(ws.admin, { criteria: base.criteria, profile });
  await generateOffers(ws.admin);
  const regular = kindOf(await freshOffers(ws.admin), "REGULAR");
  const sel = await selectOfferRaw(ws.admin, { offer_id: regular.id, confirm: true });
  expect([200, 201], `select answers 200 (HTTP ${sel.status}: ${sel.text.slice(0, 200)})`).toContain(sel.status);
  const ctx = await getSelected(ws.admin);
  const offers = [{ kind: ctx.offer.kind, name: ctx.offer.name, headline: ctx.offer.headline, description: ctx.offer.description, cta: ctx.offer.cta }];
  return { h, ws, org: ws.org, admin: ws.admin, reviewer, researcher, both, icp, offers, sender: ctx.offer.headline };
}

/** Audit rows of an organization for the persona actions, the M5 draft actions and ROLE_DENIED, oldest first. */
export const PERSONA_AND_DRAFT_ACTIONS: readonly string[] = [...PERSONA_AUDIT_ACTIONS, ...M5_AUDIT_ACTIONS, "ROLE_DENIED"];
export const personaAuditRows = (h: Harness, orgId: string): Promise<AuditRow[]> =>
  h.readAdmin<AuditRow>("audit_events", `select=id,actor,action,target_type,target_id,details&org_id=eq.${orgId}&action=in.(${PERSONA_AND_DRAFT_ACTIONS.join(",")})&order=id.asc`);
/** Rows that belong to one draft (its id is the target or appears in the details). */
export const rowsOfDraft = (rows: readonly AuditRow[], draftId: string, action?: string): AuditRow[] =>
  rows.filter((r) => (action === undefined || r.action === action) && (r.target_id === draftId || JSON.stringify(r.details ?? {}).includes(draftId)));

/** Rows of the new table for one draft, read with the secret key. ASSUMPTION (design §6): table `draft_persona_scores`, columns `org_id` and `draft_id`. */
export const dbScoreRows = (h: Harness, orgId: string, draftId: string): Promise<Record<string, unknown>[]> =>
  h.readAdmin<Record<string, unknown>>("draft_persona_scores", `select=*&org_id=eq.${orgId}&draft_id=eq.${draftId}`);

/** The persona label and warning are the contract's fixed words. */
export function expectFixedTexts(view: PersonaScoreView): void {
  expect(view.label, "the honesty label is the fixed text").toBe(PERSONA_SCORE_LABEL);
  if (view.result?.band === "LOW") expect(view.warning, "a LOW band shows the warning").toBe(PERSONA_LOW_WARNING);
  else expect(view.warning, "any other band shows no warning").toBeNull();
}
