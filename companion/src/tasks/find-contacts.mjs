/**
 * FIND_CONTACTS (CR-018 phase F2, owner decision A4): look for the people of ONE company that fit the ICP's job titles, on ONE people-search page, and report up to five result cards.
 *
 * WHAT IT DOES, in this order:
 *   1. The claim must fit (company name, 1 to 6 title phrases, max_results 5). If it does not, FAILED / UNEXPECTED_ERROR and no page is opened.
 *   2. ONE search address is built from the company name and the title phrases (linkedin-urls.mjs `buildPeopleSearchUrl`: percent-encoded, refuses empty and over-long input) and opened.
 *   3. A login page, a security check, a restriction notice, a limit message, a wrong site or a page that is not the people-search page ends the task as NEEDS_PERSON with the matching code. The
 *      program never retries, never solves a check and never goes around a limit (P4). The same looks are repeated while it waits for the list, and once more before the cards are read.
 *   4. It waits for the result list the way the other tasks wait: fixed, plain waits (TIMING.listPolls looks, TIMING.listPollMs apart), no random timing.
 *   5. It reads AT MOST `max_results` cards from this first page: per card the name, the headline and the profile link. It does not scroll, does not go to a second page, does not open a profile.
 *      A card without a name, or whose link is not a personal profile link (a company page, another host, a missing link), is dropped. The same person twice is kept once.
 *   6. DONE / FOUND with 1 to 5 cards, or DONE / NONE_FOUND when the page is fine and no card could be used.
 *
 * WHAT IT NEVER DOES (made true by construction): it runs on a port that cannot click and cannot type (common.mjs `restrictPort`), and this file names no click and no typing. It opens no profile: the
 * only address it ever opens is the search address.
 *
 * A REHEARSAL does the same navigation and counting and reports REHEARSED with no payload. It reads no text and no link of any card (it only counts how many elements match: `read` with
 * `countOnly`), stores nothing, and its note holds numbers only.
 *
 * PRIVACY: names, headlines and links exist only in memory, from the read to the result. No sentence, no error and no log line built here holds any of them. The note of a step holds counts only.
 */
import { detectBlocker } from "../detect.mjs";
import { isPeopleSearchPage, buildPeopleSearchUrl, normalizeProfileLink } from "../linkedin-urls.mjs";
import { CARD_HEADLINE_MAX_CHARS, CARD_NAME_MAX_CHARS, FIND_MAX_CANDIDATES, claimShapeFits, cleanText } from "../protocol.mjs";
import { TIMING } from "../selectors.mjs";
import { done, failed, failureCodeOf, needsPerson, rehearsed, restrictPort, stoppedBy } from "./common.mjs";

const NOT_A_SEARCH_NOTE =
  "A person is needed: the page is not the people-search page, or it shows no list of people and no 'no results' notice, so the program stopped and read nothing. Look at the browser window that stays open. Nothing was clicked.";

/**
 * Turns the raw cards of a page into the cards of a result: a card without a usable name or without a personal profile link is dropped, a repeated person is kept once, the text is cleaned and cut
 * (name 120, headline 220 characters), at most five cards remain, and each card has exactly the three fields name, headline and profile_url. Pure.
 * @param {{ name?: unknown, headline?: unknown, href?: unknown }[]} rawCards
 * @param {string | null} [allowOrigin]
 * @returns {{ name: string, headline: string, profile_url: string }[]}
 */
export function cardsToCandidates(rawCards, allowOrigin = null) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(rawCards) ? rawCards : []) {
    const profileUrl = normalizeProfileLink(raw?.href, allowOrigin);
    const name = cleanText(raw?.name, CARD_NAME_MAX_CHARS);
    if (profileUrl === null || name === "" || seen.has(profileUrl)) continue;
    seen.add(profileUrl);
    out.push({ name, headline: cleanText(raw?.headline, CARD_HEADLINE_MAX_CHARS), profile_url: profileUrl });
    if (out.length === FIND_MAX_CANDIDATES) break;
  }
  return out;
}

/** @param {import("./common.mjs").StepContext} ctx @returns {Promise<import("./common.mjs").StepOutcome>} */
export async function runFindContacts(ctx) {
  const { task } = ctx;
  const allowOrigin = ctx.allowOrigin ?? null;
  try {
    // 1 and 2. The claim must fit, and the one search address must be buildable. Nothing is opened otherwise.
    if (!claimShapeFits(task)) return failed(ctx, "UNEXPECTED_ERROR", "The dashboard handed out a search this program cannot read, so nothing was opened.");
    const target = buildPeopleSearchUrl(task.company_name, task.title_keywords, allowOrigin);
    if (target === null) return failed(ctx, "UNEXPECTED_ERROR", "The search words were empty or too long, so nothing was opened.");

    // This port can open and look, and nothing else: no click, no typing.
    const port = restrictPort(ctx.port, []);
    const blockerOf = () => detectBlocker(port, { allowOrigin });

    // 3. Open the one address and look for a blocker.
    await port.open(target);
    let blocker = await blockerOf();
    if (blocker) return stoppedBy(ctx, blocker);
    if (!isPeopleSearchPage(await port.location(), allowOrigin)) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", NOT_A_SEARCH_NOTE);

    // 4. Wait for the list: fixed looks, fixed waits, and the same blockers on every look.
    let seen;
    for (let look = 1; ; look += 1) {
      seen = await port.read(["resultList", "resultEmpty", "resultCard"], { countOnly: true });
      if (seen.resultCard.count > 0 || seen.resultEmpty.visible || look >= TIMING.listPolls) break;
      await ctx.sleep(TIMING.listPollMs);
      blocker = await blockerOf();
      if (blocker) return stoppedBy(ctx, blocker);
    }
    blocker = await blockerOf();
    if (blocker) return stoppedBy(ctx, blocker);
    if (!isPeopleSearchPage(await port.location(), allowOrigin)) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", NOT_A_SEARCH_NOTE);

    const shown = seen.resultCard.count;
    if (shown === 0 && !seen.resultList.present && !seen.resultEmpty.visible) return needsPerson(ctx, "PAGE_NOT_AS_EXPECTED", NOT_A_SEARCH_NOTE);

    // A rehearsal counts and stops: no card is read out.
    if (ctx.rehearse) {
      await port.read(["resultCardName", "resultCardHeadline", "resultCardLink"], { countOnly: true });
      return rehearsed(
        shown === 0
          ? "the people-search page is there and shows no result. A real run would report that nobody was found. Nothing was read out, clicked or stored."
          : `the people-search page is there and shows ${shown} result card${shown === 1 ? "" : "s"}. A real run would read the first ${Math.min(shown, task.max_results)}. Nothing was read out, clicked or stored.`,
        { outcome: "DONE", code: shown === 0 ? "NONE_FOUND" : "FOUND" },
      );
    }

    // 5 and 6. Read at most max_results cards of this first page and keep the ones that can be used.
    if (shown === 0) return done(ctx, "NONE_FOUND", "The search page showed no result.");
    const candidates = cardsToCandidates(await port.readCards(task.max_results), allowOrigin);
    if (candidates.length === 0) return done(ctx, "NONE_FOUND", `The search page showed ${shown} result card${shown === 1 ? "" : "s"}, and none of them could be used.`);
    return done(ctx, "FOUND", `The search page showed ${shown} result card${shown === 1 ? "" : "s"}, and ${candidates.length} could be used.`, { candidates });
  } catch (error) {
    return failed(ctx, failureCodeOf(error), "The search stopped because of an error in the browser. Nothing was clicked.");
  }
}
