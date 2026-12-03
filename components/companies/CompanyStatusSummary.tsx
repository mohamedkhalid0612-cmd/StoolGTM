"use client";

import { useEffect, useState } from "react";
import { CompanyStatus } from "@/lib/contracts/status";
import { api } from "@/lib/ui/api";
import { STATUS_INFO } from "@/components/ui/StatusBadge";
import { StackedBar, StatGrid, StatTile, type StatPart } from "@/components/ui/Stats";

const SWATCH: Partial<Record<CompanyStatus, string>> = {
  IMPORTED: "bg-[#c9d6cd]",
  QUEUED: "bg-[#b0c2b8]",
  RESEARCHING: "bg-[#93aa9d]",
  RESEARCHED: "bg-accent",
  NEEDS_RESOLUTION: "bg-secondary",
  ON_HOLD: "bg-[#f3d9a4]",
};

/**
 * Companies by status, as a bar and a tile per status that has companies (approved preview 2026-12-03). The totals come from
 * GET /api/companies with one status each (page size 1), the same way the dashboard counts; a failed count is left out, never guessed.
 * Clicking a tile filters the table by that status; clicking it again clears the filter.
 */
export function CompanyStatusSummary({ selected, onSelect }: { selected: CompanyStatus | ""; onSelect: (s: CompanyStatus | "") => void }) {
  const [counts, setCounts] = useState<Partial<Record<CompanyStatus, number>> | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.allSettled(CompanyStatus.options.map((s) => api.listCompanies({ status: s, page_size: 1 }))).then((results) => {
      if (!live) return;
      const next: Partial<Record<CompanyStatus, number>> = {};
      results.forEach((r, i) => {
        if (r.status === "fulfilled") next[CompanyStatus.options[i]] = r.value.total;
      });
      setCounts(next);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!counts) return null;
  const parts: (StatPart & { status: CompanyStatus })[] = CompanyStatus.options
    .filter((s) => (counts[s] ?? 0) > 0)
    .map((s) => ({ key: s, status: s, label: STATUS_INFO[s].label, count: counts[s] ?? 0, swatch: SWATCH[s] ?? "bg-muted-aa", tone: s === "ON_HOLD" || s === "NEEDS_RESOLUTION" ? "warning" : undefined }));
  const total = parts.reduce((n, p) => n + p.count, 0);
  if (total === 0) return null;

  return (
    <section aria-labelledby="by-status-h" className="mb-4 space-y-3 rounded-card border border-line bg-card p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="by-status-h" className="text-xs font-semibold tracking-[0.06em] text-muted-aa uppercase">
          {total.toLocaleString("en-GB")} {total === 1 ? "company" : "companies"} by status
        </h2>
        <p className="text-[13px] text-muted-aa">Choose a status to filter the table</p>
      </div>
      <StackedBar parts={parts} label="Companies by status" />
      <StatGrid label="Filter by status">
        {parts.map((p) => (
          <StatTile key={p.key} part={p} pressed={selected === p.status} onClick={() => onSelect(selected === p.status ? "" : p.status)} />
        ))}
      </StatGrid>
    </section>
  );
}
