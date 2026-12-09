"use client";

import { useId, useState } from "react";
import Link from "next/link";
import type { ImportDetail, ImportRow } from "@/lib/contracts/company";
import { ImportRowResult } from "@/lib/contracts/status";
import { cx } from "@/lib/ui/cx";
import { IMPORT_STATUS_TEXT, fullDateTime, importStatusKind, resultParts } from "@/lib/ui/import-view";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { StackedBar } from "@/components/ui/charts/StackedBar";
import { KpiValue } from "@/components/ui/Kpi";
import { RowFlagBadge, RowResultBadge, ROW_RESULT_INFO } from "@/components/ui/IntakeBadges";
import { ImportStatusChip } from "./StatusChip";
import { Btn, SelectInput } from "./parts";

const PAGE = 100;

const OPEN_LINK = "inline-flex min-h-11 items-center text-[13px] font-semibold text-link underline underline-offset-[3px]";

/**
 * Import summary and Rows (Import choice K1): two cards. The first has "Rows in the file" as the big figure, a tile per result
 * with its pattern, the hatched bar with "Show as table", and the status chip (V2). The second has the filter and every row
 * with its result badge, reason, flags and a link (a table from 768 px, a card per row below it, headed "Row 3" and the badge:
 * choice G1). Used by the Import page (the import just run) and by the import's own page. Numbers are the server's.
 *
 *   <ImportSummaryView detail={detail} />
 */
export function ImportSummaryView({ detail, headingLevel = 2 }: { detail: ImportDetail; headingLevel?: 2 | 3 }) {
  const [filter, setFilter] = useState<ImportRowResult | "ALL">("ALL");
  const [shown, setShown] = useState(PAGE);
  const filterId = useId();
  const titleAs = `h${headingLevel}` as "h2" | "h3";
  const rows = filter === "ALL" ? detail.rows : detail.rows.filter((r) => r.result === filter);
  const visible = rows.slice(0, shown);
  const kind = importStatusKind(detail.status);
  const parts = resultParts(detail.counts);
  const more = rows.length > shown ? (
    <Btn variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
      Show {Math.min(PAGE, rows.length - shown)} more rows
    </Btn>
  ) : null;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BentoCard
        title={
          <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
            Import summary
            <ImportStatusChip status={detail.status} className="inline-flex md:hidden" />
          </span>
        }
        titleAs={titleAs}
        description={`${detail.file_name ?? "Manual import"} · imported ${fullDateTime(detail.created_at)}. Each row was checked on its own, so a rejected row never stops the others.`}
        actions={<ImportStatusChip status={detail.status} className="hidden md:inline-flex" />}
        bodyClassName="gap-4"
      >
        {kind === "completed" ? (
          <>
            <div className="grid gap-5 md:grid-cols-[auto_minmax(0,1fr)]">
              <div className="flex items-baseline gap-3 md:flex-col md:items-start md:justify-center md:gap-1.5 md:border-r md:border-line md:pr-[22px]">
                <span className="text-[13px] font-medium text-ink-muted">Rows in the file</span>
                <KpiValue value={detail.counts.total} size="md" className="md:text-kpi" />
              </div>
              <dl className="m-0 grid grid-cols-2 gap-2.5 md:grid-cols-3 xl:grid-cols-6">
                {parts.map((p) => (
                  <div key={p.key} className="flex min-w-0 flex-col gap-1 rounded-2xl bg-surface-sunken px-4 py-3.5">
                    <dt className="flex items-center gap-[7px] text-[12.5px] font-medium text-ink-muted">
                      <span aria-hidden className={cx("size-3.5 shrink-0 rounded-[4px] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-ink)_18%,transparent)]", p.swatch.className)} />
                      {p.label}
                    </dt>
                    <dd className="m-0 text-[26px] leading-[1.1] font-medium tracking-[-0.02em] tabular-nums">{p.count.toLocaleString("en-GB")}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <StackedBar parts={parts} label="Rows by result" legend={false} table={{ caption: "Rows by result", headers: ["Result", "Rows"] }} />
          </>
        ) : (
          <p className="m-0 text-sm text-ink-muted">{IMPORT_STATUS_TEXT[kind]}</p>
        )}
      </BentoCard>

      <BentoCard title="Rows" titleAs={titleAs} bodyClassName="gap-3">
        <div className="flex flex-col items-stretch gap-2 md:flex-row md:flex-wrap md:items-end md:justify-between md:gap-3">
          <SelectInput
            id={filterId}
            label="Show rows"
            wrapClassName="md:min-w-60"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value as ImportRowResult | "ALL");
              setShown(PAGE);
            }}
          >
            <option value="ALL">All rows ({detail.rows.length})</option>
            {ImportRowResult.options.map((r) => (
              <option key={r} value={r}>
                {ROW_RESULT_INFO[r].label} ({detail.rows.filter((x) => x.result === r).length})
              </option>
            ))}
          </SelectInput>
          <p role="status" className="m-0 text-[13px] text-ink-muted md:mb-3">
            Showing {visible.length.toLocaleString("en-GB")} of {rows.length.toLocaleString("en-GB")} rows
          </p>
        </div>

        {rows.length === 0 ? (
          <p className="m-0 rounded-2xl border border-dashed border-line-strong p-6 text-center text-sm text-ink-muted">No rows have this result.</p>
        ) : (
          <div tabIndex={0} role="region" aria-label="Rows of this import" className="relative hidden overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] md:block">
            <table className="w-full border-collapse text-left text-[13.5px]">
              <caption className="sr-only">Every row in the file with its result, the reason, and any extra flags</caption>
              <thead>
                <tr className="bg-surface-sunken">
                  {["Row", "Result", "Reason", "Flags", "Company"].map((h) => (
                    <th key={h} scope="col" className="px-3.5 py-3 text-xs font-semibold whitespace-nowrap text-ink-muted">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.row_number} className="border-t border-line align-middle">
                    <th scope="row" className="px-3.5 py-3 font-semibold text-ink">
                      {r.row_number}
                    </th>
                    <td className="px-3.5 py-3">
                      <RowResultBadge result={r.result} />
                    </td>
                    <td className="px-3.5 py-3 text-ink">{r.reason ?? <span className="text-ink-muted">None</span>}</td>
                    <td className="px-3.5 py-3">
                      <FlagList row={r} />
                    </td>
                    <td className="px-3.5 py-3">
                      <CompanyLink row={r} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {more ? <div className="hidden md:block">{more}</div> : null}
      </BentoCard>

      {rows.length > 0 ? (
        <ul aria-label="Rows of this import" className="m-0 flex list-none flex-col gap-3 p-0 md:hidden">
          {visible.map((r) => (
            <li key={r.row_number} className="flex flex-col gap-2.5 rounded-card bg-surface p-4 shadow-card">
              <div className="relative z-[3] flex items-start justify-between gap-3">
                <b className="text-[15px] font-semibold">Row {r.row_number}</b>
                <RowResultBadge result={r.result} />
              </div>
              <dl className="m-0 flex flex-col gap-2 text-[13.5px]">
                <div className="grid grid-cols-[58px_minmax(0,1fr)] items-start gap-2">
                  <dt className="leading-[26px] font-medium text-ink-muted">Reason</dt>
                  <dd className="m-0 pt-[3px] leading-snug [overflow-wrap:anywhere]">{r.reason ?? <span className="text-ink-muted">None</span>}</dd>
                </div>
                <div className="grid grid-cols-[58px_minmax(0,1fr)] items-start gap-2">
                  <dt className="leading-[26px] font-medium text-ink-muted">Flags</dt>
                  <dd className="m-0 pt-0.5">
                    <FlagList row={r} />
                  </dd>
                </div>
              </dl>
              <CompanyLink row={r} />
            </li>
          ))}
        </ul>
      ) : null}
      {more ? <div className="md:hidden">{more}</div> : null}
    </div>
  );
}

function FlagList({ row }: { row: ImportRow }) {
  if (row.flags.length === 0) return <span className="text-ink-muted">None</span>;
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
      {row.flags.map((f) => (
        <RowFlagBadge key={f} flag={f} />
      ))}
    </div>
  );
}

function CompanyLink({ row }: { row: ImportRow }) {
  if (!row.company_id) return <span className="text-[13.5px] text-ink-muted">Not created</span>;
  return (
    <Link href={`/companies/${encodeURIComponent(row.company_id)}`} className={OPEN_LINK}>
      {row.result === "DUPLICATE" ? "Open the original" : "Open company"}
      <span className="sr-only"> from row {row.row_number}</span>
    </Link>
  );
}
