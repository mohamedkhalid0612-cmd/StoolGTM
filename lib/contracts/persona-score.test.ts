import { describe, expect, it } from "vitest";
import {
  DraftPersonaSummary,
  DraftQueueItem,
  DraftView,
  PERSONA_AUDIT_ACTIONS,
  PERSONA_BAND_THRESHOLDS,
  PERSONA_COUNT,
  PERSONA_CRITERIA,
  PERSONA_CRITERION_TEXT,
  PERSONA_LOW_WARNING,
  PERSONA_SCORE_LABEL,
  PERSONA_SCORE_MAX_PER_VERSION,
  PERSONA_SCOREABLE_STATES,
  PersonaJobInput,
  PersonaRole,
  PersonaScorePending,
  PersonaScoreProposal,
  PersonaScoreView,
  PersonaTaskStatus,
  ScorePersonasInput,
  DraftState,
  canScorePersonas,
  computePersonaResult,
  personaBandOf,
  personaScoreOf,
} from "./index";

const UUID = "5c6c76ba-9e06-4d15-9cb4-fee8aa18f655";
const NOW = "2026-12-11T09:00:00.000Z";
const ROLES = ["Head of Marketing", "Managing Director", "Operations Manager", "Finance Director", "IT Manager"];

const ratings = (r: number[]) => PERSONA_CRITERIA.map((criterion, i) => ({ criterion, rating: r[i] }));
const assessment = (role: string, r: number[], over: Record<string, unknown> = {}) => ({
  role,
  role_from: "ICP",
  priority: "Finding new clients without more agency spend",
  concern: "Messages that could have been sent to anyone",
  ratings: ratings(r),
  comment: "Clear enough to read once; the ask is small.",
  ...over,
});
const proposalOf = (sets: number[][]) => ({ personas: sets.map((r, i) => assessment(ROLES[i], r)) });
const parse = (sets: number[][]) => PersonaScoreProposal.parse(proposalOf(sets));

describe("the fixed rubric", () => {
  it("has five personas and four criteria, each with a plain question", () => {
    expect(PERSONA_COUNT).toBe(5);
    expect(PERSONA_CRITERIA).toEqual(["RELEVANCE", "CLARITY", "TRUST", "ACTION"]);
    for (const c of PERSONA_CRITERIA) expect(PERSONA_CRITERION_TEXT[c].length).toBeGreaterThan(10);
  });

  it("maps four ratings of 1 to 5 onto 0 to 100", () => {
    expect(personaScoreOf(ratings([5, 5, 5, 5]))).toBe(100);
    expect(personaScoreOf(ratings([1, 1, 1, 1]))).toBe(0);
    expect(personaScoreOf(ratings([3, 3, 3, 3]))).toBe(50);
    expect(personaScoreOf(ratings([4, 4, 4, 4]))).toBe(75);
    expect(personaScoreOf(ratings([5, 4, 4, 3]))).toBe(75);
    expect(personaScoreOf(ratings([5, 5, 4, 4]))).toBe(88); // 87.5 rounds up
    expect(personaScoreOf(ratings([2, 3, 3, 2]))).toBe(38); // 37.5 rounds up
  });
});

describe("the confidence band (computed by code, advisory)", () => {
  it("needs BOTH the overall and the lowest score to reach a threshold", () => {
    expect(PERSONA_BAND_THRESHOLDS).toEqual({ HIGH: { overall: 75, lowest: 60 }, MEDIUM: { overall: 55, lowest: 40 } });
    expect(personaBandOf(75, 60)).toBe("HIGH");
    expect(personaBandOf(74, 60)).toBe("MEDIUM");
    expect(personaBandOf(80, 59)).toBe("MEDIUM");
    expect(personaBandOf(55, 40)).toBe("MEDIUM");
    expect(personaBandOf(54, 40)).toBe("LOW");
    expect(personaBandOf(60, 39)).toBe("LOW");
  });

  it("one very unhappy reader stops a good average from being HIGH or MEDIUM", () => {
    expect(personaBandOf(90, 20)).toBe("LOW");
  });
});

describe("computePersonaResult", () => {
  it("computes every number from the ratings, and the lowest persona decides the band", () => {
    const result = computePersonaResult(parse([[5, 5, 5, 5], [4, 4, 4, 4], [4, 4, 4, 4], [3, 3, 3, 3], [5, 5, 4, 4]]));
    expect(result.personas.map((p) => p.score)).toEqual([100, 75, 75, 50, 88]);
    expect(result.overall).toBe(78); // 388 / 5 = 77.6
    expect(result.lowest).toBe(50);
    expect(result.band).toBe("MEDIUM"); // the average is HIGH-like, but one reader at 50 is below the HIGH minimum of 60
    expect(result.personas.every((p) => p.label === "AI_HYPOTHESIS")).toBe(true);
  });

  it("scores the extremes", () => {
    const best = computePersonaResult(parse(Array(5).fill([5, 5, 5, 5])));
    expect([best.overall, best.lowest, best.band]).toEqual([100, 100, "HIGH"]);
    const worst = computePersonaResult(parse(Array(5).fill([1, 1, 1, 1])));
    expect([worst.overall, worst.lowest, worst.band]).toEqual([0, 0, "LOW"]);
  });

  it("ignores a score or band the AI adds on its own", () => {
    const sets = Array(5).fill([2, 2, 2, 2]);
    const cheating = { ...proposalOf(sets), band: "HIGH", overall: 100, personas: proposalOf(sets).personas.map((p) => ({ ...p, score: 100, band: "HIGH" })) };
    const parsed = PersonaScoreProposal.parse(cheating);
    expect("score" in parsed.personas[0]).toBe(false);
    const result = computePersonaResult(parsed);
    expect(result.overall).toBe(25);
    expect(result.band).toBe("LOW");
  });
});

describe("what the AI must return", () => {
  it("accepts exactly five readers with different roles", () => {
    expect(PersonaScoreProposal.safeParse(proposalOf(Array(5).fill([4, 4, 4, 4]))).success).toBe(true);
    expect(PersonaScoreProposal.safeParse({ personas: proposalOf(Array(4).fill([4, 4, 4, 4])).personas }).success).toBe(false);
    expect(PersonaScoreProposal.safeParse({ personas: [...proposalOf(Array(5).fill([4, 4, 4, 4])).personas, assessment("CTO", [4, 4, 4, 4])] }).success).toBe(false);
  });

  it("refuses the same role twice, ignoring case", () => {
    const p = proposalOf(Array(5).fill([4, 4, 4, 4]));
    p.personas[1] = assessment("head of marketing", [4, 4, 4, 4]);
    expect(PersonaScoreProposal.safeParse(p).success).toBe(false);
  });

  it("refuses a role that is not a plain job title", () => {
    for (const role of ["jane.doe@company.example", "Head of Marketing 2", "Senior Vice President of Digital Marketing and Growth"]) {
      const p = proposalOf(Array(5).fill([4, 4, 4, 4]));
      p.personas[0] = assessment(role, [4, 4, 4, 4]);
      expect(PersonaScoreProposal.safeParse(p).success).toBe(false);
    }
  });

  it("refuses look-alike email addresses, digits of any script, web addresses and dotted names in a role (hardening after the security and QA reports)", () => {
    for (const role of ["jane＠company.example", "Head of Marketing ９", "Head of Marketing ٣", "linkedin.com/in/jane-doe", "jane.doe", "www.acme.example", "Contact: Jane", "https://acme.example/jane"]) {
      expect(PersonaRole.safeParse(role).success, role).toBe(false);
    }
  });

  it("still accepts ordinary job titles, including punctuation that real titles use", () => {
    for (const role of ["Head of Marketing", "Sr. Operations Manager", "Head of IT/Operations", "VP, Sales & Marketing", "Chief Technology Officer", "Directeur Général"]) {
      expect(PersonaRole.safeParse(role).success, role).toBe(true);
    }
  });

  it("refuses contact details in the free-text fields but allows years, ranges and plain numbers of years", () => {
    const withText = (field: "priority" | "concern" | "comment", text: string) => {
      const p = proposalOf(Array(5).fill([4, 4, 4, 4]));
      p.personas[0] = assessment(ROLES[0], [4, 4, 4, 4], { [field]: text });
      return PersonaScoreProposal.safeParse(p).success;
    };
    for (const field of ["priority", "concern", "comment"] as const) {
      expect(withText(field, "Write to jane.doe@acme.example for details."), `${field} email`).toBe(false);
      expect(withText(field, "Write to jane＠acme.example for details."), `${field} full-width email`).toBe(false);
      expect(withText(field, "Call +44 20 7946 0958 after lunch."), `${field} phone`).toBe(false);
      expect(withText(field, "Call (020) 7946 0958 after lunch."), `${field} phone with brackets`).toBe(false);
      expect(withText(field, "See https://acme.example/team for the people."), `${field} url`).toBe(false);
      expect(withText(field, "Their site acme.com lists the team."), `${field} domain`).toBe(false);
      expect(withText(field, "Has served mid-size firms for 23+ years, 2020-2023 was busy, about 15-20% growth."), `${field} years and ranges`).toBe(true);
    }
  });

  it("needs each criterion rated once, with whole numbers from 1 to 5", () => {
    const withRatings = (r: unknown) => {
      const p = proposalOf(Array(5).fill([4, 4, 4, 4]));
      p.personas[0] = { ...p.personas[0], ratings: r } as never;
      return PersonaScoreProposal.safeParse(p).success;
    };
    expect(withRatings(ratings([4, 4, 4, 4]))).toBe(true);
    expect(withRatings(ratings([4, 4, 4, 4]).slice(0, 3))).toBe(false);
    expect(withRatings([{ criterion: "RELEVANCE", rating: 4 }, ...ratings([4, 4, 4, 4]).slice(0, 3)])).toBe(false); // RELEVANCE twice
    expect(withRatings(ratings([0, 4, 4, 4]))).toBe(false);
    expect(withRatings(ratings([6, 4, 4, 4]))).toBe(false);
    expect(withRatings(ratings([3.5, 4, 4, 4]))).toBe(false);
  });

  it("needs a comment and limits its length", () => {
    const p = proposalOf(Array(5).fill([4, 4, 4, 4]));
    p.personas[0] = assessment(ROLES[0], [4, 4, 4, 4], { comment: "" });
    expect(PersonaScoreProposal.safeParse(p).success).toBe(false);
    p.personas[0] = assessment(ROLES[0], [4, 4, 4, 4], { comment: "x".repeat(301) });
    expect(PersonaScoreProposal.safeParse(p).success).toBe(false);
  });
});

describe("the scoring job input", () => {
  const fact = { id: "f1", claim: "Opened a warehouse in Leeds", label: "VERIFIED_SOURCE", snippet: "our new Leeds warehouse opens in October", source_url: "https://acme.example/news", retrieved_at: NOW };
  const job = {
    draft: { id: UUID, version: 1, subject: "A plan for your launch", segments: [{ type: "statement", text: "You opened a warehouse in Leeds.", fact_ids: ["f1"] }] },
    company: { name: "Acme Ltd", domain: "acme.example", country: "GB" },
    facts: [fact],
    offers: [{ kind: "NO_BRAINER_A", name: "Starter", headline: "A plan", description: "Three clear steps.", cta: "Book a call" }],
    icp: { decision_roles: ["Head of Marketing"], pain_points: ["Hard to be found online"], objections: [] },
  };

  it("accepts company-level input and nothing about a person", () => {
    expect(PersonaJobInput.safeParse(job).success).toBe(true);
    expect(Object.keys(PersonaJobInput.shape.company.shape)).toEqual(["name", "domain", "country"]);
    expect(JSON.stringify(Object.keys(PersonaJobInput.shape))).not.toMatch(/email|phone|contact|person/i);
  });

  it("needs at least one cited fact and caps the ICP lists", () => {
    expect(PersonaJobInput.safeParse({ ...job, facts: [] }).success).toBe(false);
    expect(PersonaJobInput.safeParse({ ...job, icp: { ...job.icp, decision_roles: Array(7).fill("Role") } }).success).toBe(false);
  });
});

describe("the views", () => {
  const result = computePersonaResult(parse(Array(5).fill([4, 4, 4, 4])));
  const low = computePersonaResult(parse(Array(5).fill([2, 2, 2, 2])));
  const view = (over: Record<string, unknown> = {}) => ({
    draft_id: UUID,
    draft_version: 1,
    state: "READY",
    result,
    scored_at: NOW,
    label: PERSONA_SCORE_LABEL,
    warning: null,
    failure: null,
    scorings_used: 1,
    scorings_max: PERSONA_SCORE_MAX_PER_VERSION,
    can_score: true,
    ...over,
  });

  it("accepts a READY score and keeps the honest label fixed", () => {
    expect(PersonaScoreView.safeParse(view()).success).toBe(true);
    expect(PersonaScoreView.safeParse(view({ label: "A guaranteed 90% reply rate" })).success).toBe(false);
    expect(PERSONA_SCORE_LABEL).toMatch(/not a prediction of replies/);
  });

  it("shows the low-confidence warning exactly when the band is LOW", () => {
    expect(PersonaScoreView.safeParse(view({ result: low, warning: PERSONA_LOW_WARNING })).success).toBe(true);
    expect(PersonaScoreView.safeParse(view({ result: low, warning: null })).success).toBe(false);
    expect(PersonaScoreView.safeParse(view({ warning: PERSONA_LOW_WARNING })).success).toBe(false);
  });

  it("allows a result with no scoring yet, a pending re-score and a failed one", () => {
    expect(PersonaScoreView.safeParse(view({ state: "NOT_SCORED", result: null, scored_at: null, scorings_used: 0 })).success).toBe(true);
    expect(PersonaScoreView.safeParse(view({ state: "PENDING", can_score: false })).success).toBe(true); // the old result stays visible
    expect(PersonaScoreView.safeParse(view({ state: "FAILED", failure: "The answer did not pass our checks." })).success).toBe(true);
    expect(PersonaScoreView.safeParse(view({ state: "READY", result: null, scored_at: null })).success).toBe(false); // READY always has a result
  });

  it("limits the scorings of one version", () => {
    expect(PERSONA_SCORE_MAX_PER_VERSION).toBe(3);
    expect(PersonaScoreView.safeParse(view({ scorings_max: 10 })).success).toBe(false);
  });

  it("adds an OPTIONAL summary to the queue row and the approval view without breaking older answers", () => {
    const row = { id: UUID, company_id: UUID, company_name: "Acme", domain: "acme.example", country: "GB", version: 1, state: "DRAFT_READY", score: null, flags: [], waiting_since: NOW };
    expect(DraftQueueItem.safeParse(row).success).toBe(true);
    expect(DraftQueueItem.safeParse({ ...row, persona: null }).success).toBe(true);
    expect(DraftQueueItem.safeParse({ ...row, persona: { state: "READY", band: "MEDIUM", overall: 78 } }).success).toBe(true);
    expect(DraftQueueItem.safeParse({ ...row, persona: { state: "READY", band: "MEDIUM", overall: 101 } }).success).toBe(false);
    expect(DraftPersonaSummary.safeParse({ state: "PENDING", band: null, overall: null }).success).toBe(true);
    expect("persona" in DraftView.shape).toBe(true);
  });
});

describe("the scoring task and the API", () => {
  it("has a pending, a done and a failed answer", () => {
    expect(PersonaScorePending.safeParse({ status: "waiting_for_ai", task_id: UUID, message: "Waiting for the AI step" }).success).toBe(true);
    expect(PersonaTaskStatus.safeParse({ status: "waiting_for_ai", task_id: UUID, message: "Waiting", last_error: "Try again" }).success).toBe(true);
    expect(PersonaTaskStatus.safeParse({ status: "failed", error: { code: "AI_ERROR", message: "No answer" } }).success).toBe(true);
    expect(PersonaTaskStatus.safeParse({ status: "done" }).success).toBe(false);
  });

  it("takes an empty body to start a scoring", () => {
    expect(ScorePersonasInput.safeParse({}).success).toBe(true);
  });

  it("scores only a valid draft that a person has not finished with", () => {
    expect([...PERSONA_SCOREABLE_STATES].sort()).toEqual(["APPROVED", "DRAFT_READY", "EDITED"]);
    for (const s of DraftState.options) expect(canScorePersonas(s)).toBe(PERSONA_SCOREABLE_STATES.includes(s));
    for (const s of ["GENERATING", "VALIDATING", "REGENERATING", "REJECTED", "REVOKED", "VOIDED", "EXPORTED", "SENT", "NEEDS_RESOLUTION"] as const) expect(canScorePersonas(s)).toBe(false);
  });

  it("writes audit actions that never name a send or carry text", () => {
    expect([...PERSONA_AUDIT_ACTIONS]).toEqual(["PERSONA_SCORE_REQUESTED", "PERSONA_SCORE_READY", "PERSONA_SCORE_FAILED"]);
    for (const a of PERSONA_AUDIT_ACTIONS) expect(a).not.toMatch(/(^|_)(SEND|SENT)(_|$)/);
  });
});
