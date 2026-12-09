/**
 * The Home Insights card (CR-012 kickoff decision 10, Home board "Insights card", page choices Home 13, 23, 25). Plain code:
 * up to three facts that are true of the organisation's own numbers, each linking to the filtered page. No AI, nothing random,
 * nothing moves by itself.
 *
 * Which facts and in which order (choice G1): decisions waiting, a shortlist waiting, research failed. A fact is left out when
 * its count is 0. Researchers read neutral words where only admins and reviewers can act (choice Z1).
 */
import type { CompanyStatus, Role } from "@/lib/contracts/status";
import type { DiscoveryState } from "@/lib/contracts/discovery";
import type { InsightItem } from "@/components/ui/InsightCard";
import { can } from "./permissions";
import { searchWhen } from "./home";

export type StatusCounts = Partial<Record<CompanyStatus, number>>;

export interface InsightInputs {
  /** Today's counts by status (GET /api/dashboard/summary). */
  byStatus: StatusCounts;
  /** The latest company search with its shortlist (GET /api/discovery), or null when it could not be read. */
  discovery: DiscoveryState | null;
  roles: readonly Role[];
  tz: string;
  /** Today's date in the viewer's time zone, for "today at 08:55". */
  today: string;
}

export const INSIGHTS_MAX = 3;

const count = (n: number | undefined): number => (typeof n === "number" && n > 0 ? n : 0);

/** The contact check removed a company when it has a contact row that did not match and the company is out of the list. */
export function removedByContactCheck(candidates: DiscoveryState["candidates"]): number {
  return candidates.filter((c) => c.removed && c.fit.some((f) => f.criterion === "contact" && !f.matched)).length;
}

/** A shortlist waits for an admin when the search finished, is not out of date and still has companies in it. */
export function shortlistWaiting(discovery: DiscoveryState | null): { kept: number; shortlisted: number; checkRemoved: number; startedAt: string } | null {
  if (!discovery?.run || discovery.run.status !== "SHORTLISTED" || discovery.stale) return null;
  const kept = discovery.candidates.filter((c) => !c.removed).length;
  if (kept === 0) return null;
  return { kept, shortlisted: discovery.run.counts.shortlisted, checkRemoved: removedByContactCheck(discovery.candidates), startedAt: discovery.run.created_at };
}

/** The facts for the card, in the approved order, at most three. An empty list means "Nothing needs your attention right now." */
export function homeInsights(input: InsightInputs): InsightItem[] {
  const items: InsightItem[] = [];
  const reviewer = can(input.roles, "review");

  const resolve = count(input.byStatus.NEEDS_RESOLUTION);
  if (resolve > 0) {
    items.push({
      key: "needs-resolution",
      value: resolve,
      heading: resolve === 1 ? "company needs resolution" : "companies need resolution",
      body: reviewer
        ? "Each needs a person: sources disagree, the name doesn't match, or the draft failed our checks. Review them to finish research."
        : "Each needs a person: sources disagree, the name doesn't match, or the draft failed our checks. A reviewer or admin decides.",
      link: { href: "/companies?status=NEEDS_RESOLUTION", label: reviewer ? "Review conflicts" : "See these companies" },
    });
  }

  const waiting = shortlistWaiting(input.discovery);
  if (waiting) {
    const when = searchWhen(waiting.startedAt, input.tz, input.today, "sentence");
    const removed = waiting.checkRemoved > 0 ? ` and the contact check removed ${waiting.checkRemoved}` : "";
    items.push({
      key: "shortlist-waiting",
      value: waiting.kept,
      heading: waiting.kept === 1 ? "company is waiting on your shortlist" : "companies are waiting on your shortlist",
      body: `Your search ${when} shortlisted ${waiting.shortlisted}${removed}. Nothing is researched until an admin confirms the shortlist.`,
      link: { href: "/discover", label: "Open the shortlist" },
    });
  }

  const failed = count(input.byStatus.FAILED);
  if (failed > 0) {
    items.push({
      key: "research-failed",
      value: failed,
      heading: failed === 1 ? "company failed research" : "companies failed research",
      body: "Research could not finish for them. Each one can be tried again from its page.",
      link: { href: "/companies?status=FAILED", label: "See failed companies" },
    });
  }

  return items.slice(0, INSIGHTS_MAX);
}
