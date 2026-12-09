"use client";

import { useState } from "react";
import { cx } from "@/lib/ui/cx";

/**
 * "Show as table" under every chart (elements board F; design-direction §2.2 Charts): a native disclosure whose summary
 * reads "Show as table" or "Hide table". From 768 px it holds a real table inside a labelled, `relative` scroll region
 * (ERR-FE-004); below 768 px the same rows show as a list of label and value lines (the Home board's phone view).
 *
 *   <ChartTable caption="Research finished per day" columns={[{ key: "day", header: "Day" }, { key: "now", header: "This period", numeric: true }]}
 *     rows={[{ day: "4 Nov", now: 4 }, …]} />
 *
 * - The first column names the row (a `<th scope="row">`); `numeric` columns are right-aligned tabular figures.
 * - `caption` names the table for screen readers (visually hidden). `defaultOpen` starts it open. `footnote` goes under it.
 */
export interface ChartTableColumn {
  key: string;
  header: string;
  numeric?: boolean;
}

export type ChartTableRow = Record<string, React.ReactNode>;

function cell(v: React.ReactNode): React.ReactNode {
  return typeof v === "number" ? v.toLocaleString("en-GB") : v;
}

export function ChartTable({
  caption,
  columns,
  rows,
  defaultOpen = false,
  footnote,
  className,
}: {
  caption: string;
  columns: readonly ChartTableColumn[];
  rows: readonly ChartTableRow[];
  defaultOpen?: boolean;
  footnote?: React.ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [first, ...rest] = columns;
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className={cx("min-w-0", className)}>
      <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-md px-1 text-[13px] font-semibold text-link underline-offset-[3px] hover:underline">
        {open ? "Hide table" : "Show as table"}
      </summary>
      <div role="region" aria-label={caption} tabIndex={0} className="relative hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-[13px]">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c.key} scope="col" className={cx("px-1.5 py-1 text-xs font-semibold text-ink-muted", c.numeric ? "text-right" : "text-left")}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line">
                <th scope="row" className="px-1.5 py-[5px] text-left font-normal text-ink">
                  {cell(r[first.key])}
                </th>
                {rest.map((c) => (
                  <td key={c.key} className={cx("px-1.5 py-[5px] text-ink", c.numeric && "text-right font-semibold tabular-nums")}>
                    {cell(r[c.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul aria-label={caption} className="m-0 flex list-none flex-col p-0 md:hidden">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-col gap-0.5 border-t border-line py-2 text-[13px] first:border-t-0">
            <span className="font-semibold text-ink">{cell(r[first.key])}</span>
            {rest.map((c) => (
              <span key={c.key} className="flex justify-between gap-3 text-ink-muted">
                <span>{c.header}</span>
                <b className="font-semibold text-ink tabular-nums">{cell(r[c.key])}</b>
              </span>
            ))}
          </li>
        ))}
      </ul>
      {footnote ? <p className="mt-1 text-xs text-ink-muted">{footnote}</p> : null}
    </details>
  );
}
