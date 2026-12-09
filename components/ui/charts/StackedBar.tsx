import { cx } from "@/lib/ui/cx";
import type { Swatch } from "@/lib/ui/chart-palette";
import { ChartTable } from "./ChartTable";

/**
 * Hatched stacked bar with a key (elements board F "Stacked bar · patterns as well as colour"; Companies status card,
 * Holds reason card, Import results).
 *
 *   <StackedBar label="Companies by status" parts={statuses.map((s) => ({ key: s, label: STATUS_LABEL[s], count: n[s], swatch: STATUS_SWATCH[s] }))}
 *     table={{ caption: "Companies by status", headers: ["Status", "Companies"] }} />
 *
 * - One part per non-zero count, in the order given, 3 px apart; each part has its swatch's colour and pattern.
 * - The bar is `role="img"` with one sentence: "Companies by status: 812 Researched, 214 Imported." (`summary` replaces it).
 * - The key under the bar names every non-zero part with its count ("812 Researched"); `legend={false}` leaves it out when
 *   the card shows tiles or pills instead.
 * - `table` adds "Show as table", which lists every part, including those at 0.
 * - Nothing is drawn when every count is 0 (the table, if asked for, still lists the zeros).
 */
export interface StackedPart {
  key: string;
  label: string;
  count: number;
  swatch: Swatch;
}

export function StackedBar({
  parts,
  label,
  summary,
  legend = true,
  table,
  className,
}: {
  parts: readonly StackedPart[];
  label: string;
  summary?: string;
  legend?: boolean;
  table?: { caption: string; headers: [string, string]; defaultOpen?: boolean };
  className?: string;
}) {
  const shown = parts.filter((p) => p.count > 0);
  const sentence = summary ?? `${label}: ${shown.map((p) => `${p.count.toLocaleString("en-GB")} ${p.label}`).join(", ")}.`;
  return (
    <div className={cx("flex min-w-0 flex-col", className)}>
      {shown.length > 0 ? (
        <div role="img" aria-label={sentence} className="flex h-[18px] gap-[3px] overflow-hidden rounded-full">
          {shown.map((p) => (
            <span key={p.key} className={cx("h-full min-w-1", p.swatch.className)} style={{ flexGrow: p.count, flexBasis: 0 }} />
          ))}
        </div>
      ) : null}
      {legend && shown.length > 0 ? (
        <ul aria-label={`${label}, key`} className="m-0 mt-2.5 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0 text-[13px] text-ink">
          {shown.map((p) => (
            <li key={p.key} className="inline-flex items-center gap-[7px]">
              <span aria-hidden className={cx("size-3.5 shrink-0 rounded-[4px]", p.swatch.className)} />
              <span>
                <b className="font-semibold tabular-nums">{p.count.toLocaleString("en-GB")}</b> {p.label}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {table ? (
        <ChartTable
          className="mt-1"
          caption={table.caption}
          defaultOpen={table.defaultOpen}
          columns={[
            { key: "label", header: table.headers[0] },
            { key: "count", header: table.headers[1], numeric: true },
          ]}
          rows={parts.map((p) => ({ label: p.label, count: p.count }))}
        />
      ) : null}
    </div>
  );
}
