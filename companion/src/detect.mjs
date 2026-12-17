/**
 * What stops the program. From the visible page state ONLY (the path of the page, the presence of a password field or a CAPTCHA frame, and the text of LinkedIn's own alert boxes), it recognizes:
 * a login page, a security check or CAPTCHA, a restriction notice, a limit message, a profile that does not exist, and a page that is not on the allowed host.
 *
 * Each one maps to a NEEDS_PERSON code of the contract. The program stops at once and reports it: it never tries to get past any of them (no login, no solving, no waiting-and-retrying around a
 * limit). The text that was read is compared and thrown away; only the code leaves this function.
 */
import { isAllowedOrigin } from "./linkedin-urls.mjs";
import { PATHS, PHRASES } from "./selectors.mjs";

const anyMatch = (patterns, value) => patterns.some((re) => re.test(value));

/**
 * @param {import("./browser-port.mjs").BrowserPort} port
 * @param {{ allowOrigin?: string | null }} [options]
 * @returns {Promise<null | { code: string, reason: string }>}  null when nothing stops the program; `reason` is a short fixed label for the person's screen (never page text)
 */
export async function detectBlocker(port, options = {}) {
  const where = await port.location();
  if (!isAllowedOrigin(where.origin, options.allowOrigin ?? null)) return { code: "PAGE_NOT_AS_EXPECTED", reason: "the browser is on another site" };
  const path = where.path;
  if (anyMatch(PATHS.login, path)) return { code: "LOGIN_NEEDED", reason: "the login page is shown" };
  if (anyMatch(PATHS.restricted, path)) return { code: "RESTRICTION_NOTICE", reason: "a restriction page is shown" };
  if (anyMatch(PATHS.challenge, path)) return { code: "CHALLENGE_SHOWN", reason: "a security check page is shown" };
  if (anyMatch(PATHS.notFound, path)) return { code: "CONTACT_NOT_FOUND", reason: "the profile page does not exist" };

  const seen = await port.read(["loginField", "challengeMarker", "noticeText"]);
  if (seen.loginField.visible) return { code: "LOGIN_NEEDED", reason: "a password field is shown" };
  // A CAPTCHA a person can see stops the program. A hidden element whose id only contains "captcha" (LinkedIn pages carry invisible bot-protection frames) shows the person nothing, so it is not a check (2026-12-17: it stopped the first real message although no check was on screen).
  if (seen.challengeMarker.visible) return { code: "CHALLENGE_SHOWN", reason: "a CAPTCHA is shown" };
  const notices = seen.noticeText.texts;
  if (notices.some((t) => anyMatch(PHRASES.challenge, t))) return { code: "CHALLENGE_SHOWN", reason: "a security check message is shown" };
  if (notices.some((t) => anyMatch(PHRASES.restriction, t))) return { code: "RESTRICTION_NOTICE", reason: "a restriction message is shown" };
  if (notices.some((t) => anyMatch(PHRASES.rateLimit, t))) return { code: "RATE_LIMIT_MESSAGE", reason: "a limit message is shown" };
  return null;
}
