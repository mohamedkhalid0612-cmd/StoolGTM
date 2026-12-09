"use client";

import Link from "next/link";
import { History } from "lucide-react";
import type { ImportSummary } from "@/lib/contracts/company";
import { cx } from "@/lib/ui/cx";
import { IMPORT_STATUS_TEXT, countsInWords, importStatusKind, resultParts, shortDate, sumCounts } from "@/lib/ui/import-view";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { StackedBar } from "@/components/ui/charts/StackedBar";
import { ImportStatusChip } from "./StatusChip";

const SEE_LINK = "inline-flex min-h-11 items-center text-[13px] font-semibold whitespace-nowrap text-link underline underline-offset-[3px]";

/** A thin bar for one import (12 px, parts 2 px apart), with the counts in words beside it so colour is never needed. */
function MiniBar({ counts }: { counts: ImportSummary["counts"] }) {
  const shown = resultParts(counts).filter((p) => p.count > 0);
  const words = countsInWords(counts);
  return (
    <div className="flex min-w-0 flex-col gap-1.5 md:min-w-60">
      {shown.length > 0 ? (
        <div role="img" aria-label={`Rows by result: ${words}.`} className="flex h-3 gap-0.5 overflow-hidden rounded-full">
          {shown.map((p) => (
            <span key={p.key} className={cx("h-full min-w-1", p.swatch.className)} style={{ flexGrow: p.count, flexBasis: 0 }} />
          ))}
        </div>
      ) : null}
      <span className="text-[12.5px] text-ink-muted">{words || "No rows"}</span>
    </div>
  );
}

function ImportBar({ item }: { item: ImportSummary }) {
  const kind = importStatusKind(item.status);
  if (kind === "completed") return <MiniBar counts={item.counts} />;
  return <p className={cx("m-0 text-[13px] leading-snug", kind === "failed" ? "font-medium text-danger" : "text-ink-muted")}>{IMPORT_STATUS_TEXT[kind]}</p>;
}

function SeeRows({ item }: { item: ImportSummary }) {
  return (
    <Link href={`/import/${encodeURIComponent(item.id)}`} className={SEE_LINK}>
      See every row<span className="sr-only"> of {item.file_name ?? "this import"}</span>
    </Link>
  );
}

/**
 * Earlier imports (Import choice L1): one card with the overall hatched bar for every import listed, its key, a line saying
 * which companies are not counted, "Show as table", and then a table from 768 px with each import's own bar, its counts in words
 * and a short date; below 768 px each import is its own card instead (the 7 tiles per import are gone). Sums of the server's counts only.
 *
 *   <EarlierImports imports={imports} />
 */
export function EarlierImports({ imports }: { imports: readonly ImportSummary[] }) {
  const totals = sumCounts(imports);
  const parts = resultParts(totals);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BentoCard
        title={
          <span className="inline-flex items-center gap-[9px]">
            <History aria-hidden className="size-5 shrink-0 text-brand" />
            Earlier imports
          </span>
        }
        description={`${totals.total.toLocaleString("en-GB")} rows from ${imports.length} ${imports.length === 1 ? "import" : "imports"}`}
        bodyClassName="gap-3.5"
      >
        <div className="flex flex-col gap-2.5">
          <StackedBar parts={parts} label="Rows by result" />
          <p className="m-0 text-[12.5px] leading-snug text-ink-muted">Rows from the CSV imports listed here. Companies added by hand or from Discover are not counted.</p>
          <ChartTable
            caption="Rows by result, all earlier imports"
            columns={[
              { key: "result", header: "Result" },
              { key: "rows", header: "Rows", numeric: true },
            ]}
            rows={[...parts.map((p) => ({ result: p.label, rows: p.count })), { result: "All rows", rows: totals.total }]}
          />
        </div>

        <div tabIndex={0} role="region" aria-label="Earlier imports" className="relative hidden overflow-x-auto rounded-2xl shadow-[inset_0_0_0_1px_var(--p-line)] md:block">
          <table className="w-full border-collapse text-left text-[13.5px]">
            <caption className="sr-only">Earlier imports, newest first</caption>
            <thead>
              <tr className="bg-surface-sunken">
                <th scope="col" className="px-3.5 py-3 text-xs font-semibold whitespace-nowrap text-ink-muted">
                  File
                </th>
                <th scope="col" className="px-3.5 py-3 text-xs font-semibold whitespace-nowrap text-ink-muted">
                  Status
                </th>
                <th scope="col" className="px-3.5 py-3 text-xs font-semibold whitespace-nowrap text-ink-muted">
                  Rows by result
                </th>
                <th scope="col" className="px-3.5 py-3 text-right text-xs font-semibold whitespace-nowrap text-ink-muted">
                  Rows
                </th>
                <th scope="col" className="px-3.5 py-3">
                  <span className="sr-only">Rows of this import</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {imports.map((i) => (
                <tr key={i.id} className="border-t border-line align-middle">
                  <th scope="row" className="px-3.5 py-3 text-left font-normal">
                    <b className="block font-semibold whitespace-nowrap">{i.file_name ?? "Manual import"}</b>
                    <span className="text-[12.5px] text-ink-muted">{shortDate(i.created_at)}</span>
                  </th>
                  <td className="px-3.5 py-3">
                    <ImportStatusChip status={i.status} />
                  </td>
                  <td className="px-3.5 py-3">
                    <ImportBar item={i} />
                  </td>
                  <td className="px-3.5 py-3 text-right tabular-nums">
                    {importStatusKind(i.status) === "completed" ? (
                      <b className="font-semibold">{i.counts.total.toLocaleString("en-GB")}</b>
                    ) : (
                      <>
                        <span className="text-ink-muted" aria-hidden>
                          –
                        </span>
                        <span className="sr-only">not counted</span>
                      </>
                    )}
                  </td>
                  <td className="px-3.5 py-1">
                    <SeeRows item={i} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </BentoCard>

      <ul aria-label="Earlier imports" className="m-0 flex list-none flex-col gap-4 p-0 md:hidden">
        {imports.map((i) => {
          const completed = importStatusKind(i.status) === "completed";
          return (
            <li key={i.id} className="flex flex-col gap-2.5 rounded-card bg-surface p-4 shadow-card">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <b className="text-[15px] font-semibold [overflow-wrap:anywhere]">{i.file_name ?? "Manual import"}</b>
                  <span className="block text-[13px] text-ink-muted">
                    {shortDate(i.created_at)}
                    {completed ? ` · ${i.counts.total.toLocaleString("en-GB")} rows` : ""}
                  </span>
                </div>
                <ImportStatusChip status={i.status} />
              </div>
              <ImportBar item={i} />
              <SeeRows item={i} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
