"use client";

import { useState } from "react";
import { cx } from "@/lib/ui/cx";
import { FUNNEL_SWATCH } from "@/lib/ui/chart-palette";
import { formatCount, funnelGeometry } from "@/lib/ui/chart-geometry";
import { FloatingPill, PillDivider } from "../FloatingPill";
import { ChartTable, type ChartTableColumn, type ChartTableRow } from "./ChartTable";

/**
 * Funnel of one search (elements board F "Funnel · latest search, active column with its label"; Home "Latest search",
 * Find companies choice F1).
 *
 *   <FunnelChart label="Latest search" steps={[
 *     { key: "results", label: "Search results", count: 60 }, { key: "sites", label: "Company websites", count: 42 }, …,
 *     { key: "shortlisted", label: "Shortlisted", count: 22 } ]} />
 *
 * When the chart is at least 512 px wide (a container query, so it follows the card, not the screen): one column per step
 * with a line between columns, the step name and figure on top, and a bar with a gradient
 * front face, a side face that drops by the share lost before the next step, and an accent capsule on top. The active
 * column (the last step unless `activeIndex` / `defaultActiveIndex` says otherwise) is darker, has a soft glow and a white
 * floating label: "22 shortlisted │ 37% of search results". Each column is a button (`aria-pressed`) named by one sentence,
 * "Shortlisted: 22, 37% of search results"; choosing it moves the active column. The label sits on the column's right edge
 * for the right half of the funnel and on its left edge for the left half, so it never leaves the card.
 * Narrower (phones and small cards): the same steps as hatched bars (jade; the active step dark teal), then the floating label.
 *
 * - The whole chart is a group named by `summary`, or by "Latest search: Search results 60, Company websites 42, …".
 * - `pill(step, pctOfFirst)` replaces the label's words; by default the step and first step names in lower case.
 * - "Show as table" lists Step | Companies; `table={{ columns, rows }}` replaces them (Find companies: Step | Left after this
 *   step | Removed at this step | Why); `table={false}` leaves the table out so the page can place its own.
 * - `height` is the desktop chart's height in px (300 as drawn).
 */
export interface FunnelStep {
  key: string;
  label: string;
  count: number;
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

function defaultPill(step: FunnelStep, pct: number, first: FunnelStep): React.ReactNode {
  return (
    <>
      <b>{formatCount(step.count)}</b> {step.label.toLowerCase()} <PillDivider /> <b>{pct}%</b> of {first.label.toLowerCase()}
    </>
  );
}

export function FunnelChart({
  steps,
  label,
  summary,
  activeIndex,
  defaultActiveIndex,
  onActiveChange,
  pill,
  table,
  height = 300,
  className,
}: {
  steps: readonly FunnelStep[];
  label: string;
  summary?: string;
  activeIndex?: number;
  defaultActiveIndex?: number;
  onActiveChange?: (index: number) => void;
  pill?: (step: FunnelStep, pctOfFirst: number) => React.ReactNode;
  table?: false | { caption?: string; columns?: readonly ChartTableColumn[]; rows?: readonly ChartTableRow[]; defaultOpen?: boolean };
  height?: number;
  className?: string;
}) {
  const [own, setOwn] = useState(defaultActiveIndex ?? steps.length - 1);
  const active = Math.min(Math.max(activeIndex ?? own, 0), steps.length - 1);
  const geo = funnelGeometry(steps.map((s) => s.count));
  const first = steps[0];
  if (!first) return null;

  const sentence = summary ?? `${label}: ${steps.map((s) => `${s.label} ${formatCount(s.count)}`).join(", ")}.`;
  const pillFor = (i: number) => (pill ? pill(steps[i], geo[i].pctOfFirst) : defaultPill(steps[i], geo[i].pctOfFirst, first));
  const choose = (i: number) => {
    if (activeIndex === undefined) setOwn(i);
    onActiveChange?.(i);
  };

  return (
    <div className={cx("@container flex min-w-0 flex-col gap-3", className)}>
      <div role="group" aria-label={sentence} className="hidden @lg:grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))`, height }}>
        {steps.map((s, i) => {
          const on = i === active;
          const g = geo[i];
          return (
            <button
              key={s.key}
              type="button"
              aria-pressed={on}
              aria-label={`${s.label}: ${formatCount(s.count)}, ${g.pctOfFirst}% of ${first.label.toLowerCase()}`}
              onClick={() => choose(i)}
              className={cx(
                "group relative flex min-w-0 cursor-pointer flex-col border-l border-line text-left first:border-l-0",
                on && "z-10",
              )}
            >
              <span aria-hidden className="flex h-16 flex-col justify-between gap-0.5 px-2.5 pb-2">
                <span className="text-[11.5px] leading-tight text-ink-muted">{s.label}</span>
                <b className={cx("text-[22px] font-medium tabular-nums", on ? "text-ink" : "text-ink-muted group-hover:text-ink")}>
                  {formatCount(s.count)}
                </b>
              </span>
              <span aria-hidden className="relative flex-1">
                {on ? (
                  <span className="absolute inset-0 bg-[linear-gradient(180deg,transparent,color-mix(in_srgb,var(--p-chart-2)_18%,transparent))]" />
                ) : (
                  <span className="absolute inset-0 opacity-0 transition-opacity group-hover:opacity-50 bg-[linear-gradient(180deg,transparent,color-mix(in_srgb,var(--p-chart-2)_18%,transparent))]" />
                )}
                {s.count > 0 ? (
                  <span className="absolute inset-x-0 bottom-0" style={{ height: `${g.heightPct}%` }}>
                    <i className="absolute top-[-13px] left-[43%] z-[2] h-1.5 w-5 -translate-x-1/2 rounded-full bg-accent shadow-[0_0_0_3px_var(--p-surface),0_0_10px_2px_color-mix(in_srgb,var(--p-accent)_70%,transparent)]" />
                    <span className="absolute inset-y-0 left-0 w-[86%] forced-colors:border forced-colors:border-[CanvasText]" style={on ? FRONT_ON : FRONT} />
                    <span
                      className="absolute inset-y-0 right-0 left-[86%]"
                      style={{ ...(on ? SIDE_ON : SIDE), clipPath: `polygon(0 0, 100% ${g.sideDropPct}%, 100% 100%, 0 100%)` }}
                    />
                  </span>
                ) : null}
                {on ? (
                  <FloatingPill className={cx("absolute top-1 z-[3]", i >= steps.length / 2 ? "right-1.5" : "left-1.5")}>{pillFor(i)}</FloatingPill>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-3 @lg:hidden">
        <div role="img" aria-label={sentence} className="flex flex-col gap-3">
          {steps.map((s, i) => (
            <div key={s.key} className="flex min-w-0 flex-col gap-[7px]">
              <div className="flex justify-between gap-3 text-[13.5px]">
                <span className="min-w-0 text-ink-muted">{s.label}</span>
                <b className="font-semibold text-ink tabular-nums">{formatCount(s.count)}</b>
              </div>
              <div className="h-3.5 overflow-hidden rounded-full bg-surface p-0.5 shadow-[inset_0_0_0_1px_var(--p-line)]">
                <div
                  className={cx("h-full rounded-full", (i === active ? FUNNEL_SWATCH.active : FUNNEL_SWATCH.step).className)}
                  style={{ width: s.count > 0 ? `max(${geo[i].pctOfFirst}%, 6px)` : "0%" }}
                />
              </div>
            </div>
          ))}
        </div>
        <FloatingPill className="self-start">
          {pillFor(active)}
        </FloatingPill>
      </div>

      {table === false ? null : (
        <ChartTable
          caption={table?.caption ?? label}
          defaultOpen={table?.defaultOpen}
          columns={table?.columns ?? [
            { key: "step", header: "Step" },
            { key: "count", header: "Companies", numeric: true },
          ]}
          rows={table?.rows ?? steps.map((s) => ({ step: s.label, count: s.count }))}
        />
      )}
    </div>
  );
}
