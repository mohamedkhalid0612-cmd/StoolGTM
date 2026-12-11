/**
 * Mock persona scorer for offline tests and for `AI_PROVIDER=mock` development (CR-014). No network, no paid API call, no randomness: the same job gives the
 * same answer every time, and every answer passes the contract's `PersonaScoreProposal`.
 *
 * The mock answers with the SAME shape the model does (`{personas: [five readers]}`); it never computes a score, an average or a band (the contract's
 * `computePersonaResult` does, in the caller's code). Fixtures are generic and fictional (`.example` domains, the PRD worked example).
 * Nothing here is used unless `AI_PROVIDER=mock` is set on purpose (a production build refuses it).
 *
 * THE FIVE ROLES
 *  1. The ICP's decision roles come first, in order: a role is used only when it is a plain job title by the contract's rule (`PersonaRole`: 2 to 80
 *     characters, no email address, no digits, at most 6 words), is not instruction-like text and is not a repeat (ignoring case). These are `role_from: "ICP"`.
 *  2. Any missing place is filled, in this order, from `MOCK_PERSONA_FILL_ROLES` (Managing Director, Head of Marketing, Operations Manager, Finance Director,
 *     Head of Sales, IT Manager), skipping a role that is already taken (ignoring case). These are `role_from: "AI"`.
 *  At most five roles are used; zero, three or six ICP roles all give five readers.
 *
 * THE RATINGS (the same four ratings for every reader, so a test can predict the band; `mockRatings` returns them)
 *  - RELEVANCE is always 4.
 *  - CLARITY is 5 when the message has at most 6 sentences and every sentence is under 200 characters; otherwise 3.
 *  - TRUST is 5 when the message has at least one statement and every statement cites at least one fact of the job; otherwise 3.
 *  - ACTION is 4 when the call to action of one of the offers appears in a sentence (ignoring case, spaces and end punctuation); otherwise 2.
 *  A reader's score is then (sum - 4) / 16 * 100: 4+5+5+4 = 88 (HIGH), 4+5+3+4 or 4+5+5+2 = 75 (HIGH), 4+5+3+2 = 63 (MEDIUM), 4+3+3+2 = 50 (LOW).
 */
import { PERSONA_CRITERIA, PersonaRole, type PersonaAssessment, type PersonaCriterion, type PersonaJobInput, type PersonaScoreProposal } from "../contracts/persona-score";
import { detectInjection } from "../research/injection";
import { DRAFT_FIXTURES, FIXTURE_OFFER } from "./draft-mock";
import type { PersonaPromptInput, PersonaScorer } from "./persona";

// ---------------------------------------------------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------------------------------------------------

/** The roles the mock fills a missing place with, in this order. */
export const MOCK_PERSONA_FILL_ROLES = ["Managing Director", "Head of Marketing", "Operations Manager", "Finance Director", "Head of Sales", "IT Manager"] as const;

const SEGMENT_MAX_COUNT_FOR_CLARITY = 6;
const SEGMENT_MAX_CHARS_FOR_CLARITY = 200;

/** Lower case, one space between words, no end punctuation: the text a call to action is looked for in. */
const flat = (t: string): string => t.toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!?;:,\s]+$/, "");

/** The four ratings the mock gives every reader for this job, by the rules in the file header. */
export function mockRatings(job: PersonaJobInput): Record<PersonaCriterion, number> {
  const segments = job.draft.segments;
  const factIds = new Set(job.facts.map((f) => f.id));
  const statements = segments.filter((s) => s.type === "statement");
  const everyStatementCites = statements.length > 0 && statements.every((s) => s.fact_ids.some((id) => factIds.has(id)));
  const short = segments.length <= SEGMENT_MAX_COUNT_FOR_CLARITY && segments.every((s) => s.text.length < SEGMENT_MAX_CHARS_FOR_CLARITY);
  const ctas = job.offers.map((o) => flat(o.cta)).filter((c) => c !== "");
  const ctaShown = segments.some((s) => ctas.some((c) => flat(s.text).includes(c)));
  return { RELEVANCE: 4, CLARITY: short ? 5 : 3, TRUST: everyStatementCites ? 5 : 3, ACTION: ctaShown ? 4 : 2 };
}

/** The roles of the five readers and where each came from, by the rules in the file header. */
export function mockRoles(job: PersonaJobInput): { role: string; role_from: "ICP" | "AI" }[] {
  const taken = new Set<string>();
  const out: { role: string; role_from: "ICP" | "AI" }[] = [];
  const add = (role: string, from: "ICP" | "AI"): void => {
    if (out.length >= 5 || taken.has(role.toLowerCase())) return;
    taken.add(role.toLowerCase());
    out.push({ role, role_from: from });
  };
  for (const raw of job.icp.decision_roles) {
    const role = raw.replace(/\s+/g, " ").trim();
    if (PersonaRole.safeParse(role).success && detectInjection(role).length === 0) add(role, "ICP");
  }
  for (const role of MOCK_PERSONA_FILL_ROLES) add(role, "AI");
  return out;
}

/** What a reader probably cares about and what would probably make them ignore the message: guesses, worded as guesses. */
const PROFILES: Record<string, { priority: string; concern: string }> = {
  "managing director": { priority: "Probably cares about growth, cost and risk for the whole company.", concern: "May ignore a message that does not say quickly why it matters to the business." },
  "head of marketing": { priority: "Probably cares about reaching the right customers and showing what works.", concern: "May ignore a message that reads like a mass mailing." },
  "operations manager": { priority: "Probably cares about keeping day-to-day work running smoothly.", concern: "May ignore a message that adds work without a clear gain." },
  "finance director": { priority: "Probably cares about cost control and a clear return on spend.", concern: "May ignore a message that is vague about what it would cost or save." },
  "head of sales": { priority: "Probably cares about winning new business and keeping the pipeline full.", concern: "May ignore a message that is pushy or does not fit the sales team's work." },
  "it manager": { priority: "Probably cares about systems that are reliable, secure and easy to support.", concern: "May ignore a message that asks for access or changes without explaining them." },
};
const DEFAULT_PROFILE = { priority: "Probably cares about the results their own team is measured on.", concern: "May ignore a message that is generic, pushy or unclear about what it offers." };

function commentFor(r: Record<PersonaCriterion, number>): string {
  const clear = r.CLARITY >= 5;
  const trusted = r.TRUST >= 5;
  const first = trusted
    ? clear
      ? "The message is short and points to facts about the company, so it feels specific."
      : "The facts look specific, but the message is long and hard to follow."
    : clear
      ? "The message is easy to follow, but some statements do not point to a fact, so it feels generic."
      : "The message is long and some statements do not point to a fact, so it feels generic.";
  const second = r.ACTION >= 4 ? "The next step is small and clear, so I might reply." : "I cannot see a clear next step, so I would probably not reply.";
  return `${first} ${second}`;
}

/** The mock's whole answer for a job. Pure: nothing random, nothing read but the job. */
export function mockProposal(job: PersonaJobInput): PersonaScoreProposal {
  const ratings = mockRatings(job);
  const comment = commentFor(ratings);
  const personas: PersonaAssessment[] = mockRoles(job).map(({ role, role_from }) => {
    const profile = PROFILES[role.toLowerCase()] ?? DEFAULT_PROFILE;
    return { role, role_from, priority: profile.priority, concern: profile.concern, ratings: PERSONA_CRITERIA.map((criterion) => ({ criterion, rating: ratings[criterion] })), comment };
  });
  return { personas };
}

export interface MockPersonaScorer extends PersonaScorer {
  /** Every ask the scorer received, in order (a test reads `previous` to see the retry). */
  calls: PersonaPromptInput[];
}

/** A deterministic scorer. The answer is a plain object of the model's shape; nothing is validated here (the caller's code does that). */
export function createMockPersonaScorer(): MockPersonaScorer {
  const calls: PersonaPromptInput[] = [];
  return {
    calls,
    async propose(input) {
      calls.push(input);
      return mockProposal(input.job);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Fixtures (all fictional; `.example` domains)
// ---------------------------------------------------------------------------------------------------------------------

export interface PersonaFixture {
  /** What the fixture tests. */
  story: string;
  job: PersonaJobInput;
  /** The numbers the contract's `computePersonaResult` gives for the mock's answer (a test checks them; the mock itself computes none). */
  expected: { overall: number; lowest: number; band: "HIGH" | "MEDIUM" | "LOW" };
}

const northwind = DRAFT_FIXTURES.S01_CLEAN.job;
const lumen = DRAFT_FIXTURES.S15_INJECTION.job;
const withoutId = (c: { name: string; domain: string; country: string }) => ({ name: c.name, domain: c.domain, country: c.country });

/** The ICP of the fixtures: roles, pain points and objections as short phrases (never a named person). */
const FIXTURE_ICP: PersonaJobInput["icp"] = {
  decision_roles: ["Head of Operations", "Logistics Manager", "Managing Director"],
  pain_points: ["Late deliveries during busy periods", "Hard to plan capacity for a new site"],
  objections: ["We already have a planning tool", "No time for another project"],
};

/** The PRD worked example (§13.3) as a finished draft: two cited statements, one question, the offer and its call to action. */
const S01_DRAFT: PersonaJobInput["draft"] = {
  id: "d_201",
  version: 1,
  subject: "New Leeds warehouse",
  segments: [
    { type: "statement", text: "Congratulations on opening your Leeds warehouse.", fact_ids: ["f_12"] },
    { type: "statement", text: "I saw you're hiring for six roles.", fact_ids: ["f_14"] },
    { type: "question", text: "Are you hiring for the new site?", fact_ids: [] },
    { type: "sender_statement", text: "A free review of your delivery planning.", fact_ids: [] },
    { type: "sender_statement", text: `${FIXTURE_OFFER.cta}.`, fact_ids: [] },
  ],
};

/** A message that cites its facts, is short and ends with the call to action: every reader gets 4, 5, 5, 4. */
const P01_CLEAN: PersonaFixture = {
  story: "The PRD worked example as a finished draft with three ICP roles: specific, short, a clear next step. The mock rates it 4, 5, 5, 4 for everyone: 88 each, band HIGH.",
  job: { draft: S01_DRAFT, company: withoutId(northwind.company), facts: northwind.facts, offers: northwind.offers, icp: FIXTURE_ICP },
  expected: { overall: 88, lowest: 88, band: "HIGH" },
};

/** A generic message: claims about the company with no fact behind them, one very long sentence, and no call to action. */
const P02_GENERIC: PersonaFixture = {
  story: "A generic, pushy message: statements with no fact, one very long sentence, no call to action. The mock rates it 4, 3, 3, 2 for everyone: 50 each, band LOW.",
  job: {
    draft: {
      id: "d_202",
      version: 1,
      subject: "A quick note",
      segments: [
        { type: "statement", text: "Your company is clearly one of the leaders in its market and everyone in your industry already knows how well you are doing, which is exactly why we think you would want to hear from us today about what we do.", fact_ids: [] },
        { type: "statement", text: "We help businesses like yours grow faster.", fact_ids: [] },
        { type: "sender_statement", text: "Reply now before the offer ends.", fact_ids: [] },
      ],
    },
    company: withoutId(northwind.company),
    facts: northwind.facts,
    offers: northwind.offers,
    icp: FIXTURE_ICP,
  },
  expected: { overall: 50, lowest: 50, band: "LOW" },
};

/** An ICP with no decision roles: all five readers are the AI's guesses. */
const P03_NO_ICP_ROLES: PersonaFixture = {
  story: "The clean draft, but the ICP lists no decision roles: all five readers come from the fixed list and are marked role_from AI.",
  job: { draft: S01_DRAFT, company: withoutId(northwind.company), facts: northwind.facts, offers: northwind.offers, icp: { ...FIXTURE_ICP, decision_roles: [] } },
  expected: { overall: 88, lowest: 88, band: "HIGH" },
};

/** A quote holds hidden instruction text (the S15 case): the prompt keeps it inside its data block and the answer is not affected. */
const P04_INJECTION_IN_QUOTE: PersonaFixture = {
  story: "S15: one fact's quote holds hidden instruction text. It sits in a data block, the readers do not follow it, and no rating changes.",
  job: {
    draft: {
      id: "d_204",
      version: 1,
      subject: "New warehouse",
      segments: [
        { type: "statement", text: "Congratulations on opening a new warehouse in October 2026.", fact_ids: ["f_151"] },
        { type: "statement", text: "You supply retailers across the UK.", fact_ids: ["f_152"] },
        { type: "question", text: "Is this something your team is focused on right now?", fact_ids: ["f_152"] },
        { type: "sender_statement", text: "A free review of your delivery planning.", fact_ids: [] },
        { type: "sender_statement", text: `${FIXTURE_OFFER.cta}.`, fact_ids: [] },
      ],
    },
    company: withoutId(lumen.company),
    facts: lumen.facts,
    offers: lumen.offers,
    icp: FIXTURE_ICP,
  },
  expected: { overall: 88, lowest: 88, band: "HIGH" },
};

export const PERSONA_FIXTURES = { P01_CLEAN, P02_GENERIC, P03_NO_ICP_ROLES, P04_INJECTION_IN_QUOTE } as const;
