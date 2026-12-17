/**
 * CR-012 Home dashboard: the activity series and today's counts (kickoff decisions 2, 5 and 6, plan 4.2, AC67).
 * All roles. The organisation id always comes from the session; the route calls `requireUser()` before anything reads the clock.
 */
import { ActivityResponse, CompanyStatus, DashboardSummary, type ActivityQuery } from "@/lib/contracts";
import { activityEvents, buildActivity, compareRange, fetchWindow, type DateRange } from "@/lib/domain/activity";
import { leadsTotalOf } from "@/lib/domain/outreach";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { readLinkedinHomeNumbers } from "./linkedin-home-service";
import { outreachNumbersOf, readOutreachCounters } from "./outreach-service";

/** GET /api/dashboard/activity: buckets per local day or Monday week in the viewer's time zone, with the earlier period when compared. */
export async function getActivity(ctx: SessionContext, query: ActivityQuery): Promise<ActivityResponse> {
  const { store } = await getDeps();
  const now = new Date();
  const ranges = compareRange(query.from, query.to, query.compare);
  const load = async (range: DateRange) => {
    const w = fetchWindow(range);
    return activityEvents(await store.loadActivitySources(ctx.org.id, w.since, w.until));
  };
  const [current, previous] = await Promise.all([load(ranges.current), ranges.previous ? load(ranges.previous) : Promise.resolve(null)]);
  // Parsed against the contract, so a response that breaks its rules (gaps, totals, the earlier period) fails loudly instead of misleading.
  return ActivityResponse.parse(buildActivity({ query, current, previous, now }));
}

/**
 * GET /api/dashboard/summary: companies per status (every status, 0 when none), the total, open holds and active research, and (CR-015) the outreach numbers
 * (leads, contacted, replied, meetings, follow-ups due), all counted from the business tables. The outreach numbers are left out when they cannot be read.
 * CR-016 phase E2: and the LinkedIn companion's numbers (`linkedin`: the switch, the pause, companies asked and connected, tasks waiting and stopped, messages delivered today), numbers
 * only, for every role; also left out when they cannot be read.
 */
export async function getSummary(ctx: SessionContext): Promise<DashboardSummary> {
  const { store } = await getDeps();
  const now = new Date();
  const [counts, outreach, linkedin] = await Promise.all([store.loadDashboardCounts(ctx.org.id), readOutreachCounters(store, ctx.org.id), readLinkedinHomeNumbers(store, ctx.org.id)]);
  const byStatus = Object.fromEntries(CompanyStatus.options.map((s) => [s, counts.byStatus[s] ?? 0])) as Record<CompanyStatus, number>;
  return DashboardSummary.parse({
    companies_by_status: byStatus,
    companies_total: Object.values(byStatus).reduce((a, b) => a + b, 0),
    holds_open: counts.holdsOpen,
    research_active: counts.researchActive,
    ...(outreach ? { outreach: outreachNumbersOf(outreach, leadsTotalOf(byStatus)) } : {}),
    ...(linkedin ? { linkedin } : {}),
    as_of: now.toISOString(),
  });
}
