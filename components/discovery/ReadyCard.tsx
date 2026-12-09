"use client";

import { Search, TriangleAlert, User } from "lucide-react";
import type { IcpSignal } from "@/lib/contracts/icp";
import type { DiscoveryState } from "@/lib/contracts/discovery";
import { NICHE_SPECIFIC_HINT } from "@/lib/ui/niche";
import { ActionButton } from "./ActionButton";
import { Chip } from "./Chip";
import { DCard, BlockTitle, CardTitle } from "./DCard";
import { Allowance } from "./SearchesCard";
import { SignalPicker } from "./SignalPicker";

/**
 * "Ready to search": the card before the organisation's first search (Find companies board, choices P1 and S1). One full-width card: on the left what will be
 * searched (the niche, a preview of the search terms, the buying signals); from 1,024 px on the right, in its own "Searches" panel, the allowance and the Find
 * companies button (below the left part on phones). The preview is only a preview: the exact search terms are listed after the search. Researchers and
 * reviewers see the card without the buying signals and with the button disabled and the reason under it (choice V1).
 */
export function ReadyCard({
  niche,
  broadNiche,
  preview,
  state,
  isAdmin,
  blocked,
  starting,
  signals,
  onSignals,
  onStart,
}: {
  niche: string | null;
  broadNiche: boolean;
  preview: { industry: string; country: string; text: string }[];
  state: Pick<DiscoveryState, "runs_today" | "runs_per_day">;
  isAdmin: boolean;
  blocked: string | null;
  starting: boolean;
  signals: IcpSignal[];
  onSignals: (next: IcpSignal[]) => void;
  onStart: () => void;
}) {
  return (
    <DCard labelledBy="ready-h" className="gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-7 xl:grid-cols-[minmax(0,1fr)_25rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <CardTitle id="ready-h">Ready to search</CardTitle>
        {niche ? (
          <p className="m-0 flex flex-wrap items-center gap-1.5 text-[14.5px]">
            Your niche: <b className="font-semibold [overflow-wrap:anywhere]">{niche}</b>
            <Chip tone="info" icon={User} className="pl-[7px]">From you</Chip>
          </p>
        ) : null}
        {broadNiche ? (
          <p className="m-0 flex items-start gap-2 text-sm text-warning">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>This niche is a single broad word. {NICHE_SPECIFIC_HINT} You can change it on your ICP.</span>
          </p>
        ) : null}
        <p className="m-0 text-[13px] text-pretty text-ink-muted">
          A preview of the search terms, built from your niche (or your ICP&apos;s industries) and countries only. The exact search terms are listed after the search.
        </p>
        {preview.length > 0 ? (
          <ul aria-label="Preview of the search terms" className="m-0 flex list-none flex-wrap gap-2 p-0">
            {preview.map((q) => (
              <li key={`${q.industry}|${q.country}`} className="inline-flex min-h-[34px] max-w-full items-center gap-[7px] rounded-full bg-surface-sunken px-3 py-1.5 text-[13px] leading-snug text-ink">
                <Search aria-hidden className="size-3.5 shrink-0 text-brand" />
                <span className="min-w-0 [overflow-wrap:anywhere]">{q.text}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {isAdmin ? <SignalPicker idPrefix="signals-ready" value={signals} onChange={onSignals} disabled={starting} /> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-2.5 rounded-[18px] bg-surface-sunken p-[18px]">
        <BlockTitle as="h3">Searches</BlockTitle>
        <Allowance state={state} figureClassName="text-[32px]" />
        <div className="mt-auto flex flex-col items-start gap-1.5 pt-1.5">
          <ActionButton icon={Search} loading={starting} disabled={blocked !== null && !starting} onClick={onStart}>
            Find companies
          </ActionButton>
          {blocked ? <p className="m-0 text-[13.5px] text-pretty text-ink-muted">{blocked}</p> : null}
        </div>
      </div>
    </DCard>
  );
}
