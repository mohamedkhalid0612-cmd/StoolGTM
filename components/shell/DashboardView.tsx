"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CircleAlert, Plus } from "lucide-react";
import type { ActivityResponse, DashboardSummary } from "@/lib/contracts/dashboard";
import type { DiscoveryState } from "@/lib/contracts/discovery";
import type { IcpState } from "@/lib/contracts/icp";
import type { Member } from "@/lib/contracts/org";
import type { CompanyStatus } from "@/lib/contracts/status";
import { api } from "@/lib/ui/api";
import { apiCr012 } from "@/lib/ui/api-cr012";
import { pollDelayMs } from "@/lib/ui/discovery";
import { GROUP_OPTIONS, formatRange } from "@/lib/ui/date-range";
import { KPI_CARDS, setupDoneCount, setupSteps, type SetupStep } from "@/lib/ui/home";
import { homeInsights } from "@/lib/ui/insights";
import { can } from "@/lib/ui/permissions";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { BentoSkeleton } from "@/components/ui/BentoSkeleton";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { InsightCard } from "@/components/ui/InsightCard";
import { PillButton, PillSelect } from "@/components/ui/Pill";
import { CompaniesAddedCard, ResearchCard } from "@/components/dashboard/ActivityCards";
import { DateRangeControl, RangeCompareLine } from "@/components/dashboard/DateRangeControl";
import { useHomeRange, useIsPhone, useMediaQuery } from "@/components/dashboard/hooks";
import { KpiCard, type KpiChange, type LoadState } from "@/components/dashboard/KpiCard";
import { AutopilotHomeCard } from "@/components/dashboard/AutopilotCard";
import { LinkedinCard } from "@/components/dashboard/LinkedinCard";
import { OutreachCards } from "@/components/dashboard/OutreachCards";
import { IcpCard, LatestSearchCard, SearchesUsedCard } from "@/components/dashboard/SearchCards";
import { NextStepsCard, SetupChecklistCard } from "@/components/dashboard/SetupCards";
import { useSession } from "./SessionProvider";

/**
 * Home (CR-012 Home board "RedesignHome"; page choices Home 1 to 26). The bento page of the numbers that matter:
 *
 *   header          "Home", the date range (in the page address), Daily / Weekly, Add companies (admins and researchers)
 *   KPI cards       today's counts from GET /api/dashboard/summary; the chips follow the date range (GET /api/dashboard/activity)
 *   Research        the research line and the AI box; Insights (plain rules, no AI) and Next steps beside it
 *   Companies added, Latest search (GET /api/discovery), Searches used, ICP
 *   Setup           a full-width checklist on top until every step is done, then one folded line in Next steps
 *
 * Only the chips and the charts follow the date range; the KPI numbers are counts now. Nothing here estimates or invents a number.
 * Every card has its own loading and error state, so one failed call never blanks the page.
 */
type Load<T> = { status: "loading"; data: T | null } | { status: "ready"; data: T } | { status: "error"; data: null };

const loading = <T,>(): Load<T> => ({ status: "loading", data: null });
const ready = <T,>(data: T): Load<T> => ({ status: "ready", data });
const failed = <T,>(): Load<T> => ({ status: "error", data: null });

/** A load that is refreshing but still holds the last data counts as ready: the card keeps its numbers until the new ones arrive. */
const stateOf = (l: Load<unknown>): LoadState => (l.status === "loading" && l.data !== null ? "ready" : l.status);

const METRIC = { companies: "companies_added", researched: "research_finished", hold: "holds_placed" } as const;

export function DashboardView() {
  const { me, isAdmin } = useSession();
  const range = useHomeRange();
  const phone = useIsPhone();
  const wide = useMediaQuery("(min-width: 1280px)");
  const roles = me?.roles ?? [];
  const canImport = can(roles, "import");
  const canReview = can(roles, "review");

  const [summary, setSummary] = useState<Load<DashboardSummary>>(loading);
  const [icp, setIcp] = useState<Load<IcpState>>(loading);
  const [discovery, setDiscovery] = useState<Load<DiscoveryState>>(loading);
  const [members, setMembers] = useState<Load<Member[]>>(loading);
  const [activity, setActivity] = useState<Load<ActivityResponse>>(loading);
  const [reload, setReload] = useState(0);

  const loadCounts = useCallback(async () => {
    // Each call settles on its own: one that fails shows its card's error and never blocks the others.
    void apiCr012.getDashboardSummary().then((d) => setSummary(ready(d)), () => setSummary(failed()));
    void api.getIcp().then((d) => setIcp(ready(d)), () => setIcp(failed()));
    void api.getDiscovery().then((d) => setDiscovery(ready(d)), () => setDiscovery(failed()));
    if (isAdmin) void api.listMembers().then((d) => setMembers(ready(d.members)), () => setMembers(failed()));
  }, [isAdmin]);

  useEffect(() => {
    // Fetch on mount and on "Try again"; state is set after the await.
    void loadCounts();
  }, [loadCounts, reload]);

  const from = range.state?.from;
  const to = range.state?.to;
  const group = range.state?.group;
  const compare = range.state?.compare;
  const tz = range.tz;
  useEffect(() => {
    if (!from || !to || !group || !compare || !tz) return;
    let cancelled = false;
    // Keep the numbers on screen while the new range loads.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActivity((a) => ({ status: "loading", data: a.data }));
    apiCr012.getDashboardActivity({ from, to, group, compare, tz }).then(
      (d) => !cancelled && setActivity(ready(d)),
      () => !cancelled && setActivity(failed()),
    );
    return () => {
      cancelled = true;
    };
  }, [from, to, group, compare, tz, reload]);

  // While a search runs, ask again (quick at first, then calmer) until it finishes.
  const searching = discovery.status === "ready" && discovery.data.run?.status === "SEARCHING";
  useEffect(() => {
    if (!searching) return;
    let stop = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      attempt += 1;
      try {
        const next = await api.getDiscovery();
        if (stop) return;
        setDiscovery(ready(next));
        if (next.run?.status !== "SEARCHING") return;
      } catch {
        /* keep the last state and look again */
      }
      if (!stop) timer = setTimeout(tick, pollDelayMs(attempt));
    };
    timer = setTimeout(tick, pollDelayMs(0));
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [searching]);

  const today = range.today;
  const timeZone = tz ?? "UTC";
  const summaryState = stateOf(summary);
  const activityState = stateOf(activity);
  const byStatus: Partial<Record<CompanyStatus, number>> = summary.data?.companies_by_status ?? {};
  const icpCurrent = icp.data?.current ?? null;
  const a = activityState === "ready" ? activity.data : null;

  // The checklist waits for the ICP (and, for admins, the member list) so it never flashes the wrong ticks.
  const stepsKnown = icp.status !== "loading" && (!isAdmin || members.status !== "loading");
  const steps: SetupStep[] | null = useMemo(() => {
    if (!stepsKnown || !me || icp.status === "error") return null;
    const hasTeam = members.data?.some((m) => m.user_id !== me.user.id && m.status !== "removed") ?? false;
    return setupSteps({ orgName: me.org.name, isAdmin, icp: icpCurrent, hasTeam });
  }, [stepsKnown, me, icp.status, members.data, isAdmin, icpCurrent]);
  const setupUnfinished = steps !== null && setupDoneCount(steps) < steps.length;

  const insights = useMemo(
    () => (summary.data && today ? homeInsights({ byStatus, discovery: discovery.data, roles, tz: timeZone, today }) : []),
    // `byStatus` and `roles` change only with the summary and the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [summary.data, discovery.data, me, timeZone, today],
  );
  const newOrg = setupUnfinished && (summary.data?.companies_total ?? 0) === 0 && !discovery.data?.run;

  const retry = () => {
    setSummary(loading());
    setIcp(loading());
    setDiscovery(loading());
    setMembers(loading());
    setReload((n) => n + 1);
  };

  if (!range.state || !today || !tz) return <BentoSkeleton label="Loading your numbers…" />;
  const noResearchYet = (summary.data?.companies_total === 0) || (icp.status === "ready" && icpCurrent === null);
  const comparedTo = a?.previous ? formatRange(a.previous, today) : null;
  const anyError = summary.status === "error" || activity.status === "error";
  const anyLoading = summaryState === "loading" || activityState === "loading";

  return (
    <FadeIn>
      <PageHeader
        title="Home"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <DateRangeControl today={today} state={range.state} onApply={(next) => range.update(next)} />
            <PillSelect label="Group the research line by" value={range.state.group} onChange={(g) => range.update({ group: g === "week" ? "week" : "day" })} options={GROUP_OPTIONS} />
            {canImport ? (
              <PillButton variant="accent" icon={Plus} href="/import">
                Add companies
              </PillButton>
            ) : null}
          </div>
        }
      />
      {phone ? <RangeCompareLine today={today} state={range.state} className="-mt-3 mb-5" /> : null}
      {anyLoading ? (
        <p role="status" className="sr-only">
          Loading your numbers…
        </p>
      ) : null}

      {anyError ? (
        <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-[18px] bg-danger-soft p-4 text-sm text-ink">
          <CircleAlert aria-hidden className="size-5 shrink-0 text-danger" />
          <div className="min-w-0 flex-1">
            <p className="m-0 font-semibold">Some numbers could not load.</p>
            <p className="m-0 text-ink-muted">We could not reach the server. Check your connection and try again.</p>
          </div>
          <PillButton variant="surface" size="sm" onClick={retry}>
            Try again
          </PillButton>
        </div>
      ) : null}

      <BentoGrid>
        {setupUnfinished && steps ? (
          <BentoCell>
            <SetupChecklistCard steps={steps} />
          </BentoCell>
        ) : null}

        <div className="col-span-full grid grid-cols-2 gap-4 md:contents">
          {KPI_CARDS.map((def) => {
            const metric = def.key === "resolution" ? null : METRIC[def.key];
            const change: KpiChange | null = a && metric ? { current: a.current.totals[metric], previous: a.previous ? a.previous.totals[metric] : null } : null;
            return (
              <BentoCell key={def.key} span={{ md: 3, xl: 3 }}>
                <KpiCard
                  def={def}
                  canReview={canReview}
                  count={summary.data ? (def.status ? (byStatus[def.status] ?? 0) : summary.data.companies_total) : null}
                  summary={summaryState}
                  change={change}
                  comparedTo={comparedTo}
                  activity={def.key === "resolution" ? "ready" : activityState}
                />
              </BentoCell>
            );
          })}
        </div>

        {/* CR-015: the outreach numbers, drawn only when the server sent them. */}
        <OutreachCards numbers={summary.data?.outreach} />

        {/* CR-016 phase E2: the LinkedIn companion's numbers (numbers only, never a name), drawn only when the server sent them. */}
        <LinkedinCard numbers={summary.data?.linkedin} />

        {/* CR-018 phase F1: the Autopilot card (numbers only), next to the LinkedIn card. It reads its own status and draws nothing until it has it. */}
        <AutopilotHomeCard canSeeHeld={canReview} />

        <BentoCell span={{ md: 6, xl: 8 }}>
          <ResearchCard state={activityState} activity={a} today={today} tz={timeZone} noResearchYet={noResearchYet} chartHeight={wide ? 290 : phone ? 150 : 210} />
        </BentoCell>
        <BentoCell span={{ md: 6, xl: 4 }}>
          <InsightCard
            items={insights}
            state={summaryState === "loading" ? "loading" : summaryState === "error" ? "error" : "ready"}
            emptyText={newOrg ? "Nothing needs your attention yet." : undefined}
            emptyBody={
              newOrg
                ? "Facts show here once you have companies, research or a search. Start with the Setup checklist above."
                : "We check your numbers each time Home loads. A fact shows here when something is waiting."
            }
            errorBody="They need your counts, which could not load."
          />
          {setupUnfinished ? null : <NextStepsCard steps={steps} />}
        </BentoCell>

        <BentoCell span={{ md: 6, xl: 3 }}>
          <CompaniesAddedCard state={activityState} activity={a} today={today} />
        </BentoCell>
        <BentoCell span={{ md: 6, xl: 5 }}>
          <LatestSearchCard state={stateOf(discovery)} discovery={discovery.data} tz={timeZone} today={today} isAdmin={isAdmin} />
        </BentoCell>
        <BentoCell span={{ md: 6, xl: 4 }}>
          <SearchesUsedCard state={stateOf(discovery)} discovery={discovery.data} hasIcp={icp.status === "ready" ? icpCurrent !== null : null} />
          <IcpCard state={stateOf(icp)} icp={icpCurrent} tz={timeZone} isAdmin={isAdmin} />
        </BentoCell>
      </BentoGrid>
    </FadeIn>
  );
}
