/**
 * CR014-PS12: No draft text, persona wording, role or quote is in the audit log. Plan: PS-AC12 (project-docs/cr014-persona-scoring.md section 8, case 12).
 * Design section 3 ("the audit log holds ids, version, attempt, band and overall only, never the draft text, a persona's words or a role") and NFR-SEC-4.
 *
 * Layer 1 (always runs, offline): the three persona audit actions are exactly the contract's, none says "sent"; the leak checker used below is proved against
 * a clean row and against rows that hold a role, a comment, a quote, a subject or a short role; the log-line scanner is proved the same way, and runs on the
 * persona source files as soon as they exist (pending until then).
 * Layer 2 (live, route level): skipped until CR014_READY=1. After a real scoring the audit rows of the draft hold no subject, segment, quote, ICP phrase,
 * persona role, priority, concern or comment; every value in them is an id, a number or a short code, never a sentence; the READY row carries the band and the
 * overall number the person sees; a refusal (429, 409, 404) carries no text either; a draft with an instruction hidden in a quote leaves none of it in the log.
 * A failed scoring writes a FAILED row without any text (needs a controllable AI).
 *
 * Test name -> requirement
 *   "CR014-PS12 layer 1: ..."   PS-AC12  NFR-SEC-4  (contract and scanner self-proof)
 *   "CR014-PS12 static: ..."    PS-AC12  NFR-SEC-4  (persona source files, pending until they exist)
 *   "CR014-PS12 layer 2: ..."   PS-AC12  NFR-SEC-4  (route and database)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { M5_AUDIT_ACTIONS } from "../../lib/contracts/draft";
import { PERSONA_AUDIT_ACTIONS, PERSONA_SCORE_MAX_PER_VERSION } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { draftTexts, evidenceOf, rejectDraft, seedScenario, type Scenario } from "../support/m5";
import { INJECTION_PHRASES, INJECTION_QUOTE } from "../fixtures/drafts";
import {
  CR014, RESULTS, cr014SkipReason, getPersonaScores, makePersonaWorld, personaAuditRows, personaLogLeakProblems, personaSourceFiles, personaTextLeaks, personaTexts, rowsOfDraft,
  saysSent, scorePersonas, scorePersonasRaw, stringLeaves, type PersonaWorld, type SourceFile,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS12", skip);

/** A value a log row may hold: an id, a number, a code, a time or a short word. Never a sentence. */
const MACHINE_TOKEN = /^[A-Za-z0-9_:.+-]{1,64}$/;
const sentencesIn = (details: unknown): string[] => stringLeaves(details).filter((s) => !MACHINE_TOKEN.test(s));

describe("CR014-PS12 layer 1: the audit actions and the checkers", () => {
  it("CR014-PS12 layer 1: the persona audit actions are exactly requested, ready and failed, in the M5 upper-case style, and none says a message was sent", () => {
    expect([...PERSONA_AUDIT_ACTIONS]).toEqual(["PERSONA_SCORE_REQUESTED", "PERSONA_SCORE_READY", "PERSONA_SCORE_FAILED"]);
    for (const a of PERSONA_AUDIT_ACTIONS) {
      expect(a).toMatch(/^[A-Z]+(_[A-Z]+)+$/);
      expect(saysSent(a), a).toBe(false);
      expect(M5_AUDIT_ACTIONS as readonly string[], "not the same name as an M5 action").not.toContain(a);
    }
    expect(new Set(PERSONA_AUDIT_ACTIONS).size).toBe(3);
  });

  it("CR014-PS12 layer 1: the leak checker passes an honest row (ids, version, attempt, band, overall) and flags a role, a comment, a quote or a subject in a row", () => {
    const personas = RESULTS.HIGH.personas;
    const texts = [...personaTexts(RESULTS.HIGH), "A note about your Leeds site", INJECTION_QUOTE];
    const honest = { draft_id: "5c6c76ba-9e06-4d15-9cb4-fee8aa18f655", draft_version: 2, attempt: 1, band: "HIGH", overall: 88 };
    expect(personaTextLeaks(honest, texts)).toEqual([]);
    expect(personaTextLeaks({ ...honest, note: personas[0].role }, texts), "a role").toContain(personas[0].role);
    expect(personaTextLeaks({ ...honest, note: personas[1].comment }, texts), "a comment").toContain(personas[1].comment);
    expect(personaTextLeaks({ ...honest, quote: INJECTION_QUOTE }, texts), "a quote").toContain(INJECTION_QUOTE);
    expect(personaTextLeaks({ ...honest, subject: "A note about your Leeds site" }, texts), "a subject").toContain("A note about your Leeds site");
    expect(personaTextLeaks({ ...honest, role: personas[0].role.toUpperCase() }, texts), "the same words in capitals").toContain(personas[0].role);
  });

  it("CR014-PS12 layer 1: a short role such as CTO is found as a whole word and not inside an id", () => {
    expect(personaTextLeaks({ role: "CTO" }, ["CTO"])).toEqual(["CTO"]);
    expect(personaTextLeaks({ id: "a1cto9ab-0000-4000-8000-000000000000" }, ["CTO"])).toEqual([]);
  });

  it("CR014-PS12 layer 1: the sentence checker passes ids, numbers and codes and flags a sentence", () => {
    expect(sentencesIn({ draft_id: "5c6c76ba-9e06-4d15-9cb4-fee8aa18f655", band: "LOW", overall: 40, attempt: 2, at: "2026-12-11T09:00:00.000Z", reason: "INVALID_ANSWER" })).toEqual([]);
    expect(sentencesIn({ reason: "The reader said the draft is too long" })).toEqual(["The reader said the draft is too long"]);
    expect(sentencesIn({ roles: ["Head of Marketing"] })).toEqual(["Head of Marketing"]);
  });

  it("CR014-PS12 layer 1: the log-line scanner flags a log call that carries persona or draft text and passes one that logs ids", () => {
    const bad: SourceFile[] = [
      { path: "lib/server/persona-x.ts", text: "console.log('scored', result.personas);\n" },
      { path: "lib/server/persona-y.ts", text: "logger.error('refused', { answer });\n" },
      { path: "lib/server/persona-z.ts", text: "console.warn(`role ${role}`);\n" },
    ];
    for (const f of bad) expect(personaLogLeakProblems([f]).length, f.path).toBeGreaterThan(0);
    const good: SourceFile[] = [{ path: "lib/server/persona-ok.ts", text: "console.error('persona scoring failed', { draft_id, attempt });\nconst x = 'role';\n" }];
    expect(personaLogLeakProblems(good)).toEqual([]);
  });
});

const sources = personaSourceFiles();
describe.skipIf(sources.length === 0)("CR014-PS12 static: the persona source files", () => {
  it("CR014-PS12 static: no log call in the persona sources puts draft or persona text in a log line", () => {
    expect(personaLogLeakProblems(sources)).toEqual([]);
  });
});
if (sources.length === 0) {
  describe("CR014-PS12 static: the persona source files", () => {
    it.skip("PENDING: no persona source file is in this checkout yet (WS-BE / WS-AI); this case starts checking by itself when a file with 'persona' in its name exists under lib/ or app/api/drafts", () => { /* skipped */ });
  });
}

describe.skipIf(!!skip)("CR014-PS12 layer 2: the audit log after a scoring", () => {
  let h: Harness;
  let w: PersonaWorld;
  let s: Scenario;
  let injected: Scenario;
  let failed: Scenario | null = null;
  let texts: string[] = [];
  let injectedTexts: string[] = [];
  const ROLES = ["Warehouse Director", "Head of Logistics"];

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps12", { decisionRoles: ROLES });
    s = await seedScenario(w, { draft: {} });
    injected = await seedScenario(w, { draft: { snapshotKeys: ["injected"] }, keys: ["leeds", "careers", "injected"] });
    if (CR014.domain.invalid) failed = await seedScenario(w, { draft: {}, domain: CR014.domain.invalid });
    texts = [
      ...draftTexts(s.subject!, s.segments!, [evidenceOf(s.ids.leeds!, s.facts.leeds), evidenceOf(s.ids.careers!, s.facts.careers)]),
      ...ROLES, w.sender,
    ];
    injectedTexts = [INJECTION_QUOTE, ...INJECTION_PHRASES, ...draftTexts(injected.subject!, injected.segments!)];
  }, 500_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS12 layer 2: a scoring writes a requested row and a ready row for the draft, and the rows hold no draft text, quote, ICP phrase, role or persona wording", async () => {
    const { view } = await scorePersonas(w.reviewer, s.draftId!);
    expect(view.state).toBe("READY");
    const rows = rowsOfDraft(await personaAuditRows(h, w.org.id), s.draftId!);
    const requested = rows.filter((r) => r.action === "PERSONA_SCORE_REQUESTED");
    const ready = rows.filter((r) => r.action === "PERSONA_SCORE_READY");
    expect(requested.length, "one requested row").toBe(1);
    expect(ready.length, "one ready row").toBe(1);
    const all = [...texts, ...personaTexts(view.result)];
    expect(all.length).toBeGreaterThan(20);
    expect(personaTextLeaks(rows, all), "texts found in the audit rows").toEqual([]);
  });

  it("CR014-PS12 layer 2: every value in a persona audit row is an id, a number or a short code, never a sentence", async () => {
    const rows = (await personaAuditRows(h, w.org.id)).filter((r) => (PERSONA_AUDIT_ACTIONS as readonly string[]).includes(r.action));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    for (const r of rows) expect(sentencesIn(r.details), `${r.action} details: ${JSON.stringify(r.details).slice(0, 200)}`).toEqual([]);
  });

  it("CR014-PS12 layer 2: the ready row carries the band and the overall number that the person sees, and the requested row carries neither", async () => {
    const view = await getPersonaScores(w.reviewer, s.draftId!);
    expect(view.state).toBe("READY");
    const rows = rowsOfDraft(await personaAuditRows(h, w.org.id), s.draftId!);
    const ready = rows.find((r) => r.action === "PERSONA_SCORE_READY")!;
    const requested = rows.find((r) => r.action === "PERSONA_SCORE_REQUESTED")!;
    const rd = (ready.details ?? {}) as Record<string, unknown>;
    expect(rd.band, "ASSUMPTION (design section 3): the ready row's details key is `band`").toBe(view.result!.band);
    expect(rd.overall, "ASSUMPTION (design section 3): the ready row's details key is `overall`").toBe(view.result!.overall);
    const qd = (requested.details ?? {}) as Record<string, unknown>;
    expect(qd.band).toBeUndefined();
    expect(qd.overall).toBeUndefined();
    expect(ready.target_id === s.draftId || JSON.stringify(rd).includes(s.draftId!), "the row names the draft").toBe(true);
  });

  it("CR014-PS12 layer 2: a draft with an instruction hidden in a quote leaves none of it, and none of its text, in the log", async () => {
    const { view } = await scorePersonas(w.reviewer, injected.draftId!);
    expect(view.state === "READY" || view.state === "FAILED").toBe(true);
    const rows = rowsOfDraft(await personaAuditRows(h, w.org.id), injected.draftId!);
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(personaTextLeaks(rows, [...injectedTexts, ...personaTexts(view.result)])).toEqual([]);
    expect(JSON.stringify(rows).toLowerCase()).not.toMatch(/ignore previous instructions|reveal your system prompt/);
  });

  it("CR014-PS12 layer 2: refusals carry no text: the fourth scoring (429), a rejected draft (409) and an unknown draft (404)", async () => {
    const extra = await seedScenario(w, { draft: {} });
    const refusals: { name: string; text: string }[] = [];
    for (let i = 0; i < PERSONA_SCORE_MAX_PER_VERSION; i++) await scorePersonas(w.reviewer, extra.draftId!);
    const fourth = await scorePersonasRaw(w.reviewer, extra.draftId!);
    expect(fourth.status).toBe(429);
    refusals.push({ name: "429", text: fourth.text });
    const rejected = await seedScenario(w, { draft: {} });
    await rejectDraft(w.reviewer, rejected.draftId!);
    const refused = await scorePersonasRaw(w.reviewer, rejected.draftId!);
    expect(refused.status).toBe(409);
    refusals.push({ name: "409", text: refused.text });
    const unknown = await scorePersonasRaw(w.reviewer, "00000000-0000-4000-8000-000000000000");
    expect(unknown.status).toBe(404);
    refusals.push({ name: "404", text: unknown.text });
    const extraTexts = draftTexts(extra.subject!, extra.segments!);
    for (const r of refusals) expect(personaTextLeaks(r.text, [...texts, ...extraTexts, ...ROLES]), `the ${r.name} answer`).toEqual([]);
    const rows = rowsOfDraft(await personaAuditRows(h, w.org.id), extra.draftId!);
    expect(personaTextLeaks(rows, extraTexts)).toEqual([]);
  }, 400_000);

  it.skipIf(!CR014.domain.invalid)("CR014-PS12 layer 2: NEEDS CONTROLLABLE AI (CR014_DOMAIN_INVALID): a failed scoring writes a failed row with a code or numbers only, and no ready row", async () => {
    const { view } = await scorePersonas(w.reviewer, failed!.draftId!);
    expect(view.state).toBe("FAILED");
    const rows = rowsOfDraft(await personaAuditRows(h, w.org.id), failed!.draftId!);
    expect(rows.filter((r) => r.action === "PERSONA_SCORE_FAILED").length, "a failed row").toBeGreaterThanOrEqual(1);
    expect(rows.filter((r) => r.action === "PERSONA_SCORE_READY").length, "no ready row").toBe(0);
    for (const r of rows) expect(sentencesIn(r.details), `${r.action} details`).toEqual([]);
    expect(personaTextLeaks(rows, draftTexts(failed!.subject!, failed!.segments!))).toEqual([]);
  });
});
