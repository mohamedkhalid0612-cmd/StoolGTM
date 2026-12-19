"use client";

import { Check } from "lucide-react";
import { CONFIRM_RESEARCH_TEXT, type Candidate, type DiscoveryRun } from "@/lib/contracts/discovery";
import { plural, shortlistQualifiedScore, type CriterionFilterKey } from "@/lib/ui/discovery";
import { ActionButton } from "./ActionButton";
import { CandidateList } from "./CandidateCard";
import { CriteriaFilter } from "./CriteriaFilter";
import { CardTitle, DCard } from "./DCard";

/**
 * The shortlist (Find companies board): "Shortlist (18 companies stay of 22)" with the live "Showing all companies" line, the criteria filter, then the table
 * (768 px and wider) or one card per company (phones), and under it the confirm button with the research notice. From 1,280 px it takes 8 of 12 columns beside
 * the contact panel. On phones the cards sit on the page itself and the confirm button has a card of its own, as the board draws it.
 * The filter only narrows what you see: confirming still uses every company you kept. Nothing is drawn while no company matches the ticked criteria.
 */
export function ShortlistCard({
  run,
  candidates,
  shown,
  filter,
  onFilter,
  canEdit,
  pendingIds,
  onToggle,
  confirm,
}: {
  run: Pick<DiscoveryRun, "signals">;
  candidates: readonly Candidate[];
  /** The companies the filter lets through (all of them when nothing is ticked). */
  shown: readonly Candidate[];
  filter: readonly CriterionFilterKey[];
  onFilter: (next: CriterionFilterKey[]) => void;
  canEdit: boolean;
  pendingIds: ReadonlySet<string>;
  onToggle: (c: Candidate) => void;
  /** The confirm button: admins, while the shortlist waits. Null leaves it out. */
  confirm: { kept: number; onConfirm: () => void } | null;
}) {
  const kept = candidates.filter((c) => !c.removed).length;
  const overall = shortlistQualifiedScore(candidates);
  return (
    <DCard labelledBy="shortlist-h" className="gap-4 max-md:gap-3 max-md:bg-transparent max-md:p-0 max-md:shadow-none">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <CardTitle id="shortlist-h">
          Shortlist <span className="text-sm font-normal text-ink-muted">({plural(kept, "company stays", "companies stay")} of {candidates.length})</span>
        </CardTitle>
        <p aria-live="polite" className="m-0 inline-flex flex-wrap items-center gap-x-1.5 text-[13px] text-ink-muted">
          {filter.length === 0 ? (
            "Showing all companies"
          ) : (
            <>
              Showing {shown.length} of {candidates.length} ·
              <button type="button" className="inline-flex min-h-11 items-center rounded-md px-1 font-semibold text-link underline underline-offset-[3px]" onClick={() => onFilter([])}>
                Clear filter
              </button>
            </>
          )}
        </p>
      </div>
      {overall ? (
        <div data-testid="overall-qualified-lead-score" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-card bg-accent-soft px-4 py-3 text-brand">
          <p className="m-0 text-[13px] font-semibold">Average fit and reachability score</p>
          <p className="m-0 text-[26px] leading-none font-semibold">
            {overall.score}
            <span className="text-sm font-medium"> / 100</span>
          </p>
          <p className="m-0 text-[12.5px] leading-snug text-ink-muted">
            Average of {plural(overall.scored, "company", "companies")} with a Laya estimate (of {overall.kept} kept). Each score is the share of criteria matched times how likely the company can be reached. For information only: it does not remove or rank anyone.
          </p>
        </div>
      ) : null}
      <CriteriaFilter candidates={candidates} value={filter} onChange={onFilter} run={run} />
      {filter.length > 0 && shown.length === 0 ? <p className="m-0 text-sm text-ink-muted">No company matches all the ticked criteria. Untick one to see more.</p> : null}
      <CandidateList label="Shortlist, best match first" candidates={shown} canEdit={canEdit} pendingIds={pendingIds} showOutcome={false} onToggle={onToggle} />
      {confirm ? (
        <div className="flex flex-col items-start gap-2 pt-1 max-md:rounded-card max-md:bg-surface max-md:p-[18px] max-md:shadow-card">
          <ActionButton wrap icon={Check} disabled={confirm.kept === 0} onClick={confirm.onConfirm} className="max-w-full">
            Confirm and start research for {plural(confirm.kept, "company", "companies")}
          </ActionButton>
          {confirm.kept === 0 ? <p className="m-0 text-sm text-ink-muted">Bring back at least one company to continue.</p> : null}
          <p className="m-0 max-w-[640px] text-[13px] leading-normal text-pretty text-ink-muted">{CONFIRM_RESEARCH_TEXT}</p>
        </div>
      ) : null}
    </DCard>
  );
}
