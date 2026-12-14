/**
 * What the readers of a draft version rated lowest (owner decision P-44, 2026-12-14). Pure: the server puts the result in the next draft job
 * (prompt draft-v3) and the approval page shows the same words beside its "Write again" button.
 *
 * Only numbers computed by code leave this function: the criterion names and their averages over the five readers. No comment, role or other text the
 * AI wrote as a reader is ever passed on, so nothing a persona answer says can reach the draft prompt.
 *
 * A High band gives nothing (there is nothing to improve on). Otherwise every criterion that averaged below READER_WEAK_BELOW is weak, lowest first;
 * when none did (the band is low because one reader was), the single lowest criterion is named so the writer still has one thing to work on.
 */
import { DRAFT_READER_CRITERIA, type DraftReaderFeedback } from "@/lib/contracts/draft";
import type { PersonaScoreResult } from "@/lib/contracts/persona-score";

/** A criterion averaging below 4 of 5 is weak: all 4s is a reader score of 75, the High line (PERSONA_BAND_THRESHOLDS). */
export const READER_WEAK_BELOW = 4;

/** One decimal, so "2.4 of 5" reads the same on the page and in the prompt. */
const oneDecimal = (n: number): number => Math.round(n * 10) / 10;

export function readerFeedbackOf(result: Pick<PersonaScoreResult, "band" | "personas"> | null | undefined, fromVersion: number): DraftReaderFeedback | null {
  if (!result || result.band === "HIGH" || result.personas.length === 0) return null;
  const averages = DRAFT_READER_CRITERIA.map((criterion) => {
    const ratings = result.personas.flatMap((p) => p.ratings.filter((r) => r.criterion === criterion).map((r) => r.rating));
    return { criterion, average: ratings.length > 0 ? oneDecimal(ratings.reduce((a, b) => a + b, 0) / ratings.length) : null };
  }).filter((a): a is { criterion: (typeof DRAFT_READER_CRITERIA)[number]; average: number } => a.average !== null);
  if (averages.length === 0) return null;
  // Lowest first; a tie keeps the rubric's own order (relevance, clarity, trust, action).
  const sorted = [...averages].sort((a, b) => a.average - b.average);
  const below = sorted.filter((a) => a.average < READER_WEAK_BELOW);
  return { from_version: fromVersion, band: result.band, weak: below.length > 0 ? below : sorted.slice(0, 1) };
}
