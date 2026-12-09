"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import type { DiscoveryRun } from "@/lib/contracts/discovery";
import { funnelSteps, funnelSummary, searchTermsText } from "@/lib/ui/discover-cr012";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { FunnelChart } from "@/components/ui/charts/FunnelChart";

/**
 * "What was searched" (Find companies board; choices F1 funnel numbers and Q1 "search terms"): the search terms as pills, then the funnel of this search
 * (Search results, Company websites, Not excluded, Showed a match, Shortlisted) with "22 shortlisted │ 37% of search results" on the last step, a spoken summary
 * and "Show as table" listing why each step dropped. The counts are the server's own, grouped by `searchFunnel`; nothing is invented. The table starts open
 * from 768 px (as the board draws it) and closed on phones, where it is a list.
 * `title` is "What the filters removed" when the search found no company.
 */
export function SearchSummary({ run, title = "What was searched" }: { run: Pick<DiscoveryRun, "queries" | "signals" | "counts">; title?: string }) {
  const { total, rows } = funnelSteps(run.counts);
  const meta = searchTermsText(run);
  // Read once on mount: this card only appears after the page has its data, so it never renders on the server.
  const [wide] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches);
  return (
    <BentoCard
      title={title}
      description={<span className="md:hidden">{meta}</span>}
      actions={<span className="hidden text-[13px] whitespace-nowrap text-ink-muted md:inline">{meta}</span>}
    >
      {run.queries.length > 0 ? (
        <ul aria-label="Search terms sent" className="m-0 flex list-none flex-wrap gap-2 p-0">
          {run.queries.map((q) => (
            <li key={`${q.industry}|${q.country}`} className="inline-flex min-h-[34px] max-w-full items-center gap-[7px] rounded-full bg-surface-sunken px-3 py-1.5 text-[13px] leading-snug text-ink">
              <Search aria-hidden className="size-3.5 shrink-0 text-brand" />
              <span className="min-w-0 [overflow-wrap:anywhere]">{q.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {total > 0 ? (
        <>
          <FunnelChart
            label="What was searched"
            summary={funnelSummary(total, rows)}
            steps={rows.map((r) => ({ key: r.key, label: r.label, count: r.count }))}
            height={290}
            table={false}
          />
          <p className="m-0 text-xs leading-snug text-ink-muted">The steps group the counts from this search. They are not the order the search ran in.</p>
          <ChartTable
            caption="Why each step of the search dropped companies"
            defaultOpen={wide}
            columns={[
              { key: "step", header: "Step" },
              { key: "left", header: "Left after this step", numeric: true },
              { key: "removed", header: "Removed at this step", numeric: true },
              { key: "why", header: "Why" },
            ]}
            rows={rows.map((r) => ({ step: r.label, left: r.count, removed: r.removed === null ? "–" : r.removed, why: r.why ?? "–" }))}
          />
        </>
      ) : null}
    </BentoCard>
  );
}
