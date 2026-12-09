import { BentoCard } from "@/components/ui/bento/BentoCard";
import { DotMatrix } from "@/components/ui/charts/DotMatrix";
import { StepLineChart } from "@/components/ui/charts/StepLineChart";
import { DeltaChip, KpiLine, KpiValue } from "@/components/ui/Kpi";
import type { ActivityResponse } from "@/lib/contracts/dashboard";
import { formatRange } from "@/lib/ui/date-range";
import { metricSeries, partialNote, researchSummary, showsChip, weekdayDays } from "@/lib/ui/home";
import { AskDock } from "./AskDock";
import type { LoadState } from "./KpiCard";
import { Block, Dashed, PHONE_CARD } from "./parts";

/**
 * The research line and the weekday dots (CR-012 Home board "Research finished", "Companies added"; page choices Home 7 to 10, L1, P1).
 * Both follow the date range of the page. The AI box sits inside the research card, under the chart, as drawn.
 */

function Notes({ notes }: { notes: readonly string[] }) {
  if (notes.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {notes.map((n) => (
        <p key={n} className="m-0 text-xs text-ink-muted">
          {n}
        </p>
      ))}
    </div>
  );
}

export function ResearchCard({
  state,
  activity,
  today,
  tz,
  noResearchYet,
  chartHeight,
}: {
  state: LoadState;
  activity: ActivityResponse | null;
  today: string;
  tz: string;
  /** No ICP yet or no companies yet: the empty line says research can start once they exist. */
  noResearchYet: boolean;
  /** 290 px from 1,280 px, 210 px on tablets, 150 px on phones (elements board F). */
  chartHeight: number;
}) {
  const a = state === "ready" ? activity : null;
  const unit = a?.group === "week" ? "week" : "day";
  const total = a?.current.totals.research_finished ?? 0;
  const before = a?.previous?.totals.research_finished ?? null;
  const rangeText = a ? formatRange(a.current, today) : "";
  const comparedText = a?.previous ? formatRange(a.previous, today) : null;
  const compared = before !== null && comparedText !== null && showsChip(total, before);
  const quiet = a !== null && total === 0 && !compared;
  const empty = noResearchYet ? "No research has finished yet. It can start once you have an ICP and companies." : "No research finished in this period.";

  return (
    <BentoCard className={PHONE_CARD} title="Research finished" description={`Per ${state === "ready" && a ? unit : "day"}, any result`} busy={state === "loading"} bodyClassName="gap-4">
      {state === "loading" ? (
        <>
          <Block className="h-10 w-[30%]" />
          <Block className="w-full" style={{ height: chartHeight }} />
        </>
      ) : null}
      {state === "error" ? (
        <>
          <KpiLine>
            <KpiValue value={null} size="md" unknownLabel="Number unavailable" />
          </KpiLine>
          <Dashed role="alert" className="min-h-[10rem]">
            Research activity could not load.
          </Dashed>
        </>
      ) : null}
      {a ? (
        <>
          <div className="flex flex-col gap-3.5">
            <KpiLine className="gap-x-3">
              <KpiValue value={total} size="md" />
              {compared && before !== null && comparedText ? <DeltaChip current={total} previous={before} better="up" comparedTo={comparedText} /> : null}
            </KpiLine>
            <p className="m-0 text-[13px] text-ink-muted">{compared && comparedText ? `vs ${comparedText} (${before?.toLocaleString("en-GB")})` : `in ${rangeText}`}</p>
          </div>
          <StepLineChart
            points={metricSeries(a, "research_finished")}
            summary={researchSummary(a, today, tz)}
            caption={`Research finished per ${unit}`}
            columns={[unit === "week" ? "Week starting" : "Day", "This period", a.compare === "previous_year" ? "Year before" : "Period before"]}
            footnote={partialNote(a, today, tz)}
            height={chartHeight}
            empty={quiet ? empty : undefined}
          />
          <Notes notes={a.notes} />
        </>
      ) : null}
      <AskDock />
    </BentoCard>
  );
}

export function CompaniesAddedCard({ state, activity, today }: { state: LoadState; activity: ActivityResponse | null; today: string }) {
  const a = state === "ready" ? activity : null;
  const total = a?.current.totals.companies_added ?? 0;
  const diff = a?.change?.companies_added.diff ?? null;
  const rangeText = a ? formatRange(a.current, today) : "";
  const lead = `Companies added by weekday, ${rangeText}`;

  return (
    <BentoCard className={PHONE_CARD} title="Companies added" description={a ? `By weekday, ${rangeText}` : "By weekday"} busy={state === "loading"} bodyClassName="gap-4">
      {state === "loading" ? (
        <>
          <Block className="h-10 w-[30%]" />
          <Block className="h-[190px] w-full" />
        </>
      ) : null}
      {state === "error" ? (
        <>
          <KpiLine>
            <KpiValue value={null} size="md" unknownLabel="Number unavailable" />
          </KpiLine>
          <Dashed role="alert">Companies added could not load.</Dashed>
        </>
      ) : null}
      {a && total === 0 ? (
        <>
          <KpiLine>
            <KpiValue value={0} size="md" />
            <span className="text-[13px] text-ink-muted">in {rangeText}</span>
          </KpiLine>
          <Dashed>No companies added in this period.</Dashed>
        </>
      ) : null}
      {a && total > 0 ? (
        <DotMatrix
          layout="stacked"
          lead={lead}
          days={weekdayDays(a)}
          total={{ value: total, label: "companies added" }}
          change={a.previous ? { value: diff, label: a.compare === "previous_year" ? "vs a year earlier" : "vs period before" } : undefined}
          table={{ headers: ["Weekday", "Companies added"] }}
        />
      ) : null}
    </BentoCard>
  );
}
