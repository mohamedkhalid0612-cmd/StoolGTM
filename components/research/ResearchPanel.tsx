"use client";

import { useId, useState } from "react";
import { ChevronDown, ChevronRight, LoaderCircle } from "lucide-react";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { RunDetail } from "@/lib/contracts/run";
import { isAwaitingAi } from "@/lib/ui/evidence";
import { describeRun, isActive, MAX_PAGES } from "@/lib/ui/research";
import { Banner } from "@/components/companies/Banner";
import { Btn } from "@/components/companies/Btn";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ProgressBar } from "@/components/ui/charts/ProgressBar";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { StatusBadge } from "@/components/ui/StatusBadge";
import type { CompanyResearch } from "./useCompanyResearch";
import { RunLog } from "./RunLog";

/** "8 of up to 10 pages read" as a hatched bar (Company board). Words on top, so the figure never depends on the bar. */
function PageCounter({ pages }: { pages: number }) {
  const text = `${pages} of up to ${MAX_PAGES} pages read`;
  return <ProgressBar label={text} value={pages} max={MAX_PAGES} ariaLabel={text} className="gap-2 [&>div:first-child]:leading-[normal] [&>div:first-child>span]:font-medium [&>div:first-child>span]:text-ink" />;
}

/**
 * Development only (CR-004): the pages are read and the AI step is a task for Claude Code in the IDE. The run stays RESEARCHING,
 * and this page keeps polling and updates by itself when the answer is saved. In production this is never shown.
 */
export function WaitingForClaudeCode() {
  return (
    <div className="flex flex-col gap-1 rounded-2xl bg-surface-sunken px-4 py-3">
      <p className="m-0 text-sm font-semibold text-ink">Pages read. Waiting for Claude Code to find the facts.</p>
      <p className="m-0 text-sm leading-normal text-ink-muted">
        Development mode: the AI step is handled by Claude Code in your IDE. Tell Claude Code: <code className="rounded bg-surface px-1.5 py-0.5 text-[13px]">process the pending AI tasks</code>. This page updates by itself when the answer is saved. It can take a few minutes.
      </p>
    </div>
  );
}

/** What the latest run is doing or how it ended, in plain English. */
function RunStatusBlock({ run, domain }: { run: RunDetail; domain: string }) {
  const d = describeRun(run, domain);
  if (isActive(run.status)) {
    return (
      <div role="status" aria-live="polite" className="flex flex-col gap-3.5">
        <Banner tone="info" title={d.title} icon={<LoaderCircle aria-hidden className="mt-0.5 size-[18px] shrink-0 animate-spin motion-reduce:animate-none" strokeWidth={1.9} />}>
          {d.body}
        </Banner>
        {run.status === "RESEARCHING" ? <PageCounter pages={run.pages_fetched} /> : null}
        {isAwaitingAi(run) ? <WaitingForClaudeCode /> : null}
      </div>
    );
  }
  const tone = d.tone === "neutral" ? "info" : d.tone === "success" ? "ok" : d.tone === "warning" ? "warn" : d.tone;
  return (
    <>
      <Banner tone={tone} title={d.title}>
        {d.body}
      </Banner>
      {run.message && run.status !== "RESEARCHED" ? <p className="m-0 text-sm leading-[1.55] text-pretty text-ink">Message from the run: {run.message}</p> : null}
      {run.status === "RESEARCHED" || run.pages_fetched > 0 ? <PageCounter pages={run.pages_fetched} /> : null}
    </>
  );
}

/**
 * The "Stop researching" confirmation. It is opened from the Cancel research button in the page header (Company choice A1), so the
 * page renders it next to the header and the panel stays a plain card. It is red because it takes something away.
 */
export function CancelResearchDialog({ company, research }: { company: CompanyDetail; research: CompanyResearch }) {
  return (
    <ConfirmDialog
      open={research.confirmCancel}
      title={`Stop researching ${company.name}?`}
      confirmLabel="Stop research"
      busy={research.busy === "cancel"}
      onConfirm={research.cancel}
      onCancel={() => research.setConfirmCancel(false)}
    >
      We stop before the next page is read. Pages already read are kept, the run is marked as cancelled, and you can run it again later.
    </ConfirmDialog>
  );
}

/**
 * "Research" card (M3, FR-RES, FR-CAP-4, FR-LOG-2, Company board): the status chip, what the latest run is doing or how it ended,
 * the pages bar and the run log. The buttons (Research again, Retry, Cancel research) are in the page header (Company choice A1).
 * The server decides everything; this panel only explains it. It never shows page text.
 */
export function ResearchPanel({ company, research }: { company: CompanyDetail; research: CompanyResearch }) {
  const { loaded, loadError, run, actionError, trouble, pollError } = research;
  const [showLog, setShowLog] = useState(false);
  const logId = useId();

  return (
    <BentoCard title="Research" busy={!loaded && !loadError} actions={run ? <StatusBadge status={run.status} /> : null} bodyClassName="gap-3.5">
      <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">
        We read only this company&apos;s own website, politely: robots.txt first, one page at a time, at most {MAX_PAGES} pages. Every step is written to a log you can read below.
      </p>

      {loadError ? (
        <ErrorBox className="mx-auto" title="Could not load research" message={loadError} onRetry={research.reload} />
      ) : !loaded ? (
        <div role="status" aria-label="Loading research" className="flex flex-col gap-3">
          <div aria-hidden className="h-10 w-48 animate-pulse rounded-[10px] bg-surface-sunken" />
          <div aria-hidden className="h-16 animate-pulse rounded-[10px] bg-surface-sunken" />
        </div>
      ) : (
        <>
          {actionError ? (
            <Banner tone="danger" title="Not done">
              {actionError}
            </Banner>
          ) : null}

          {run ? <RunStatusBlock run={run} domain={company.domain} /> : <p className="m-0 text-sm leading-[1.55] text-ink">Research has not been run for this company yet.</p>}

          {trouble > 0 && run && isActive(run.status) ? (
            <Banner tone="warn" title="Having trouble reaching the server">
              The run itself is not affected. We will keep trying to read its progress.
            </Banner>
          ) : null}
          {pollError ? (
            <Banner
              tone="warn"
              title="We lost track of this run"
              className="flex-wrap"
              action={
                <Btn variant="sec" size="sm" onClick={research.checkAgain}>
                  Check again
                </Btn>
              }
            >
              {pollError}
            </Banner>
          ) : null}

          {run ? (
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                aria-expanded={showLog}
                aria-controls={logId}
                onClick={() => setShowLog((v) => !v)}
                className="inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-link underline underline-offset-[3px]"
              >
                {showLog ? <ChevronDown aria-hidden className="size-4" /> : <ChevronRight aria-hidden className="size-4" />}
                {showLog ? "Hide run log" : "Show run log"} ({run.log.length} {run.log.length === 1 ? "line" : "lines"})
              </button>
              <div id={logId} hidden={!showLog} className="flex flex-col gap-2.5">
                <p className="m-0 text-xs leading-[1.45] text-ink-muted">Shows when each step happened, which page, the website&apos;s answer and what robots.txt said. Page text is never kept or shown.</p>
                {showLog ? <RunLog log={run.log} /> : null}
              </div>
            </div>
          ) : null}
        </>
      )}
    </BentoCard>
  );
}
