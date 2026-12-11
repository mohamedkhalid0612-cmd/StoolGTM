/**
 * CR014-PS14: No personal data: a role with an email address or digits is refused; the job input has no contact fields. Plan: PS-AC14
 * (project-docs/cr014-persona-scoring.md section 8, case 14). Design P8 (job titles only, never a named person), M5 "company-level data only" and NFR-PRIV-1.
 *
 * Layer 1 (always runs, offline): `PersonaRole` accepts plain job titles and refuses an email address, digits, more than six words, a very long text and an
 * empty one; the job the AI receives has no field for a contact, an email, a phone, a profile address or a person's name (the only names are the company's and
 * the offer's); extra contact fields sent into the job are dropped; the personal-data checker used below is proved against good and bad text; and (static,
 * checking the persona sources that exist) nothing in them reads a contact or people table.
 * Layer 2 (live, route level): skipped until CR014_READY=1. A company note that holds a personal email, a phone number, a name and a profile address never
 * reaches a reader: nothing personal is in any answer of any route, in the audit, or in the stored score rows. With a controllable AI
 * (CR014_DOMAIN_EMAIL_ROLE) an answer whose role is an email address ends FAILED and the address is stored and shown nowhere.
 *
 * Known limit (reported, not asserted): the contract alone cannot tell a named person ("Jane Smith") or a profile address without digits from a job title;
 * the design leaves that to the server's persona rule and to the prompt. The README lists it under "Not covered".
 *
 * Test name -> requirement
 *   "CR014-PS14 layer 1: ..."   PS-AC14  P8  NFR-PRIV-1  (contract and checker self-proof)
 *   "CR014-PS14 static: ..."    PS-AC14  P8              (persona sources)
 *   "CR014-PS14 layer 2: ..."   PS-AC14  P8  NFR-PRIV-1  (route and database)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PersonaJobInput, PersonaResultItem, PersonaRole, PersonaScoreResult } from "../../lib/contracts/persona-score";
import { announceSkip, appBase, live } from "../support/env";
import { createHarness, type Harness } from "../support/supabase";
import { cleanSegments, prdFacts } from "../fixtures/drafts";
import { seedScenario, type Scenario } from "../support/m5";
import {
  CR014, EMAIL_ANYWHERE, NOW, RESULTS, SOME_UUID, cr014SkipReason, dbScoreRows, getPersonaScoresRaw, makePersonaWorld, personaAuditRows, personaSourceFiles, personaTexts, personalDataIn,
  personalDataInValue, rowsOfDraft, schemaKeyPaths, scorePersonas, stringLeaves, type PersonaWorld,
} from "./CR014-support";

const skip = cr014SkipReason(true);
announceSkip("CR014-PS14", skip);

const GOOD_ROLES = ["Head of Marketing", "CTO", "Operations Manager", "Chief Financial Officer", "Managing Director", "Head of Digital Marketing", "IT Manager", "Owner-Manager", "VP of Sales & Marketing", "  IT Manager  "];
const BAD_ROLES: { name: string; role: string }[] = [
  { name: "an email address", role: "jane.doe@northwind.example" },
  { name: "a role with an at sign", role: "Head of Marketing @ Northwind" },
  { name: "a role with one digit", role: "Director 2" },
  { name: "a phone number", role: "Call me on 0113 496 0000" },
  { name: "a year", role: "Head of Sales 2026" },
  { name: "seven words", role: "Head of the very large northern logistics division" },
  { name: "a very long single word", role: "a".repeat(81) },
  { name: "an empty text", role: "" },
  { name: "spaces only", role: "     " },
  { name: "one letter", role: "X" },
];

/** A valid job, to prove that extra contact fields are dropped. */
function validJob(): Record<string, unknown> {
  const facts = prdFacts();
  const ids = { leeds: SOME_UUID, careers: "9d1c64b0-2a5d-4a43-a2f7-6a0a53a1c2aa" };
  return {
    draft: { id: SOME_UUID, version: 1, subject: "A note about your Leeds site", segments: cleanSegments(ids, "Clear, fast websites for new logistics sites") },
    company: { name: "Northwind Logistics Ltd", domain: "northwind.example", country: "GB" },
    facts: [
      { id: ids.leeds, claim: facts.leeds.claim, label: "VERIFIED_SOURCE", snippet: facts.leeds.snippet ?? "Opening our new Leeds warehouse this October.", source_url: "https://northwind.example/news", retrieved_at: NOW },
    ],
    offers: [{ kind: "REGULAR", name: "Launch site", headline: "Clear, fast websites for new logistics sites", description: "A site that is ready on opening day.", cta: "A short call next week" }],
    icp: { decision_roles: ["Head of Marketing"], pain_points: ["Slow websites"], objections: ["No time"] },
  };
}

const PERSONAL_KEY = /e[-_]?mail|phone|mobile|\btel\b|telephone|contact|linkedin|first[-_]?name|last[-_]?name|surname|full[-_]?name|person_|people|employee|member|user|author|owner|recipient|sender|to_address|address/i;

describe("CR014-PS14 layer 1: the role and the job", () => {
  it.each(GOOD_ROLES.map((role) => ({ role })))("CR014-PS14 layer 1: a plain job title is accepted: $role", ({ role }) => {
    const parsed = PersonaRole.safeParse(role);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data, "trimmed").toBe(role.trim());
  });

  it.each(BAD_ROLES)("CR014-PS14 layer 1: a role is refused: $name", ({ role }) => {
    expect(PersonaRole.safeParse(role).success).toBe(false);
  });

  it("CR014-PS14 layer 1: the refusal for an email address names the rule in plain words and does not repeat the address", () => {
    const r = PersonaRole.safeParse("jane.doe@northwind.example");
    expect(r.success).toBe(false);
    if (!r.success) {
      const text = r.error.issues.map((i) => i.message).join(" ");
      expect(text).toMatch(/job title/i);
      expect(text.toLowerCase()).not.toContain("jane");
      expect(text.toLowerCase()).not.toContain("northwind");
    }
  });

  it("CR014-PS14 layer 1: the job the AI receives has no field for a contact, an email, a phone, a profile address or a person's name", () => {
    const keys = schemaKeyPaths(PersonaJobInput);
    expect(keys.length).toBeGreaterThan(25);
    expect(keys.filter((k) => PERSONAL_KEY.test(k)), "personal fields").toEqual([]);
    const names = keys.filter((k) => /(^|\.)name$/.test(k));
    expect(names.sort(), "the only names are the company's and the offer's").toEqual(["company.name", "offers.name"]);
  });

  it("CR014-PS14 layer 1: the stored and shown result has no field for a contact or a person either", () => {
    for (const [name, schema] of [["PersonaScoreResult", PersonaScoreResult], ["PersonaResultItem", PersonaResultItem]] as const) {
      expect(schemaKeyPaths(schema).filter((k) => PERSONAL_KEY.test(k)), name).toEqual([]);
    }
  });

  it("CR014-PS14 layer 1: contact fields added to a job (at the top, on the company, on a fact, on the draft) are dropped when the job is checked", () => {
    const job = validJob();
    const extras = { email: "jane.doe@northwind.example", phone: "+44 113 496 0000", contact: { name: "Jane Doe", email: "jane.doe@northwind.example" }, linkedin: "linkedin.com/in/jane-doe", first_name: "Jane" };
    Object.assign(job, extras);
    Object.assign(job.company as object, extras);
    Object.assign((job.facts as object[])[0], extras);
    Object.assign(job.draft as object, extras);
    Object.assign(job.icp as object, extras);
    const parsed = PersonaJobInput.safeParse(job);
    expect(parsed.success, JSON.stringify(parsed.success ? "" : parsed.error.issues).slice(0, 300)).toBe(true);
    if (parsed.success) {
      const text = JSON.stringify(parsed.data).toLowerCase();
      for (const t of ["jane", "496 0000", "linkedin", "@", "first_name", "contact", "phone"]) expect(text, t).not.toContain(t);
    }
  });

  it("CR014-PS14 layer 1: the personal-data checker finds an email, a phone number and a profile address, and passes company words, numbers and times", () => {
    expect(personalDataIn("Write to jane.doe@northwind.example")).toContain("an email address");
    expect(personalDataIn("Call +44 113 496 0000 today")).toContain("a phone-like number");
    expect(personalDataIn("Call 07700 900123")).toContain("a phone-like number");
    expect(personalDataIn("See https://www.linkedin.com/in/jane-doe")).toContain("a LinkedIn profile address");
    for (const ok of ["The Leeds warehouse opens in October and six roles are open.", "Head of Marketing", "Scored 88 of 100", "Northwind Logistics Ltd, 300 employees"]) expect(personalDataIn(ok), ok).toEqual([]);
    expect(personalDataInValue({ at: NOW, id: SOME_UUID, nested: ["fine", { comment: "mail me: a.b@c.example" }] })).toEqual(["an email address"]);
    expect(personalDataInValue({ at: NOW, id: SOME_UUID, comment: "Clear enough to read once." })).toEqual([]);
  });

  it("CR014-PS14 layer 1: none of the example results used in these suites holds personal data (the checker is not blind to its own samples)", () => {
    for (const r of Object.values(RESULTS)) expect(personalDataInValue(r)).toEqual([]);
    expect(stringLeaves(RESULTS.HIGH).some((s) => EMAIL_ANYWHERE.test(s))).toBe(false);
  });
});

describe("CR014-PS14 static: the persona sources that exist now", () => {
  const files = personaSourceFiles();
  const code = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const withoutStrings = (text: string): string => code(text).replace(/`[^`]*`|"[^"\n]*"|'[^'\n]*'/g, '""');

  it("CR014-PS14 static: no persona source reads a contact or people table, or names a contact detail in code", () => {
    expect(files.length, "the seam stand-in at least").toBeGreaterThan(0);
    for (const f of files) {
      expect(code(f.text), `${f.path} reads a table of contacts or people`).not.toMatch(/["'`](contacts?|people|persons?|contact_people|prospects?|leads?)["'`]/i);
      expect(withoutStrings(f.text), `${f.path} names a contact detail`).not.toMatch(/\b(email|e_mail|emailAddress|phone|phoneNumber|linkedin|contactPerson|firstName|lastName|surname|fullName)\b/i);
    }
  });
});

describe.skipIf(!!skip)("CR014-PS14 layer 2: nothing personal reaches a reader or is shown or kept", () => {
  let h: Harness;
  let w: PersonaWorld;
  let noted: Scenario;
  let plain: Scenario;
  let emailRole: Scenario | null = null;
  const NOTE = "Our contact is Jane Doe, jane.doe@northwind.example, mobile +44 7700 900123, https://www.linkedin.com/in/jane-doe";
  const PERSONAL = ["jane doe", "jane.doe", "northwind.example", "7700 900123", "linkedin.com/in/jane-doe"];

  beforeAll(async () => {
    h = createHarness(live!, { appBase });
    w = await makePersonaWorld(h, "cr014ps14");
    noted = await seedScenario(w, { draft: {}, notes: NOTE });
    plain = await seedScenario(w, { draft: {} });
    if (CR014.domain.emailRole) emailRole = await seedScenario(w, { draft: {}, domain: CR014.domain.emailRole });
  }, 500_000);
  afterAll(async () => { await h?.cleanup(); }, 120_000);

  it("CR014-PS14 layer 2: a company note with a person's email, phone, name and profile address never reaches a reader (view, answer text and what the readers say)", async () => {
    const { view } = await scorePersonas(w.reviewer, noted.draftId!);
    expect(view.state).toBe("READY");
    const raw = (await getPersonaScoresRaw(w.reviewer, noted.draftId!)).text.toLowerCase();
    for (const p of PERSONAL) expect(raw, p).not.toContain(p);
    expect(personalDataInValue(view)).toEqual([]);
    expect(personaTexts(view.result).join("\n").toLowerCase()).not.toMatch(/jane|doe\b/);
  });

  it("CR014-PS14 layer 2: every role shown is a job title (no @, no digits, at most six words), in every score of the organization", async () => {
    await scorePersonas(w.reviewer, plain.draftId!);
    for (const s of [noted, plain]) {
      const view = (await getPersonaScoresRaw(w.reviewer, s.draftId!)).json as { result: { personas: { role: string }[] } };
      for (const p of view.result.personas) expect(PersonaRole.safeParse(p.role).success, p.role).toBe(true);
    }
  });

  it("CR014-PS14 layer 2: the audit rows and the stored score rows hold nothing personal", async () => {
    const audit = rowsOfDraft(await personaAuditRows(h, w.org.id), noted.draftId!);
    expect(audit.length).toBeGreaterThanOrEqual(2);
    expect(personalDataInValue(audit)).toEqual([]);
    const stored = await dbScoreRows(h, w.org.id, noted.draftId!);
    expect(stored.length, "a stored row for the scoring (ASSUMPTION: table draft_persona_scores)").toBeGreaterThanOrEqual(1);
    expect(personalDataInValue(stored)).toEqual([]);
    const all = JSON.stringify([audit, stored]).toLowerCase();
    for (const p of PERSONAL) expect(all, p).not.toContain(p);
  });

  it.skipIf(!CR014.domain.emailRole)("CR014-PS14 layer 2: NEEDS CONTROLLABLE AI (CR014_DOMAIN_EMAIL_ROLE): a role that is an email address is refused: FAILED, no result, and the address is shown and stored nowhere", async () => {
    const { view } = await scorePersonas(w.reviewer, emailRole!.draftId!);
    expect(view.state).toBe("FAILED");
    expect(view.result).toBeNull();
    const raw = (await getPersonaScoresRaw(w.reviewer, emailRole!.draftId!)).text;
    expect(EMAIL_ANYWHERE.test(raw), "no address in the answer").toBe(false);
    const audit = rowsOfDraft(await personaAuditRows(h, w.org.id), emailRole!.draftId!);
    const stored = await dbScoreRows(h, w.org.id, emailRole!.draftId!);
    expect(personalDataInValue([audit, stored]), "no address in the audit or the stored rows").toEqual([]);
    expect(JSON.stringify([audit, stored, raw]).toLowerCase()).not.toContain("jane.doe");
  });
});
