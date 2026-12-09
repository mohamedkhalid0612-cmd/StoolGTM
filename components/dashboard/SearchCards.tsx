import { TriangleAlert } from "lucide-react";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ChartTable } from "@/components/ui/charts/ChartTable";
import { FunnelChart } from "@/components/ui/charts/FunnelChart";
import { ProgressBar } from "@/components/ui/charts/ProgressBar";
import { KpiLine, KpiValue } from "@/components/ui/Kpi";
import { MAX_RAW_RESULTS, SHORTLIST_SIZE, type DiscoveryState } from "@/lib/contracts/discovery";
import type { IcpVersion } from "@/lib/contracts/icp";
import { cx } from "@/lib/ui/cx";
import { discoverView, researchStartedText, confirmOutcome } from "@/lib/ui/discovery";
import { shortDay, localToday } from "@/lib/ui/date-range";
import { confirmedBreakdown, icpFacts, searchSteps, searchTermsText, searchWhen, searchesUsed } from "@/lib/ui/home";
import type { LoadState } from "./KpiCard";
import { Block, CardLink, Dashed, PHONE_CARD, StatusChip, TIGHT_CARD } from "./parts";

/**
 * Latest search, Searches used and ICP (CR-012 Home board "Latest search", "Searches used", "ICP"; page choices Home 14 to 21, U1, V1, W1, X1).
 * Read-only for every role: the buttons that change things stay on Discover and the ICP page.
 */

const DIVIDER = <span aria-hidden> · </span>;

export function LatestSearchCard({
  state,
  discovery,
  tz,
  today,
  isAdmin,
}: {
  state: LoadState;
  discovery: DiscoveryState | null;
  tz: string;
  today: string;
  isAdmin: boolean;
}) {
  const run = state === "ready" ? (discovery?.run ?? null) : null;
  const view = state === "ready" && discovery ? discoverView(discovery, true) : null;

  if (state === "loading") {
    return (
      <BentoCard className={PHONE_CARD} title="Latest search" busy>
        <Block className="h-4 w-[55%]" />
        <Block className="h-[230px] w-full" />
      </BentoCard>
    );
  }
  if (state === "error" || !discovery) {
    return (
      <BentoCard className={PHONE_CARD} title="Latest search">
        <Dashed role="alert">The latest search could not load.</Dashed>
      </BentoCard>
    );
  }
  if (!run || !view) {
    return (
      <BentoCard className={PHONE_CARD} title="Latest search" description="No search yet">
        <Dashed>No search has run yet.</Dashed>
        {isAdmin ? <CardLink href="/discover">Find companies on Discover</CardLink> : null}
      </BentoCard>
    );
  }

  const when = view === "searching" ? `Started ${searchWhen(run.created_at, tz, today, "sentence")}` : null;
  const subtitle =
    when ?? (
      <>
        <span className="whitespace-nowrap">{searchWhen(run.created_at, tz, today, "label")}</span>
        {DIVIDER}
        <span className="whitespace-nowrap">ICP version {run.icp_version}</span>
        {DIVIDER}
        <span className="whitespace-nowrap">{searchTermsText(run)}</span>
      </>
    );

  if (view === "searching") {
    return (
      <BentoCard className={PHONE_CARD} title="Latest search" description={subtitle} actions={<StatusChip tone="info">Searching</StatusChip>}>
        <div role="status" className="flex min-h-[10rem] flex-col items-center justify-center gap-3 rounded-[16px] bg-surface-sunken px-4 py-6 text-center text-sm text-ink">
          <span aria-hidden className="size-6 animate-spin rounded-full border-[3px] border-line border-t-brand" />
          <p className="m-0 font-medium">Searching the web for companies like your customers…</p>
          <p className="m-0 max-w-[30rem] text-[13px] text-ink-muted">You can leave this page and come back. The search keeps running, and the shortlist will be on Discover when it finishes.</p>
        </div>
      </BentoCard>
    );
  }

  if (view === "failed") {
    return (
      <BentoCard className={PHONE_CARD} title="Latest search" description={subtitle} actions={<StatusChip tone="danger">Did not finish</StatusChip>}>
        <div className="flex flex-col gap-1.5 rounded-[16px] bg-danger-soft p-4 text-sm text-ink">
          <p className="m-0 font-semibold">The search did not finish</p>
          <p className="m-0 text-ink-muted">{run.message ?? "Something went wrong while searching. Nothing was saved."}</p>
        </div>
        <CardLink href="/discover">Open Discover</CardLink>
      </BentoCard>
    );
  }

  if (view === "stale") {
    return (
      <BentoCard className={PHONE_CARD} title="Latest search" description={subtitle} actions={<StatusChip tone="warning">Out of date</StatusChip>}>
        <div className="flex flex-col gap-1.5 rounded-[16px] bg-warning-soft p-4 text-sm text-ink">
          <p className="m-0 font-semibold">This shortlist is out of date</p>
          <p className="m-0 text-ink-muted">Your ICP or your selected offer changed after this search. You cannot confirm it. Find companies again to get a new shortlist.</p>
        </div>
        <CardLink href="/discover">Open Discover</CardLink>
      </BentoCard>
    );
  }

  // Finished: ready to confirm (or nothing found), or confirmed. All of them keep the funnel of the counts.
  const confirmed = view === "confirmed";
  const nothing = view === "empty";
  const steps = searchSteps(run.counts);
  const breakdown = confirmed ? confirmedBreakdown(discovery.candidates) : null;
  const started = confirmed ? confirmOutcome(discovery.candidates).researchStarted : 0;
  const chip = confirmed ? <StatusChip tone="success">Confirmed</StatusChip> : nothing ? <StatusChip tone="warning">Nothing found</StatusChip> : <StatusChip tone="info">Ready to confirm</StatusChip>;

  return (
    <BentoCard className={PHONE_CARD} title="Latest search" description={subtitle} actions={chip}>
      {/* From 1,280 px the chart is 8 px wider on each side: inside the card at 1,440 px with a scrollbar it is 510 px, 2 px under the 512 px where the library draws columns. */}
      <FunnelChart label="Latest search" steps={steps} height={280} table={false} className="xl:-mx-2 [&_[role=img]_.justify-between]:leading-4" />
      {nothing ? <p className="m-0 text-sm text-ink-muted">{run.message ?? "No company matched your ICP in this search."}</p> : null}
      {confirmed ? (
        <div className="flex flex-col gap-1 text-sm text-ink">
          <p className="m-0 font-medium">{researchStartedText(started)}</p>
          {breakdown ? <p className="m-0 text-ink-muted">{breakdown}</p> : null}
        </div>
      ) : null}
      {/* "Show as table" and the link share one row (the board's card footer); an open table takes the whole row and the link goes under it. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4">
        <ChartTable
          caption="Latest search"
          columns={[
            { key: "step", header: "Step" },
            { key: "count", header: "Companies", numeric: true },
          ]}
          rows={steps.map((s) => ({ step: s.label, count: s.count }))}
          className="open:basis-full"
        />
        <CardLink href="/discover">{confirmed || nothing ? "Open Discover" : "Open the shortlist"}</CardLink>
      </div>
    </BentoCard>
  );
}

export function SearchesUsedCard({ state, discovery, hasIcp }: { state: LoadState; discovery: DiscoveryState | null; hasIcp: boolean | null }) {
  if (state === "loading") {
    return (
      <BentoCard className={cx(PHONE_CARD, TIGHT_CARD)} title="Searches used" busy>
        <Block className="h-4 w-[70%]" />
        <Block className="h-3.5 w-full" />
      </BentoCard>
    );
  }
  if (state === "error" || !discovery) {
    return (
      <BentoCard className={cx(PHONE_CARD, TIGHT_CARD)} title="Searches used">
        <Dashed role="alert">Searches used could not load.</Dashed>
      </BentoCard>
    );
  }
  if (hasIcp === false) {
    return (
      <BentoCard className={cx(PHONE_CARD, TIGHT_CARD)} title="Searches used">
        <p className="m-0 text-sm text-ink-muted">Searching needs a finished ICP and a chosen offer.</p>
      </BentoCard>
    );
  }
  const u = searchesUsed(discovery.runs_today, discovery.runs_per_day);
  return (
    <BentoCard className={cx(PHONE_CARD, TIGHT_CARD)} title="Searches used" bodyClassName="gap-3!">
      <ProgressBar
        value={u.used}
        max={u.limit}
        tone={u.tone}
        ariaLabel={u.ariaLabel}
        label={
          <span className="leading-tight text-ink">
            <b className="font-semibold">
              {u.used} of {u.limit} searches used in the last 24 hours.
            </b>{" "}
            <b className="font-semibold whitespace-nowrap">{u.left} left.</b>
          </span>
        }
      />
      {u.warning ? (
        <p className="m-0 flex items-start gap-1.5 text-[13px] font-semibold text-warning">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {u.warning}
        </p>
      ) : null}
      <p className="m-0 text-xs text-ink-muted">
        Each search reads at most {MAX_RAW_RESULTS} results and shortlists at most {SHORTLIST_SIZE}.
      </p>
    </BentoCard>
  );
}

export function IcpCard({ state, icp, tz, isAdmin }: { state: LoadState; icp: IcpVersion | null; tz: string; isAdmin: boolean }) {
  if (state === "loading") {
    return (
      <BentoCard className={cx(PHONE_CARD, TIGHT_CARD)} title="ICP" busy>
        <Block className="h-4 w-[60%]" />
        <Block className="h-10 w-[30%]" />
        <Block className="h-20 w-full" />
      </BentoCard>
    );
  }
  if (state === "error") {
    return (
      <BentoCard className={cx(PHONE_CARD, TIGHT_CARD)} title="ICP">
        <Dashed role="alert">The ICP could not load.</Dashed>
      </BentoCard>
    );
  }
  if (!icp) {
    return (
      <BentoCard className={cx(PHONE_CARD, TIGHT_CARD)} title="ICP">
        <Dashed>No ICP yet. We create it by reading your website, so there is no form. Research cannot start until it exists.</Dashed>
        <CardLink href="/icp">{isAdmin ? "Create it from your website" : "See the ICP"}</CardLink>
      </BentoCard>
    );
  }
  const facts = icpFacts(icp);
  const changed = shortDay(localToday(tz, new Date(icp.created_at)));
  return (
    <BentoCard className={cx(PHONE_CARD, TIGHT_CARD)} bodyClassName="gap-3!"
      title="ICP"
      description={
        <>
          <span className="whitespace-nowrap">Version {facts.version} is active</span>
          {facts.how ? (
            <>
              {DIVIDER}
              <span className="whitespace-nowrap">{facts.how}</span>
            </>
          ) : null}
          {DIVIDER}
          <span className="whitespace-nowrap">{changed}</span>
        </>
      }
    >
      {facts.confidence !== null ? (
        <KpiLine className="items-end gap-x-3">
          <KpiValue value={facts.confidence} size="md" />
          <span className="text-[13px] leading-snug text-ink-muted">
            confidence, out of 100
            <br />
            worked out by StoolGTM, not by AI
          </span>
        </KpiLine>
      ) : null}
      {facts.rows.length > 0 ? (
        <dl className="m-0 grid grid-cols-[6rem_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-[13px] leading-tight">
          {facts.rows.map((r) => (
            <div key={r.label} className="contents">
              <dt className="text-ink-muted">{r.label}</dt>
              <dd className="m-0 font-medium text-ink">{r.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <CardLink href="/icp">Open your ICP</CardLink>
    </BentoCard>
  );
}
