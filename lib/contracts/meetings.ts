/**
 * CR-018 phase F4: the booking link (owner decision of 2026-12-16: a booking link first, Google Calendar later in its own change request).
 *
 * The Autopilot settings carry `booking_link` (see `autopilot.ts`): one https link to the owner's Cal.com or Calendly page. The AI that answers an interested reply shares THIS link and no
 * other link (reply rule R1); it does not propose exact times in F4a. A meeting is counted as booked when the prospect says so in a reply (class MEETING_CONFIRMED) or when a person records the outcome
 * MEETING; both set the outreach outcome MEETING (the system's one has `outcome_source` "autopilot" and no `outcome_by`). No calendar login is stored anywhere in F4a.
 */

export const BOOKING_LINK_MAX_CHARS = 300;
export const BOOKING_LINK_MESSAGE = "Paste the https link of your booking page, like https://cal.com/your-name or https://calendly.com/your-name.";

/**
 * Turns what an Admin pasted into the stored form, or null when it is not a safe booking link: https only; a host name (not an IP address, not "localhost", at least one dot); no user name or password;
 * no port other than 443; no empty host label (`a..b`, a leading or trailing dot); no fragment; at most `BOOKING_LINK_MAX_CHARS`; no space or control character. The query part is kept as pasted (some booking pages need it). Pure; used by the server and the screen.
 */
export function normalizeBookingLink(input: string): string | null {
  const raw = input.trim();
  if (raw.length === 0 || raw.length > BOOKING_LINK_MAX_CHARS || /[\s\u0000-\u001f\u007f]/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username !== "" || u.password !== "" || u.hash !== "") return null;
  if (u.port !== "" && u.port !== "443") return null;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || !host.includes(".") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.startsWith("[") || host.endsWith(".")) return null;
  // the same host rule as the database check (autopilot_settings_booking_link_chk): labels of letters, digits and hyphens, at least two, none empty (no double dot, no leading or trailing dot)
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  return `https://${host}${u.pathname}${u.search}`;
}
