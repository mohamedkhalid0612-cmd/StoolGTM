import { TriangleAlert } from "lucide-react";
import type { DiscoveryState } from "@/lib/contracts/discovery";
import { allowanceView } from "@/lib/ui/discover-cr012";
import { cx } from "@/lib/ui/cx";
import { ProgressBar } from "@/components/ui/charts/ProgressBar";
import { DCard, CardTitle } from "./DCard";

/**
 * The allowance, as the Find companies board draws it (choices Q1 and S1): "3 of 25 searches used in the last 24 hours. 22 left." (Home's own line; "22 left." is
 * set large as the figure) and a hatched bar. From 20 of 25 the bar turns to the warning pattern and colour, and from 20 to 24 "Few searches left: 4 of 25." shows
 * under it with an alert icon (never colour alone). At 25 the block reason under the disabled button is the only message. The numbers come from the server
 * (`runs_today`, `runs_per_day`); the limit is never typed into the page.
 */
export function Allowance({ state, figureClassName = "text-[40px]" }: { state: Pick<DiscoveryState, "runs_today" | "runs_per_day">; figureClassName?: string }) {
  const a = allowanceView(state);
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <p className="m-0 text-[15px] leading-snug font-medium text-pretty text-ink tabular-nums">
        {a.usedText}. <b className={cx("mt-1.5 block leading-[1.1] font-medium tracking-[-0.03em]", figureClassName)}>{a.leftText}</b>
      </p>
      <ProgressBar value={a.used} max={a.limit} ariaLabel={a.sentence} tone={a.tone} />
      {a.warning ? (
        <p className="m-0 flex items-start gap-1.5 text-[13px] leading-snug font-semibold text-warning">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {a.warning}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The "Searches" card beside the state card (4 of 12 columns from 1,280 px): the allowance, and under a line the one place a new search starts in every state
 * after the first search (`children`: the button, with the buying signals and the reason it cannot be used). Without `children` (researchers and reviewers) it
 * only shows the allowance.
 */
export function SearchesCard({ state, children }: { state: Pick<DiscoveryState, "runs_today" | "runs_per_day">; children?: React.ReactNode }) {
  return (
    <DCard labelledBy="searches-h">
      <CardTitle id="searches-h">Searches</CardTitle>
      <Allowance state={state} />
      {children ? <div className="mt-auto flex flex-col items-start gap-2 border-t border-line pt-3.5">{children}</div> : null}
    </DCard>
  );
}
