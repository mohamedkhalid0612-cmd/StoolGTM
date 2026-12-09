import { ArrowRight, Check, ChevronLeft, ChevronRight, Lightbulb } from "lucide-react";
import { cx } from "@/lib/ui/cx";
import { FUNNEL_SWATCH } from "@/lib/ui/chart-palette";
import { changeOf, formatCount, funnelGeometry } from "@/lib/ui/chart-geometry";
import { FloatingPill, PillDivider } from "@/components/ui/FloatingPill";
import { Chip, SampleTag } from "./parts";

/**
 * The hero picture (Landing choices H1, T1, Q1; P-16): a mini bento of three real Home cards, Researched, Insights and Latest
 * search, drawn as a still picture beside the hero text. It is the Home page's look, drawn as plain server markup: the same
 * classes and tokens as BentoCard, KpiValue, DeltaChip, InsightCard and FunnelChart, but no client code, no count-up and no
 * buttons, so the landing page stays light. Nothing inside can be clicked or reached with the Tab key (`inert`), and
 * screen readers hear one sentence with all its numbers (`role="img"`). The label "Sample data" is always visible.
 * The numbers are the shared sample workspace's (Home board), invented, never read from an organisation.
 */

const STEPS = [
  { key: "results", label: "Search results", count: 60 },
  { key: "sites", label: "Company websites", count: 42 },
  { key: "open", label: "Not excluded", count: 39 },
  { key: "match", label: "Showed a match", count: 24 },
  { key: "shortlisted", label: "Shortlisted", count: 22 },
] as const;

const RESEARCHED = { total: 812, last: 412, before: 358 };

/** The one sentence screen readers hear for the whole sample (landing board, "What the hero sample is"). */
export const HERO_SAMPLE_SENTENCE = `Sample data, a preview of the Home page: ${RESEARCHED.total} companies researched; research finished ${RESEARCHED.last} times in the last 30 days, up 15% on the 30 days before; 12 companies need resolution; latest search: ${STEPS.map((s) => `${s.label} ${s.count}`).join(", ")}.`;

const GLASS_BUTTON =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-on-insight/30 bg-on-insight/14 text-on-insight";

function ResearchedCard() {
  const change = changeOf(RESEARCHED.last, RESEARCHED.before);
  return (
    <section className="relative flex min-w-0 flex-col gap-2.5 rounded-card bg-surface p-5 text-ink shadow-card sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-card-title font-medium text-ink">Researched</p>
          <p className="m-0 mt-1.5 text-[13px] leading-snug text-ink-muted">Findings and fit scores ready</p>
        </div>
        <span aria-hidden className="-mt-2.5 -mr-3 inline-flex size-11 shrink-0 items-center justify-center text-link">
          <ArrowRight className="size-[18px]" strokeWidth={1.8} />
        </span>
      </div>
      <div className="mt-auto flex flex-col gap-2.5 pt-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <b className="text-[2.75rem] leading-none font-medium tracking-[-0.04em] tabular-nums sm:text-kpi">{formatCount(RESEARCHED.total)}</b>
          <span className="inline-flex h-7 shrink-0 items-center gap-[5px] rounded-full border border-success/35 bg-surface px-2.5 text-[13px] font-semibold whitespace-nowrap text-success tabular-nums shadow-[0_6px_14px_-8px_color-mix(in_srgb,var(--p-ink)_45%,transparent)]">
            {change.text}
            <Check aria-hidden className="size-[13px]" strokeWidth={2.6} />
          </span>
        </div>
        <p className="m-0 text-[13px] leading-[1.45] text-ink-muted">
          Research finished: <b className="font-semibold text-ink">{RESEARCHED.last}</b> in the last 30 days,{" "}
          <span className="whitespace-nowrap">{RESEARCHED.before} in the 30 days before</span>
        </p>
      </div>
    </section>
  );
}

function InsightsCard() {
  return (
    <section className="on-dark bg-insight grain relative flex min-h-[250px] min-w-0 flex-col gap-3.5 overflow-hidden rounded-card p-5 text-on-insight shadow-card sm:min-h-[300px] sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex h-8 items-center gap-1.5 self-start rounded-[10px] border border-on-insight/28 bg-on-insight/14 px-3 text-[13px] font-semibold text-on-insight backdrop-blur-[8px]">
          <Lightbulb aria-hidden className="size-[15px]" strokeWidth={1.8} />
          Insights
        </span>
        <span aria-hidden className="flex gap-1.5">
          <span className={GLASS_BUTTON}>
            <ChevronLeft className="size-[18px]" strokeWidth={1.8} />
          </span>
          <span className={GLASS_BUTTON}>
            <ChevronRight className="size-[18px]" strokeWidth={1.8} />
          </span>
        </span>
      </div>
      <b className="mt-2.5 block text-5xl leading-none font-normal tracking-[-0.04em] tabular-nums sm:text-[64px]">12</b>
      <p className="m-0 text-[17px] font-[650]">companies need resolution</p>
      <p className="m-0 max-w-[300px] text-[13.5px] leading-normal opacity-88">
        Each needs a person: sources disagree, the name doesn&apos;t match, or the draft failed our checks. Review them to finish research.
      </p>
      <span className="inline-flex min-h-11 items-center gap-1.5 self-start text-[13.5px] font-semibold text-on-insight underline underline-offset-[3px]">
        Review conflicts
        <ArrowRight aria-hidden className="size-3.5" strokeWidth={1.8} />
      </span>
      <div className="mt-auto flex items-center gap-3">
        <div className="flex items-center gap-1.5">
          {[0, 1, 2].map((i) => (
            <span key={i} className={cx("flex h-11 items-center rounded-md", i === 0 ? "w-[54px]" : "w-[30px]")}>
              <i aria-hidden className={cx("block w-full rounded-full", i === 0 ? "h-1.5 bg-on-insight" : "h-1 bg-on-insight/72")} />
            </span>
          ))}
        </div>
        <span className="text-[13px] font-[650] text-on-insight tabular-nums">1 / 3</span>
      </div>
    </section>
  );
}

const FRONT = {
  background:
    "repeating-linear-gradient(-45deg, color-mix(in srgb, var(--p-surface) 38%, transparent) 0 2px, transparent 2px 6px), linear-gradient(180deg, var(--p-chart-2), color-mix(in srgb, var(--p-chart-2) 14%, var(--p-surface)))",
};
const FRONT_ON = { background: "linear-gradient(180deg, var(--p-chart-1), color-mix(in srgb, var(--p-chart-2) 35%, var(--p-surface)))" };
const SIDE = {
  background: "linear-gradient(180deg, color-mix(in srgb, var(--p-chart-3) 60%, var(--p-surface)), color-mix(in srgb, var(--p-chart-3) 10%, var(--p-surface)))",
};
const SIDE_ON = {
  background: "linear-gradient(180deg, color-mix(in srgb, var(--p-chart-2) 55%, var(--p-surface)), color-mix(in srgb, var(--p-chart-2) 12%, var(--p-surface)))",
};

/** The funnel of FunnelChart without its buttons: columns from 512 px of card width, hatched bars below. */
function StaticFunnel() {
  const geo = funnelGeometry(STEPS.map((s) => s.count));
  const first = STEPS[0];
  const active = STEPS.length - 1;
  const pill = (
    <>
      <b>{STEPS[active].count}</b> {STEPS[active].label.toLowerCase()} <PillDivider /> <b>{geo[active].pctOfFirst}%</b> of {first.label.toLowerCase()}
    </>
  );
  return (
    <div className="@container flex min-w-0 flex-col gap-3">
      <div className="hidden h-[200px] @lg:grid" style={{ gridTemplateColumns: `repeat(${STEPS.length}, minmax(0, 1fr))` }}>
        {STEPS.map((s, i) => {
          const on = i === active;
          const g = geo[i];
          return (
            <div key={s.key} className={cx("relative flex min-w-0 flex-col border-l border-line first:border-l-0", on && "z-10")}>
              <span className="flex h-16 flex-col justify-between gap-0.5 px-2.5 pb-2">
                <span className="text-[11.5px] leading-tight text-ink-muted">{s.label}</span>
                <b className={cx("text-[22px] font-medium tabular-nums", on ? "text-ink" : "text-ink-muted")}>{formatCount(s.count)}</b>
              </span>
              <span className="relative flex-1">
                {on ? <span className="absolute inset-0 bg-[linear-gradient(180deg,transparent,color-mix(in_srgb,var(--p-chart-2)_18%,transparent))]" /> : null}
                <span className="absolute inset-x-0 bottom-0" style={{ height: `${g.heightPct}%` }}>
                  <i className="absolute top-[-13px] left-[43%] z-[2] h-1.5 w-5 -translate-x-1/2 rounded-full bg-accent shadow-[0_0_0_3px_var(--p-surface),0_0_10px_2px_color-mix(in_srgb,var(--p-accent)_70%,transparent)]" />
                  <span className="absolute inset-y-0 left-0 w-[86%]" style={on ? FRONT_ON : FRONT} />
                  <span
                    className="absolute inset-y-0 right-0 left-[86%]"
                    style={{ ...(on ? SIDE_ON : SIDE), clipPath: `polygon(0 0, 100% ${g.sideDropPct}%, 100% 100%, 0 100%)` }}
                  />
                </span>
                {on ? <FloatingPill className={cx("absolute top-1 z-[3]", i >= STEPS.length / 2 ? "right-1.5" : "left-1.5")}>{pill}</FloatingPill> : null}
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col gap-3 @lg:hidden">
        <div className="flex flex-col gap-3">
          {STEPS.map((s, i) => (
            <div key={s.key} className="flex min-w-0 flex-col gap-[7px]">
              <div className="flex justify-between gap-3 text-[13.5px]">
                <span className="min-w-0 text-ink-muted">{s.label}</span>
                <b className="font-semibold text-ink tabular-nums">{formatCount(s.count)}</b>
              </div>
              <div className="h-3.5 overflow-hidden rounded-full bg-surface p-0.5 shadow-[inset_0_0_0_1px_var(--p-line)]">
                <div
                  className={cx("h-full rounded-full", (i === active ? FUNNEL_SWATCH.active : FUNNEL_SWATCH.step).className)}
                  style={{ width: `max(${geo[i].pctOfFirst}%, 6px)` }}
                />
              </div>
            </div>
          ))}
        </div>
        <FloatingPill className="self-start">{pill}</FloatingPill>
      </div>
    </div>
  );
}

function LatestSearchCard() {
  return (
    <section className="relative flex min-w-0 flex-col gap-3.5 rounded-card bg-surface p-5 text-ink shadow-card sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-card-title font-medium text-ink">Latest search</p>
          <p className="m-0 mt-1.5 text-[13px] leading-snug text-ink-muted">
            <span className="whitespace-nowrap">Today, 08:55 ·</span> <span className="whitespace-nowrap">ICP version 4 ·</span> <span className="whitespace-nowrap">3 search terms</span>
          </p>
        </div>
        <Chip tone="info">Ready to confirm</Chip>
      </div>
      <StaticFunnel />
    </section>
  );
}

export function HeroSample({ className }: { className?: string }) {
  return (
    <div
      role="img"
      aria-label={HERO_SAMPLE_SENTENCE}
      className={cx(
        "@container m-0 flex flex-col gap-3 rounded-[28px] border-[1.5px] border-dashed border-line-strong p-3 sm:gap-3.5 sm:rounded-[32px] sm:p-4",
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <SampleTag />
        <span className="text-[12.5px] text-ink-muted">A preview of the Home page</span>
      </div>
      <div inert className="grid flex-1 grid-cols-1 gap-3 @lg:grid-cols-2 @lg:gap-4">
        <ResearchedCard />
        <InsightsCard />
        <div className="flex min-w-0 flex-col @lg:col-span-2">
          <LatestSearchCard />
        </div>
      </div>
    </div>
  );
}
