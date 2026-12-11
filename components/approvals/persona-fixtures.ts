/**
 * Shared test data for the CR-014 screens (used only by tests). Every number comes from `computePersonaResult`, like the server's, so a fixture can never
 * show a score the contract would not produce.
 */
import { computePersonaResult, PERSONA_CRITERIA, PERSONA_LOW_WARNING, PERSONA_SCORE_LABEL, type PersonaScoreProposal, type PersonaScoreView } from "@/lib/contracts/persona-score";

export const DRAFT_ID = "00000000-0000-4000-8000-000000000002";
export const TASK_ID = "00000000-0000-4000-8000-0000000000a1";

type Ratings = readonly [number, number, number, number];

export function proposalOf(readers: readonly { role: string; from?: "ICP" | "AI"; ratings: Ratings; comment?: string; priority?: string; concern?: string }[]): PersonaScoreProposal {
  return {
    personas: readers.map((r, i) => ({
      role: r.role,
      role_from: r.from ?? (i < 3 ? "ICP" : "AI"),
      priority: r.priority ?? `Priority of reader ${i + 1}`,
      concern: r.concern ?? `Concern of reader ${i + 1}`,
      ratings: PERSONA_CRITERIA.map((criterion, c) => ({ criterion, rating: r.ratings[c] })),
      comment: r.comment ?? `Comment of reader ${i + 1}`,
    })),
  };
}

const ROLES = ["Head of Recruitment", "Operations Director", "Finance Director", "Fleet Manager", "HR Business Partner"];

/** Five readers; `all` gives each the same four ratings. */
export const readers = (...sets: Ratings[]) => proposalOf(ROLES.map((role, i) => ({ role, ratings: sets[i % sets.length] })));

/** All 4s: every reader 75, overall 75, lowest 75: HIGH. */
export const HIGH_PROPOSAL = readers([4, 4, 4, 4]);
/** Overall 55, lowest 50: MEDIUM (the boundary: 55 and 40). */
export const MEDIUM_PROPOSAL = readers([4, 3, 3, 3], [4, 3, 3, 3], [4, 3, 3, 3], [4, 3, 3, 3], [3, 3, 3, 3]);
/** Overall 25: LOW. */
export const LOW_PROPOSAL = readers([2, 2, 2, 2]);

export function scoreView(proposal: PersonaScoreProposal | null = MEDIUM_PROPOSAL, over: Partial<PersonaScoreView> = {}): PersonaScoreView {
  const result = proposal ? computePersonaResult(proposal) : null;
  return {
    draft_id: DRAFT_ID,
    draft_version: 1,
    state: result ? "READY" : "NOT_SCORED",
    result,
    scored_at: result ? "2026-12-11T10:00:00.000Z" : null,
    label: PERSONA_SCORE_LABEL,
    warning: result?.band === "LOW" ? PERSONA_LOW_WARNING : null,
    failure: null,
    scorings_used: result ? 1 : 0,
    scorings_max: 3,
    can_score: true,
    ...over,
  };
}
