"use client";

import { useEffect, useEffectEvent, useId, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, LoaderCircle, Search } from "lucide-react";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { RunDetail, RunSummary } from "@/lib/contracts/run";
import { api, ApiClientError } from "@/lib/ui/api";
import { isAwaitingAi } from "@/lib/ui/evidence";
import { canRetry, describeRun, isActive, isFinished, MAX_PAGES, startBlockReason, watchRun } from "@/lib/ui/research";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Alert, ErrorState, Skeleton } from "@/components/ui/States";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useSession } from "@/components/shell/SessionProvider";
import { RunLog } from "./RunLog";

type Busy = "start" | "cancel" | "retry" | null;

function PageCounter({ pages, active }: { pages: number; active: boolean }) {
  const pct = Math.min(100, Math.round((pages / MAX_PAGES) * 100));
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium text-ink">
        {pages} of up to {MAX_PAGES} pages read
      </p>
      <div role="progressbar" aria-label="Pages read" aria-valuemin={0} aria-valuemax={MAX_PAGES} aria-valuenow={pages} aria-valuetext={`${pages} of up to ${MAX_PAGES} pages read`} className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-line">
        <div className={active ? "h-full rounded-full bg-secondary transition-[width] duration-500" : "h-full rounded-full bg-primary"} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * Development only (CR-004): the pages are read and the AI step is a task for Claude Code in the IDE. The run stays RESEARCHING,
 * and this page keeps polling and updates by itself when the answer is saved. In production this is never shown.
 */
export function WaitingForClaudeCode() {
  return (
    <div className="space-y-1 rounded-control border border-secondary/30 bg-card p-3">
      <p className="text-sm font-medium text-ink">Pages read. Waiting for Claude Code to find the facts.</p>
      <p className="text-sm text-muted-aa">
        Development mode: the AI step is handled by Claude Code in your IDE. Tell Claude Code: <code>process the pending AI tasks</code>. This page updates by itself when the answer is saved. It can take a few minutes.
      </p>
    </div>
  );
}

/** What the latest run is doing or how it ended, in plain English. */
function RunStatusBlock({ run, domain }: { run: RunDetail; domain: string }) {
  const d = describeRun(run, domain);
  if (isActive(run.status)) {
    return (
      <div className="space-y-3 rounded-control border border-secondary/30 bg-card p-4">
        <StatusBadge status={run.status} />
        <div role="status" aria-live="polite" className="space-y-3">
          <div className="flex items-center gap-2">
            <LoaderCircle aria-hidden className="size-4 animate-spin text-secondary" />
            <p className="text-sm font-medium text-ink">{d.title}</p>
          </div>
          <p className="text-sm text-muted-aa">{d.body}</p>
          {run.status === "RESEARCHING" ? <PageCounter pages={run.pages_fetched} active /> : null}
          {isAwaitingAi(run) ? <WaitingForClaudeCode /> : null}
        </div>
      </div>
    );
  }
  const tone = d.tone === "neutral" ? "info" : d.tone;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={run.status} />
      </div>
      <Alert tone={tone} title={d.title}>
        <p>{d.body}</p>
        {run.message && run.status !== "RESEARCHED" ? <p className="mt-1">Message from the run: {run.message}</p> : null}
      </Alert>
      {run.status === "RESEARCHED" || run.pages_fetched > 0 ? <PageCounter pages={run.pages_fetched} active={false} /> : null}
    </div>
  );
}

/**
 * "Research this company" with live progress, Cancel (confirmed), Retry for a failed run and the run log (M3, FR-RES, FR-CAP-4, FR-LOG-2).
 * The server decides everything; this panel only explains it. It never shows page text.
 */
export function ResearchPanel({ company, onCompanyChanged }: { company: CompanyDetail; onCompanyChanged: () => void }) {
  const { me } = useSession();
  const canStart = !!me?.roles.some((r) => r === "admin" || r === "researcher");
  const [loaded, setLoaded] = useState<{ run: RunDetail | null; hasIcp: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [trouble, setTrouble] = useState(0);
  const [pollError, setPollError] = useState<string | null>(null);
  const [pollTick, setPollTick] = useState(0);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const reasonId = useId();
  const logId = useId();

  const companyId = company.id;
  const notifyCompany = useEffectEvent(() => onCompanyChanged());

  // Load the latest run and whether an ICP exists.
  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        const [latest, icp] = await Promise.all([api.getLatestRun(companyId), api.getIcp()]);
        if (stale) return;
        setLoadError(null);
        setRun(latest.run);
        setLoaded({ run: latest.run, hasIcp: icp.current !== null });
      } catch (e) {
        if (!stale) setLoadError(e instanceof Error ? e.message : "Something went wrong.");
      }
    })();
    return () => {
      stale = true;
    };
  }, [companyId, reloadTick]);

  // Poll while a run is active.
  const activeId = run && isActive(run.status) ? run.id : null;
  const startStatus = run?.status ?? "QUEUED";
  useEffect(() => {
    if (!activeId) return;
    const ctrl = new AbortController();
    let last: string = startStatus;
    const onUpdate = (r: RunDetail) => {
      setRun(r);
      // Keep the status badge in the page header in step with the run.
      if (r.status !== last && !isFinished(r.status)) notifyCompany();
      last = r.status;
    };
    watchRun(activeId, onUpdate, { signal: ctrl.signal, onTrouble: setTrouble })
      .then((final) => {
        if (final) {
          setPollError(null);
          notifyCompany();
        }
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setPollError(e instanceof Error ? e.message : "We lost track of this run.");
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, pollTick]);

  async function act(kind: Exclude<Busy, null>, action: () => Promise<RunSummary>) {
    setBusy(kind);
    setActionError(null);
    setPollError(null);
    try {
      const s = await action();
      setRun((prev) => ({ ...s, log: prev && prev.id === s.id ? prev.log : [] }));
      onCompanyChanged();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "That did not work. Please try again.");
      if (e instanceof ApiClientError && e.status === 409) {
        setReloadTick((n) => n + 1);
        onCompanyChanged();
      }
    } finally {
      setBusy(null);
      setConfirmCancel(false);
    }
  }

  const reason = loaded ? startBlockReason({ companyStatus: company.status, hasIcp: loaded.hasIcp, canStart, run }) : null;
  const finished = run ? isFinished(run.status) : false;
  const startLabel = run ? "Research again" : "Research this company";

  return (
    <Card aria-labelledby="research-heading" className="space-y-4">
      <h2 id="research-heading" className="text-lg">
        Research
      </h2>
      <p className="max-w-2xl text-sm text-muted-aa">
        We read only this company&apos;s own website, politely: robots.txt first, one page at a time, at most {MAX_PAGES} pages. Every step is written to a log you can read below.
      </p>

      {loadError ? (
        <ErrorState title="Could not load research" message={loadError} onRetry={() => setReloadTick((n) => n + 1)} />
      ) : !loaded ? (
        <div role="status" aria-label="Loading research" className="space-y-3">
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        <>
          {actionError ? (
            <Alert tone="danger" title="Not done">
              {actionError}
            </Alert>
          ) : null}

          {run ? <RunStatusBlock run={run} domain={company.domain} /> : <p className="text-sm text-muted-aa">Research has not been run for this company yet.</p>}

          {trouble > 0 && run && isActive(run.status) ? (
            <Alert tone="warning" title="Having trouble reaching the server">
              The run itself is not affected. We will keep trying to read its progress.
            </Alert>
          ) : null}
          {pollError ? (
            <Alert tone="warning" title="We lost track of this run">
              {pollError}
              <span className="mt-2 block">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setPollError(null);
                    setTrouble(0);
                    setPollTick((n) => n + 1);
                  }}
                >
                  Check again
                </Button>
              </span>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            {run && canRetry(run) && canStart ? (
              <Button loading={busy === "retry"} onClick={() => void act("retry", () => api.retryRun(run.id))}>
                Retry
              </Button>
            ) : null}
            {!run || finished ? (
              <Button
                variant={run && canRetry(run) ? "secondary" : "primary"}
                disabled={reason !== null}
                loading={busy === "start"}
                aria-describedby={reason ? reasonId : undefined}
                onClick={() => void act("start", () => api.startResearch(company.id))}
              >
                <Search aria-hidden className="size-4" />
                {startLabel}
              </Button>
            ) : null}
            {run && isActive(run.status) && canStart ? (
              <Button variant="secondary" disabled={run.cancel_requested} loading={busy === "cancel"} onClick={() => setConfirmCancel(true)}>
                Cancel research
              </Button>
            ) : null}
          </div>
          {reason && (!run || finished) ? (
            <p id={reasonId} className="text-sm text-muted-aa">
              {reason}{" "}
              {reason.startsWith("Set up your ICP") ? (
                <Link href="/icp" className="font-medium text-secondary underline">
                  Go to the ICP page
                </Link>
              ) : null}
            </p>
          ) : null}

          {run ? (
            <div className="space-y-3 border-t border-line pt-4">
              <button
                type="button"
                aria-expanded={showLog}
                aria-controls={logId}
                onClick={() => setShowLog((v) => !v)}
                className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-secondary underline"
              >
                {showLog ? <ChevronDown aria-hidden className="size-4" /> : <ChevronRight aria-hidden className="size-4" />}
                {showLog ? "Hide run log" : "Show run log"} ({run.log.length} {run.log.length === 1 ? "line" : "lines"})
              </button>
              <div id={logId} hidden={!showLog} className="space-y-2">
                <p className="text-xs text-muted-aa">Shows when each step happened, which page, the website&apos;s answer and what robots.txt said. Page text is never kept or shown.</p>
                {showLog ? <RunLog log={run.log} /> : null}
              </div>
            </div>
          ) : null}

          <ConfirmDialog
            open={confirmCancel}
            title={`Stop researching ${company.name}?`}
            confirmLabel="Stop research"
            busy={busy === "cancel"}
            onConfirm={() => run && void act("cancel", () => api.cancelRun(run.id))}
            onCancel={() => setConfirmCancel(false)}
          >
            We stop before the next page is read. Pages already read are kept, the run is marked as cancelled, and you can run it again later.
          </ConfirmDialog>
        </>
      )}
    </Card>
  );
}
