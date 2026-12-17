/**
 * CR-018 phase F2: the companion finds the person to write to (project-docs/cr018-kickoff.md, owner decision A4, 2026-12-16). Written by the coordinator.
 *
 * The task kind FIND_CONTACTS and its result are defined in `linkedin.ts` (`ClaimedTask`, `PersonCard`, `CompanionResult`, `doneShapeFitsKind`). This file holds the server-side rules.
 *
 *  - WHO QUEUES IT: a Reviewer or Admin ("Find people" on the company page: `POST /api/linkedin/tasks` with `{ kind: "FIND_CONTACTS", company_id }`), or the Autopilot tick for a
 *    RESEARCHED company that has no saved contact, when the organization's Autopilot setting `find_contacts` is on. Never for a company that is suppressed, blocked, on hold, a
 *    record in Germany or with a blank country (a search collects personal data; the consent rule excludes Germany from Autopilot), never while the LinkedIn companion is off,
 *    paused or stopped. At most one FIND_CONTACTS task is live per company; after one finished (found or not) the company is searched again only after `FIND_RETRY_DAYS`.
 *  - WHAT THE COMPANION GETS: the company's name and the ICP's job-title phrases (`title_keywords`, from the active ICP's `decision_roles`, lower-cased, at most six, each 2 to 60 characters).
 *    No person, no profile link. WHAT IT RETURNS: at most five cards (name, headline, profile link); nothing else from the page.
 *  - WHAT THE SERVER DOES WITH THE RESULT (all in code, never by the AI): validates every card (`PersonCard`); drops cards whose link is not a personal profile link; drops duplicates of a
 *    contact the company already has; picks ONE best card with `pickBestCard` below; saves that one as a contact (source "companion_search", `added_by` null, connection state
 *    NOT_CONNECTED, the company's contact maximum respected) and DISCARDS the other cards. A card is a candidate only when its headline matches a title phrase AND names the company
 *    (`pickBestCard`: the people search is a keyword search over all of LinkedIn, so the company check is what keeps the system from writing to a stranger). If no card qualifies, nothing is saved (`NO_MATCH`).
 *    Audit rows (`LINKEDIN_PEOPLE_SEARCHED`, `LINKEDIN_CONTACT_FOUND`) hold ids and counts only: never a name, headline or link.
 *  - LIMITS: `search_daily`, `search_hourly` (LinkedinLimits) are checked by the server on every claim like every other limit; a search uses one of the day's reads.
 *  - REHEARSAL: a rehearsal claim of a FIND_CONTACTS task opens the people page, counts the cards and reports REHEARSED; the server writes nothing.
 */
import { LINKEDIN_FIND_MAX_TITLES, LINKEDIN_FIND_TITLE_MAX_CHARS } from "./linkedin";

/** After a finished search of a company (found or not) the Autopilot does not search it again for this many days. */
export const FIND_RETRY_DAYS = 30;
/** A FIND_CONTACTS task that has not been claimed for this long is cancelled by the housekeeping (the company becomes searchable again). */
export const FIND_QUEUE_EXPIRY_HOURS = 48;

/** Why a search saved nobody (the task is still COMPLETED; the code is in the task's `result_code` extension `find_outcome` and in the audit details). */
export const FIND_OUTCOMES = ["SAVED", "NO_CARDS", "NO_MATCH", "ALL_DUPLICATES", "CONTACT_LIMIT"] as const;
export type FindOutcome = (typeof FIND_OUTCOMES)[number];

/** Turns the ICP's decision roles into the search phrases: trimmed, lower-cased, at most 60 characters, unique, at most six. Pure. */
export function titleKeywordsFromRoles(roles: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of roles) {
    const t = r.trim().toLowerCase().replace(/\s+/g, " ").slice(0, LINKEDIN_FIND_TITLE_MAX_CHARS).trim();
    if (t.length >= 2 && !out.includes(t)) out.push(t);
    if (out.length === LINKEDIN_FIND_MAX_TITLES) break;
  }
  return out;
}

/** One card as the picker sees it. */
export interface PickableCard {
  name: string;
  headline: string;
}

const LEGAL_SUFFIXES = new Set(["ltd", "limited", "llc", "inc", "incorporated", "corp", "corporation", "co", "company", "plc", "gmbh", "ag", "kg", "ug", "sa", "sas", "sarl", "bv", "nv", "srl", "spa", "ab", "as", "oy", "pty", "the", "and", "group", "holding", "holdings"]);

/** The words of a company name that identify it: lower case, without legal endings (Ltd, GmbH, Inc ...), the words "the", "and", "group" and "holding(s)". Pure. */
export function companyNameWords(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0 && !LEGAL_SUFFIXES.has(w));
}

/**
 * The best card, or null when none qualifies. A card qualifies only when (1) its headline names the company: every identifying word of `companyName` (see `companyNameWords`; a name with no
 * identifying word never matches) is a whole word of the headline, and (2) it matches at least one title phrase: the headline contains every word of the phrase (whole words, case-insensitive).
 * The score is the number of phrases that match, then the position of the first matching phrase (earlier in the ICP's list is better), then the card's own position (the search page's
 * ranking). Pure: the same cards, phrases and name always give the same pick.
 */
export function pickBestCard<T extends PickableCard>(cards: readonly T[], titleKeywords: readonly string[], companyName: string): T | null {
  const words = (s: string): string[] => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const wanted = companyNameWords(companyName);
  if (wanted.length === 0) return null;
  let best: { card: T; matches: number; first: number; pos: number } | null = null;
  cards.forEach((card, pos) => {
    const head = new Set(words(card.headline));
    if (!wanted.every((w) => head.has(w))) return;
    let matches = 0;
    let first = Number.POSITIVE_INFINITY;
    titleKeywords.forEach((phrase, i) => {
      const w = words(phrase);
      if (w.length > 0 && w.every((x) => head.has(x))) {
        matches += 1;
        if (i < first) first = i;
      }
    });
    if (matches === 0) return;
    if (!best || matches > best.matches || (matches === best.matches && (first < best.first || (first === best.first && pos < best.pos)))) best = { card, matches, first, pos };
  });
  return best ? (best as { card: T }).card : null;
}
