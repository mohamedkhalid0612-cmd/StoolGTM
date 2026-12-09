"use client";

import { useCallback, useEffect, useState } from "react";
import { CompanyStatus } from "@/lib/contracts/status";
import { getDashboardSummary } from "@/lib/ui/api-cr012-companies";
import { STATUS_SWATCH } from "@/lib/ui/chart-palette";
import { statusCardParts, statusTableRows } from "@/lib/ui/companies-cr012";
import { STATUS_INFO } from "@/components/ui/StatusBadge";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { PillButton } from "@/components/ui/Pill";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { StackedBar } from "@/components/ui/charts/StackedBar";
import { Btn } from "./Btn";

type State = { kind: "loading" } | { kind: "error" } | { kind: "ready"; counts: Record<CompanyStatus, number>; total: number };

const label = (s: CompanyStatus): string => STATUS_INFO[s].label;

/** Grey placeholder of the card while the counts load (Companies board, "Loading"). */
function StatusCardSkeleton() {
  return (
    <div aria-hidden className="flex min-w-0 animate-pulse flex-col gap-4 rounded-card bg-surface p-5 shadow-card sm:p-6">
      <div className="flex flex-col gap-[7px]">
        <div className="h-6 w-[24%] min-w-40 rounded-[10px] bg-surface-sunken" />
        <div className="h-3.5 w-[20%] min-w-32 rounded-[10px] bg-surface-sunken" />
      </div>
      <div className="h-[18px] rounded-full bg-surface-sunken" />
      <div className="flex flex-wrap gap-2">
        {[154, 138, 159, 172, 169, 152, 169, 197, 137, 164, 177, 143, 126].map((w) => (
          <div key={w} className="h-11 max-w-full rounded-full bg-surface-sunken" style={{ width: w }} />
        ))}
      </div>
    </div>
  );
}

/**
 * Companies by status (Companies board, choice S1): a hatched bar with one part per status, and one filter pill per status with
 * its count. A pill filters the list; pressing it again clears the filter. The counts come from one call, GET /api/dashboard/summary,
 * not 15. A status with no companies gets no part and no pill; "Show as table" lists all 15 and the total.
 * When only the counts fail the card stays with a message and Try again (choice C2), and the list below still works.
 */
export function CompanyStatusSummary({ selected, onSelect }: { selected: CompanyStatus | ""; onSelect: (s: CompanyStatus | "") => void }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const s = await getDashboardSummary();
      setState({ kind: "ready", counts: s.companies_by_status, total: s.companies_total });
    } catch {
      setState({ kind: "error" });
    }
  }, []);

  useEffect(() => {
    // Fetch once on arrival; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  if (state.kind === "loading") return <StatusCardSkeleton />;
  if (state.kind === "error") {
    return (
      <BentoCard title="Companies by status">
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-danger-soft px-4 py-3 text-sm leading-normal text-danger">
          <p className="m-0 min-w-0 flex-1">We could not load the counts by status. The list below still works.</p>
          <Btn size="sm" onClick={() => void load()}>
            Try again
          </Btn>
        </div>
      </BentoCard>
    );
  }
  if (state.total === 0) return null;

  const { counts, total } = state;
  const parts = CompanyStatus.options.map((s) => ({ key: s, label: label(s), count: counts[s] ?? 0, swatch: STATUS_SWATCH[s] }));
  const rows = statusTableRows(counts, label);
  return (
    <BentoCard
      title={`${total.toLocaleString("en-GB")} ${total === 1 ? "company" : "companies"} by status`}
      description={
        <>
          <span className="max-md:hidden">Choose a status to filter the table</span>
          <span className="md:hidden">Choose a status to filter the list</span>
        </>
      }
      bodyClassName="gap-4"
      className="gap-4"
    >
      <StackedBar parts={parts} label="Companies by status" legend={false} />
      <div role="group" aria-label="Filter by status" className="grid grid-cols-2 gap-2 md:flex md:flex-wrap">
        {statusCardParts(counts).map(({ status, count }) => (
          <PillButton
            key={status}
            variant="filter"
            size="sm"
            pressed={selected === status}
            swatch={STATUS_SWATCH[status]}
            onClick={() => onSelect(selected === status ? "" : status)}
            className="md:gap-2 md:pl-3 [&>span[aria-hidden]:first-child]:size-4 max-md:justify-start max-md:py-1 max-md:text-[13px] max-md:leading-tight max-md:whitespace-normal max-md:text-left"
          >
            <span className="min-w-0">
              {label(status)}
              <span aria-hidden className="max-md:hidden">
                {" "}
                ·
              </span>
            </span>
            <b className="font-[650] tabular-nums max-md:ml-auto md:ml-0.5">{count.toLocaleString("en-GB")}</b>
          </PillButton>
        ))}
      </div>
      <ChartTable
        className="max-w-[420px]"
        caption="Companies by status"
        columns={[
          { key: "label", header: "Status" },
          { key: "count", header: "Companies", numeric: true },
        ]}
        rows={rows.map((r, i) => (i === rows.length - 1 ? { label: <b className="font-semibold">{r.label}</b>, count: <b>{r.count.toLocaleString("en-GB")}</b> } : r))}
      />
    </BentoCard>
  );
}
