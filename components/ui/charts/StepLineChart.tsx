"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { cx } from "@/lib/ui/cx";
import {
  clampCenter,
  formatCount,
  linearScale,
  nearestIndex,
  niceScale,
  peakIndices,
  pointXs,
  stepAreaPath,
  stepPath,
  textWidth,
  xTickIndices,
} from "@/lib/ui/chart-geometry";
import { ChartTable } from "./ChartTable";

/**
 * Step-line chart, this period against the period before (elements board F "Step-line chart · this period vs the period
 * before, highlighted point"; Home "Research finished").
 *
 *   <StepLineChart
 *     caption="Research finished per day"
 *     summary="Research finished per day, 4 Nov to 3 Dec: 412 in total, up 15% on the 30 days before (358). Highest: 25 on 1 Dec and 3 Dec."
 *     points={days.map((d) => ({ label: "4 Nov", value: 4, previous: 3 }))}
 *     footnote="3 Dec is counted up to 10:42."
 *     empty={<>No research finished in this period. <Link href="/companies">Go to Companies to start research</Link></>} />
 *
 * - Hand-drawn SVG: dashed y grid with 0 and three steps, day labels every 7 days and the last day, the period before as a
 *   dashed grey step line, this period as a dark teal step line over a striped area that fades towards the bottom.
 * - One point is highlighted with a dot and a white label "14 on 22 Nov" (kept inside the chart at both edges). It starts on
 *   the highest day (the latest one when days tie) unless `defaultHighlight` says otherwise; pointing at the chart moves
 *   it, and when the chart has keyboard focus ← → Home End move it (announced politely to screen readers).
 * - The chart is `role="img"` named by `summary` (one sentence: total, change, highest day). The key under it reads
 *   "This period (412)" and "Period before (358)" unless `legend` says otherwise. "Show as table" lists Day | This period |
 *   Period before (`columns` renames them).
 * - `previous` may be left out on every point: the dashed line, its key entry and its table column are then left out.
 * - `empty`: shown in a dashed box instead of the chart when every value of this period is 0.
 * - `height` in px: 150 in a card (default), 210 or 290 on wide cards. The width follows the card.
 */
export interface StepPoint {
  /** The day as shown on the axis and in the table: "22 Nov". */
  label: string;
  value: number;
  previous?: number | null;
}

const LEFT = 34;
const RIGHT_PAD = 8;
const TOP = 40;
const BOTTOM_PAD = 26;
const PILL_H = 26;

export function StepLineChart({
  points,
  summary,
  caption,
  legend,
  columns = ["Day", "This period", "Period before"],
  footnote,
  empty,
  height = 150,
  defaultHighlight,
  pillWords = (p) => `on ${p.label}`,
  className,
}: {
  points: readonly StepPoint[];
  summary: string;
  caption: string;
  legend?: { current: string; previous?: string };
  columns?: [string, string, string];
  footnote?: React.ReactNode;
  empty?: React.ReactNode;
  height?: number;
  defaultHighlight?: number;
  pillWords?: (p: StepPoint) => string;
  className?: string;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(416);
  const values = points.map((p) => p.value);
  const hasPrevious = points.some((p) => p.previous != null);
  const peaks = peakIndices(values);
  const [highlight, setHighlight] = useState(() => defaultHighlight ?? (peaks.length ? peaks[peaks.length - 1] : points.length - 1));
  const [announce, setAnnounce] = useState("");
  const isEmpty = points.length === 0 || values.every((v) => v === 0);
  const showsEmpty = isEmpty && !!empty;

  // Measure before the first paint (no squeezed first frame), then follow the card's width.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const first = Math.round(el.getBoundingClientRect().width);
    if (first > 0) setWidth(first);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [showsEmpty]);

  const totalNow = values.reduce((a, b) => a + b, 0);
  const totalBefore = points.reduce((a, p) => a + (p.previous ?? 0), 0);
  const keyNow = legend?.current ?? `${columns[1]} (${formatCount(totalNow)})`;
  const keyBefore = legend?.previous ?? `${columns[2]} (${formatCount(totalBefore)})`;

  if (showsEmpty) {
    return (
      <div
        className={cx(
          "flex flex-col items-center justify-center gap-0.5 rounded-control border-[1.5px] border-dashed border-line-strong px-4 text-center text-sm text-ink-muted",
          className,
        )}
        style={{ minHeight: height }}
      >
        {empty}
      </div>
    );
  }

  const W = Math.max(width, 160);
  const H = height;
  const right = W - RIGHT_PAD;
  const baseline = H - BOTTOM_PAD;
  const max = Math.max(0, ...values, ...points.map((p) => p.previous ?? 0));
  const { top, ticks } = niceScale(max);
  const y = linearScale(0, top, baseline, TOP);
  const xs = pointXs(points.length, LEFT, right);
  const ys = values.map(y);
  const prevYs = points.map((p) => y(p.previous ?? 0));
  const xTicks = xTickIndices(points.length);

  const hi = Math.min(Math.max(highlight, 0), points.length - 1);
  const hp = points[hi];
  const pillRest = hp ? ` ${pillWords(hp)}` : "";
  const pillValue = hp ? formatCount(hp.value) : "";
  const pillW = textWidth(`${pillValue}${pillRest}`) + 16;
  const pillX = hp ? clampCenter(xs[hi], pillW, 0, W) : 0;
  const above = hp ? ys[hi] - 51 : 0;
  // Above the point as drawn (51 px up); only a point at the very top of the scale gets its label below it instead.
  const pillY = hp ? (above >= 12 ? above : ys[hi] + 30) : 0;

  const move = (i: number, speak: boolean) => {
    const next = Math.min(Math.max(i, 0), points.length - 1);
    setHighlight(next);
    if (speak && points[next]) setAnnounce(`${formatCount(points[next].value)} ${pillWords(points[next])}`);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys: Record<string, number> = { ArrowLeft: hi - 1, ArrowRight: hi + 1, Home: 0, End: points.length - 1 };
    if (!(e.key in keys)) return;
    e.preventDefault();
    move(keys[e.key], true);
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width <= 0) return;
    move(nearestIndex(xs, ((e.clientX - box.left) / box.width) * W), false);
  };

  const ids = { pattern: `st-${uid}`, fade: `fd-${uid}`, mask: `mk-${uid}`, hint: `hint-${uid}` };

  return (
    <div className={cx("flex min-w-0 flex-col gap-2", className)}>
      <figure className="m-0 flex min-w-0 flex-col gap-2">
        <div ref={boxRef} className="min-w-0">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            width="100%"
            height={H}
            role="img"
            aria-label={summary}
            aria-describedby={ids.hint}
            tabIndex={0}
            onKeyDown={onKeyDown}
            onPointerMove={onPointerMove}
            className="block overflow-visible rounded-[10px] touch-pan-y"
          >
            <defs>
              <pattern id={ids.pattern} width="5" height="10" patternUnits="userSpaceOnUse">
                <rect width="1.6" height="10" fill="var(--p-chart-2)" />
              </pattern>
              {/* Luminance mask: the light surface token lets the stripes through at the top, fading out at the bottom. */}
              <linearGradient id={ids.fade} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--p-surface)" stopOpacity=".9" />
                <stop offset="1" stopColor="var(--p-surface)" stopOpacity="0" />
              </linearGradient>
              <mask id={ids.mask}>
                <rect width={W} height={H} fill={`url(#${ids.fade})`} />
              </mask>
            </defs>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={LEFT} x2={right} y1={y(t)} y2={y(t)} stroke="var(--p-line)" strokeDasharray="2 4" />
                <text x={24} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--p-ink-muted)">
                  {formatCount(t)}
                </text>
              </g>
            ))}
            {xTicks.map((i, n) => (
              <text
                key={i}
                x={xs[i]}
                y={H - 6}
                textAnchor={n === 0 ? "start" : n === xTicks.length - 1 ? "end" : "middle"}
                fontSize={11}
                fill="var(--p-ink-muted)"
              >
                {points[i].label}
              </text>
            ))}
            <path d={stepAreaPath(xs, ys, baseline)} fill={`url(#${ids.pattern})`} mask={`url(#${ids.mask})`} opacity={0.55} />
            {hasPrevious ? <path d={stepPath(xs, prevYs)} fill="none" stroke="var(--p-ink-subtle)" strokeWidth={1.5} strokeDasharray="4 4" /> : null}
            <path d={stepPath(xs, ys)} fill="none" stroke="var(--p-chart-1)" strokeWidth={2.2} />
            {hp ? (
              <>
                <circle cx={xs[hi]} cy={ys[hi]} r={4.5} fill="var(--p-chart-1)" stroke="var(--p-surface)" strokeWidth={2} />
                <g transform={`translate(${pillX.toFixed(1)},${pillY.toFixed(1)})`} className="drop-shadow-[0_6px_8px_color-mix(in_srgb,var(--p-ink)_18%,transparent)]">
                  <rect x={-pillW / 2} y={-14} width={pillW} height={PILL_H} rx={13} fill="var(--p-surface)" stroke="var(--p-line)" />
                  <text x={0} y={4} textAnchor="middle" fontSize={12.5}>
                    <tspan fontWeight={700} fill="var(--p-ink)">
                      {pillValue}
                    </tspan>
                    <tspan fill="var(--p-ink-muted)">{pillRest}</tspan>
                  </text>
                </g>
              </>
            ) : null}
          </svg>
          <p id={ids.hint} className="sr-only">
            Use the left and right arrow keys to move the label between days.
          </p>
          <p aria-live="polite" className="sr-only">
            {announce}
          </p>
        </div>
        <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <i aria-hidden className="inline-block h-[3px] w-3.5 rounded-sm bg-chart-1" />
            {keyNow}
          </span>
          {hasPrevious ? (
            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden className="inline-block h-[3px] w-3.5 rounded-sm bg-[repeating-linear-gradient(90deg,var(--p-ink-subtle)_0_4px,transparent_4px_7px)]" />
              {keyBefore}
            </span>
          ) : null}
          {footnote ? <span className="text-xs">{footnote}</span> : null}
        </figcaption>
      </figure>
      <ChartTable
        caption={caption}
        columns={[
          { key: "day", header: columns[0] },
          { key: "now", header: columns[1], numeric: true },
          ...(hasPrevious ? [{ key: "before", header: columns[2], numeric: true }] : []),
        ]}
        rows={points.map((p) => ({ day: p.label, now: p.value, before: p.previous ?? "–" }))}
      />
    </div>
  );
}
