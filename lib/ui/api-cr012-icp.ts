/**
 * CR-012 additions for the ICP and Offers pages (decision 15, approved at G3). Pure helpers, no React, no fetch: the routes are the existing
 * `GET /api/icp` and `GET /api/offers` (see `api.getIcp` / `api.getOffers`), which now may carry three extra fields. Every helper hides its
 * piece gracefully when the field is absent (an older server, another role), so a page never shows a made-up number.
 *
 *  - `created_by_email` on every ICP version (ICP choice H1): who saved it, as an email, for every role.
 *  - `website_reads: { used, limit }` on the ICP state, sent to admins only (ICP choices "show website reads" and C1).
 *  - `drafts: { used, limit }` on the offers state (Offers choice D1), shown to admins only.
 */
import type { IcpState, IcpVersion } from "@/lib/contracts/icp";
import type { OffersState } from "@/lib/contracts/offers";
import type { UsageLast24Hours } from "@/lib/contracts/status";

export type Usage = UsageLast24Hours;

/** The website-reads count for the page, or null when it must stay hidden: not an admin, or the server did not send it. */
export function websiteReadsFor(state: Pick<IcpState, "website_reads"> | null | undefined, isAdmin: boolean): Usage | null {
  return isAdmin && state?.website_reads ? state.website_reads : null;
}

/** The offer-drafts count for the page, or null when it must stay hidden (not an admin, or the field is absent). */
export function draftsFor(state: Pick<OffersState, "drafts"> | null | undefined, isAdmin: boolean): Usage | null {
  return isAdmin && state?.drafts ? state.drafts : null;
}

/** "0 of 5 website reads used in the last 24 hours" (ICP step heading and the Create / Read again button). */
export const readsLine = (u: Usage): string => `${u.used} of ${u.limit} website reads used in the last 24 hours`;

/** "0 of 10 offer drafts used in the last 24 hours" (beside Regenerate all three). */
export const draftsLine = (u: Usage): string => `${u.used} of ${u.limit} offer drafts used in the last 24 hours`;

/** The figure on its own, for the label line above a bar: "0 of 5". */
export const usageFigure = (u: Usage): string => `${u.used} of ${u.limit}`;

/** True when no more reads (or drafts) can start: the bar is full. */
export const usageFull = (u: Usage): boolean => u.used >= u.limit;

/**
 * The confirm step before "Read my website again" (ICP choice C1). The first paragraph says what the read does; the second says what it
 * costs. Without the reads count (`usage` null) the second paragraph leaves out the sentence "{n} are used so far".
 */
export function readAgainConfirmLines(opts: { newVersion: number; shownVersion: number | null; usage: Usage | null; limit?: number }): [string, string] {
  const limit = opts.usage?.limit ?? opts.limit ?? 5;
  const keep = opts.shownVersion === null ? "" : ` Changes made on this page and your niche are not carried over to it; they stay in version ${opts.shownVersion}.`;
  const cost = `It uses one of the ${limit} website reads your organization has in 24 hours.`;
  return [`This reads your website now and saves the result as version ${opts.newVersion}.${keep}`, opts.usage ? `${cost} ${opts.usage.used} are used so far.` : cost];
}

/**
 * Who saved an ICP version, for the history (ICP choice H1): the words for how it was made and, when the server sent it, the saver's email.
 * "Changed on this page" replaces "Edited by you", because another admin may have saved it. The internal `created_by` id is never shown.
 */
export function savedBy(v: Pick<IcpVersion, "source" | "created_by_email">): { how: string; email: string | null } {
  const email = v.created_by_email?.trim();
  return { how: v.source === "website" ? "Read from your website" : "Changed on this page", email: email ? email : null };
}
