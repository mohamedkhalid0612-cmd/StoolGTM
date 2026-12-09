import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { DeltaChip, KpiLine, KpiValue } from "@/components/ui/Kpi";
import { cx } from "@/lib/ui/cx";
import { kpiFoot, kpiHref, kpiNote, showsChip, type KpiDefinition } from "@/lib/ui/home";
import { Block } from "./parts";

/**
 * One of the four KPI cards of Home (CR-012 Home board "KPI cards"; page choices Home 1 to 6, E1, C1, R1, H1, D1, KN1).
 *
 *   <KpiCard def={KPI_CARDS[1]} canReview value={812} change={{ current: 412, previous: 358 }} comparedTo="5 Oct – 3 Nov" activity="ready" />
 *
 * - The number is today's count of companies with that status (GET /api/dashboard/summary); it does not follow the date range.
 * - The chip and the line under the number follow the date range: companies added (up is neutral), research finished (up is better),
 *   holds placed by a person (up is neutral). "Needs resolution" has no chip because StoolGTM keeps no history of that number.
 * - The title is a link that stretches over the whole card (`after:inset-0`) to Companies filtered to the status; the arrow shows it.
 *   The card shows the focus ring when the link has focus. The dark teal card (Needs resolution) uses the light ring.
 * - `change` is null when nothing is compared (no chip). `value` null: the count could not load ("–", "Count unavailable").
 */
export type LoadState = "loading" | "ready" | "error";

export interface KpiChange {
  current: number;
  previous: number | null;
}

export function KpiCard({
  def,
  canReview,
  count,
  summary,
  change,
  comparedTo,
  activity,
}: {
  def: KpiDefinition;
  canReview: boolean;
  /** Today's count, from the summary. Null when it could not load. */
  count: number | null;
  summary: LoadState;
  /** This period against the earlier one, from the activity. Null when the activity is not there (loading, error). */
  change: KpiChange | null;
  /** The earlier period in words ("5 Oct – 3 Nov"), null when nothing is compared. */
  comparedTo: string | null;
  activity: LoadState;
}) {
  const brand = def.key === "resolution";
  const href = kpiHref(def);
  const muted = brand ? "text-on-brand/85" : "text-ink-muted";

  let foot: React.ReactNode;
  if (def.key === "resolution") {
    foot = summary === "ready" ? (count === 0 ? "Nothing to decide" : "No earlier count is kept, so no change is shown.") : summary === "error" ? "Could not load" : null;
  } else if (activity === "loading") foot = <Block className="h-4 w-[70%]" />;
  else if (activity === "error" || !change) foot = "Could not load";
  else {
    const f = kpiFoot(def.key, change.current, change.previous);
    foot = (
      <>
        {f.lead}
        <b className="font-semibold text-ink">{f.strong}</b>
      </>
    );
  }

  const better = def.key === "researched" ? "up" : "neutral";
  const chip = def.key !== "resolution" && change && comparedTo !== null && showsChip(change.current, change.previous);

  return (
    <BentoCard
      tone={brand ? "brand" : "surface"}
      title={
        <Link
          href={href}
          className={cx("no-underline after:absolute after:inset-0 after:rounded-card after:content-[''] focus-visible:outline-none", brand ? "text-on-brand" : "text-ink")}
        >
          {def.title}
          <span className="sr-only"> · {def.linkWords}</span>
        </Link>
      }
      description={kpiNote(def.key, canReview)}
      actions={<ArrowUpRight aria-hidden className={cx("size-[18px] shrink-0 max-sm:size-4", brand ? "text-on-brand" : "text-ink-muted")} strokeWidth={1.9} />}
      busy={summary === "loading"}
      className={cx(
        // Phone (2 by 2 cards, 164 px wide): 18 px padding, 16 px title, 12 px note, 16 px arrow (Home board, phone frame).
        "min-h-[13.25rem] [&_h2+div]:mt-1 [&_h2+div]:leading-4 max-sm:p-[18px] max-sm:[&_h2+div]:text-xs max-sm:[&_h2]:text-base has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2",
        brand ? "has-[a:focus-visible]:outline-focus-dark" : "has-[a:focus-visible]:outline-focus",
      )}
      bodyClassName="justify-end gap-2.5!"
    >
      {summary === "loading" ? (
        <>
          <Block className="h-12 w-[40%]" />
          <Block className="h-4 w-[70%]" />
        </>
      ) : (
        <>
          <KpiLine>
            <KpiValue value={summary === "error" ? null : count} unknownLabel="Count unavailable" className="max-sm:text-[2.375rem]" />
            {chip && change && comparedTo !== null ? <DeltaChip current={change.current} previous={change.previous} better={better} comparedTo={comparedTo} /> : null}
          </KpiLine>
          <p className={cx("m-0 text-[13px] leading-snug max-sm:text-xs", muted)}>{foot}</p>
        </>
      )}
    </BentoCard>
  );
}

