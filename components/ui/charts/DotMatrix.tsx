import { cx } from "@/lib/ui/cx";
import { dotUnit, dotsFor, formatCount, joinWords, peakIndices } from "@/lib/ui/chart-geometry";
import { KpiValue } from "../Kpi";
import { FloatingPill } from "../FloatingPill";
import { ChartTable } from "./ChartTable";

/**
 * Dot histogram by weekday (elements board F "Dot histogram"; Home "Companies added", design-direction RF-2).
 *
 *   <DotMatrix
 *     lead="Companies added by weekday, 4 Nov – 3 Dec"
 *     days={[{ short: "Mon", long: "Monday", value: 6 }, { short: "Tue", long: "Tuesday", value: 68 }, …]}
 *     total={{ value: 152, label: "companies added" }}
 *     change={{ value: 21 }} layout="stacked" />
 *
 * - One column of small rounded dots per day (two dots a row, filled from the bottom), jade; the busiest day is dark teal
 *   with a white "Peak: Tue" label above it. Days that tie all turn dark and share one label: "Peak: Tue and Fri".
 * - Each dot stands for the same whole number of items, chosen so the busiest day fits in `capacity` dots (10 as drawn);
 *   any day above 0 shows at least one dot. The note under the chart says so: "Each dot is about 7 companies (rounded)."
 *   (`note` replaces it; `items` gives the nouns, company / companies by default).
 * - Optional `total` (the 40 px figure with its words, counting up when motion is allowed) and `change` (the signed
 *   difference to the period before, "+21", with "vs period before" above it).
 * - `layout="row"` puts figure, dots and difference side by side when the chart itself is at least 512 px wide (a
 *   container query, so a narrow card stacks even on a wide screen; elements board); `layout="stacked"` always puts the
 *   figure and the difference on top and the dots under them (Home board).
 * - The dots are `role="img"` with one sentence: "Companies added by weekday, 4 Nov – 3 Dec: Monday 6, Tuesday 68, …
 *   152 in total, +21 on the period before. Peak: Tuesday." (`summary` replaces it). "Show as table" lists Weekday |
 *   Companies added (`table` renames them).
 */
export interface DotDay {
  /** Axis and peak label: "Tue". */
  short: string;
  /** Used in the sentence and the table: "Tuesday" (falls back to `short`). */
  long?: string;
  value: number;
}

function signed(n: number): string {
  if (n > 0) return `+${formatCount(n)}`;
  if (n < 0) return `−${formatCount(Math.abs(n))}`;
  return "0";
}

export function DotMatrix({
  days,
  lead,
  summary,
  total,
  change,
  layout = "row",
  capacity = 10,
  items = { one: "company", many: "companies" },
  note,
  table,
  className,
}: {
  days: readonly DotDay[];
  lead: string;
  summary?: string;
  total?: { value: number | null; label: string };
  change?: { value: number | null; label?: string };
  layout?: "row" | "stacked";
  capacity?: number;
  items?: { one: string; many: string };
  note?: React.ReactNode;
  table?: { caption?: string; headers?: [string, string]; defaultOpen?: boolean };
  className?: string;
}) {
  const values = days.map((d) => d.value);
  const unit = dotUnit(Math.max(0, ...values), capacity);
  const peaks = peakIndices(values);
  const longOf = (d: DotDay) => d.long ?? d.short;
  const rows = Math.ceil(capacity / 2);

  const totalWords =
    total && total.value != null
      ? ` ${formatCount(total.value)} in total${change && change.value != null ? `, ${signed(change.value)} on the period before` : ""}.`
      : "";
  const peakWords = peaks.length ? ` Peak: ${joinWords(peaks.map((i) => longOf(days[i])))}.` : "";
  const sentence = summary ?? `${lead}: ${days.map((d) => `${longOf(d)} ${formatCount(d.value)}`).join(", ")}.${totalWords}${peakWords}`;
  const peakLabel = joinWords(peaks.map((i) => days[i].short));
  const firstPeak = peaks[0];

  const figure = total ? (
    <div className="order-1 flex flex-col gap-1">
      <KpiValue value={total.value} size="md" />
      <span className="text-[13.5px] text-ink-muted">{total.label}</span>
    </div>
  ) : null;

  const diff = change ? (
    <div className={cx("flex flex-col items-end gap-0.5 text-right", layout === "row" ? "order-2 @lg:order-3" : "order-2")}>
      <span className="text-[13.5px] text-ink-muted">{change.label ?? "vs period before"}</span>
      <b className="text-[22px] font-semibold text-ink tabular-nums">{change.value == null ? "–" : signed(change.value)}</b>
    </div>
  ) : null;

  const band = (
    <div
      role="img"
      aria-label={sentence}
      className={cx(
        "order-3 col-span-2 flex items-end justify-center gap-2.5 pt-[34px]",
        layout === "row" && "@lg:order-2 @lg:col-span-1",
      )}
    >
      {days.map((d, i) => {
        const on = peaks.includes(i);
        const n = Math.min(dotsFor(d.value, unit), rows * 2);
        return (
          <div key={d.short} className="relative flex shrink-0 flex-col items-center gap-1.5">
            {i === firstPeak ? (
              <FloatingPill
                size="sm"
                aria-hidden
                className={cx(
                  "absolute -top-8",
                  i === 0 ? "left-0" : i === days.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2",
                )}
              >
                <span>Peak:</span> <b>{peakLabel}</b>
              </FloatingPill>
            ) : null}
            <div className="flex w-[22px] flex-wrap-reverse content-start gap-0.5" style={{ height: rows * 12 - 2 }}>
              {Array.from({ length: n }, (_, k) => (
                <i
                  key={k}
                  className={cx("size-2.5 rounded-[3px] forced-colors:bg-[CanvasText]", on ? "bg-chart-1" : "bg-chart-2")}
                />
              ))}
            </div>
            <span aria-hidden className="text-[11px] whitespace-nowrap text-ink-muted">
              {d.short}
            </span>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className={cx("@container flex min-w-0 flex-col gap-2", className)}>
      <div
        className={cx(
          "grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-5 gap-y-3",
          layout === "row" && "@lg:grid-cols-[auto_minmax(0,1fr)_auto]",
        )}
      >
        {figure ?? <span className="order-1" />}
        {diff ?? <span className="order-2" />}
        {band}
      </div>
      <p className="m-0 text-xs leading-[1.45] text-ink-muted">
        {note ??
          `Each dot is about ${formatCount(unit)} ${unit === 1 ? items.one : items.many} (rounded).${peaks.length ? " The darker cluster with the label is the busiest weekday." : ""}`}
      </p>
      <ChartTable
        caption={table?.caption ?? lead}
        defaultOpen={table?.defaultOpen}
        columns={[
          { key: "day", header: table?.headers?.[0] ?? "Weekday" },
          { key: "value", header: table?.headers?.[1] ?? "Companies added", numeric: true },
        ]}
        rows={days.map((d) => ({ day: longOf(d), value: d.value }))}
      />
    </div>
  );
}
