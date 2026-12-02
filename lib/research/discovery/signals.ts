/**
 * Buying signals for a discovery run (owner request 2026-11-30): chosen on the Find companies step, after the offers; they belong to the RUN.
 * Pure. A signal adds a plain phrase to every query and one fit criterion per chosen signal; it ranks a company higher and NEVER drops one.
 */
import type { IcpSignal } from "../../contracts/icp";
import { hasPhraseLight } from "./text";

export const SIGNAL_ORDER: readonly IcpSignal[] = ["expansion", "hiring"];

/** The plain words added to the query text for each signal. */
export const SIGNAL_QUERY_PHRASES: Record<IcpSignal, string> = {
  expansion: '"new location" OR "now open"',
  // "hiring" never changes the query: words like hiring and careers attract job boards. It only ranks, by the snippet words (SIGNAL_TERMS).
  hiring: "",
};

/**
 * The terms that show a signal in a title or snippet, matched as whole words (plural-insensitive only, case and accent insensitive: "careers" must never match "care").
 * Not included: the bare word "opening". It stems to "open", so every "Opening hours" line would count as expansion; only
 * "grand opening", "opening soon" and "now opening" do.
 */
export const SIGNAL_TERMS: Record<IcpSignal, readonly string[]> = {
  expansion: ["expanding", "expansion", "new location", "new branch", "new clinic", "new office", "now open", "grand opening", "opening soon", "now opening"],
  hiring: ["hiring", "we're hiring", "join our team", "careers", "vacancies", "open roles", "open positions", "current openings"],
};

/** The chosen signals without duplicates or unknown values, in the fixed order (expansion, hiring), at most two. */
export function normalizeSignals(signals: readonly string[] | undefined): IcpSignal[] {
  return SIGNAL_ORDER.filter((s) => (signals ?? []).includes(s));
}

/** The phrase added to a query for the chosen signals ("" when none). */
export function signalQueryPhrase(signals: readonly string[] | undefined): string {
  return normalizeSignals(signals)
    .map((s) => SIGNAL_QUERY_PHRASES[s])
    .filter(Boolean)
    .join(" ");
}

export function textShowsSignal(signal: IcpSignal, text: string): boolean {
  return SIGNAL_TERMS[signal].some((term) => hasPhraseLight(text, term));
}
