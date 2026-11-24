"use client";

import { useId, useState } from "react";
import Link from "next/link";
import type { ImportDetail, ImportSummary } from "@/lib/contracts/company";
import { ImportRowResult } from "@/lib/contracts/status";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { RowFlagBadge, RowResultBadge, ROW_RESULT_INFO } from "@/components/ui/IntakeBadges";

const PAGE = 100;

const COUNT_ITEMS: { key: keyof ImportSummary["counts"]; label: string }[] = [
  { key: "total", label: "Rows in the file" },
  { key: "accepted", label: "Accepted" },
  { key: "rejected_invalid", label: "Rejected (invalid)" },
  { key: "duplicate", label: "Duplicates" },
  { key: "suppressed", label: "Suppressed" },
  { key: "blocked_existing_client", label: "Existing clients" },
  { key: "on_hold", label: "On hold" },
];

/** The counts, as a list of label and number pairs. Numbers are text, so colour never carries the meaning. */
export function ImportCounts({ counts }: { counts: ImportSummary["counts"] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
      {COUNT_ITEMS.map((c) => (
        <div key={c.key} className="rounded-control border border-line bg-background p-3">
          <dt className="text-xs text-muted-aa">{c.label}</dt>
          <dd className="mt-1 text-2xl font-medium text-primary">{counts[c.key].toLocaleString("en-GB")}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Import summary: counts first, then every row with its result badge, reason and flags (FR-IMP-5, AC05). */
export function ImportSummaryView({ detail, headingLevel = 2 }: { detail: ImportDetail; headingLevel?: 2 | 3 }) {
  const [filter, setFilter] = useState<ImportRowResult | "ALL">("ALL");
  const [shown, setShown] = useState(PAGE);
  const filterId = useId();
  const H = `h${headingLevel}` as "h2" | "h3";
  const rows = filter === "ALL" ? detail.rows : detail.rows.filter((r) => r.result === filter);
  const visible = rows.slice(0, shown);

  return (
    <Card aria-labelledby="summary-heading" className="space-y-5">
      <div>
        <H id="summary-heading" className="text-lg">
          Import summary
        </H>
        <p className="mt-1 text-sm text-muted-aa">
          {detail.file_name ?? "Manual import"} · imported {new Date(detail.created_at).toLocaleString("en-GB")}. Each row was checked on its own, so a rejected row never stops the others.
        </p>
      </div>
      <ImportCounts counts={detail.counts} />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <label htmlFor={filterId} className="block text-sm font-medium text-ink">
            Show rows
          </label>
          <select
            id={filterId}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value as ImportRowResult | "ALL");
              setShown(PAGE);
            }}
            className="block min-h-11 rounded-control border border-muted bg-card px-3 text-base text-ink"
          >
            <option value="ALL">All rows ({detail.rows.length})</option>
            {ImportRowResult.options.map((r) => (
              <option key={r} value={r}>
                {ROW_RESULT_INFO[r].label} ({detail.rows.filter((x) => x.result === r).length})
              </option>
            ))}
          </select>
        </div>
        <p role="status" className="text-sm text-muted-aa">
          Showing {visible.length.toLocaleString("en-GB")} of {rows.length.toLocaleString("en-GB")} rows
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-control border border-dashed border-muted p-6 text-center text-sm text-muted-aa">No rows have this result.</p>
      ) : (
        <div tabIndex={0} role="region" aria-label="Rows of this import" className="relative overflow-x-auto rounded-control border border-line">
          <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
            <caption className="sr-only">Every row in the file with its result, the reason, and any extra flags</caption>
            <thead className="bg-background text-ink">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Row
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Result
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Reason
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Flags
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Company
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.row_number} className="border-t border-line align-top">
                  <th scope="row" className="px-3 py-2 font-medium text-ink">
                    {r.row_number}
                  </th>
                  <td className="px-3 py-2">
                    <RowResultBadge result={r.result} />
                  </td>
                  <td className="px-3 py-2 text-ink">{r.reason ?? <span className="text-muted-aa">None</span>}</td>
                  <td className="px-3 py-2">
                    {r.flags.length === 0 ? (
                      <span className="text-muted-aa">None</span>
                    ) : (
                      <div className="flex flex-wrap gap-1.5">
                        {r.flags.map((f) => (
                          <RowFlagBadge key={f} flag={f} />
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {r.company_id ? (
                      <Link href={`/companies/${encodeURIComponent(r.company_id)}`} className="font-medium text-secondary underline">
                        {r.result === "DUPLICATE" ? "Open the original" : "Open company"}
                        <span className="sr-only"> from row {r.row_number}</span>
                      </Link>
                    ) : (
                      <span className="text-muted-aa">Not created</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > shown ? (
        <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
          Show {Math.min(PAGE, rows.length - shown)} more rows
        </Button>
      ) : null}
    </Card>
  );
}
