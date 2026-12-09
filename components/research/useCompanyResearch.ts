"use client";

import { useEffect, useEffectEvent, useState } from "react";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { RunDetail, RunSummary } from "@/lib/contracts/run";
import { api, ApiClientError } from "@/lib/ui/api";
import { can } from "@/lib/ui/permissions";
import { canRetry, isActive, isFinished, startBlockReason, watchRun } from "@/lib/ui/research";
import { useSession } from "@/components/shell/SessionProvider";

type Busy = "start" | "cancel" | "retry" | null;

/**
 * Everything the company page knows about research, in one place, so the header buttons (Research again, Retry, Cancel research)
 * and the Research card share one run (Company choice A1 puts the buttons in the header card).
 *
 * - Loads the latest run and whether an ICP exists, then polls while a run is active (`watchRun`) and tells the page when the
 *   company's status changed (`onCompanyChanged`), so the status chip stays in step with the run.
 * - `start`, `retry` and `cancel` call the API; the server decides everything. A 409 reloads the run and the company.
 * - `startReason` is the plain reason the start button is off, or null (lib/ui/research.ts `startBlockReason`).
 * - It never touches page text: the run log only has the fields the API returns.
 */
export function useCompanyResearch(company: CompanyDetail, onCompanyChanged: () => void) {
  const { me } = useSession();
  const canStart = can(me?.roles, "research");
  const [loaded, setLoaded] = useState<{ run: RunDetail | null; hasIcp: boolean } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [trouble, setTrouble] = useState(0);
  const [pollError, setPollError] = useState<string | null>(null);
  const [pollTick, setPollTick] = useState(0);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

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
      // Keep the status chip in the page header in step with the run.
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

  const startReason = loaded ? startBlockReason({ companyStatus: company.status, hasIcp: loaded.hasIcp, canStart, run }) : null;
  const finished = run ? isFinished(run.status) : false;

  return {
    canStart,
    loaded,
    loadError,
    reload: () => setReloadTick((n) => n + 1),
    run,
    busy,
    actionError,
    trouble,
    pollError,
    checkAgain: () => {
      setPollError(null);
      setTrouble(0);
      setPollTick((n) => n + 1);
    },
    confirmCancel,
    setConfirmCancel,
    startReason,
    finished,
    /** "Research again" once a run exists, otherwise "Research this company". */
    startLabel: run ? "Research again" : "Research this company",
    /** A failed run with attempts left may be retried by someone who can start research. */
    showRetry: !!run && canRetry(run) && canStart,
    /** The Research button shows when there is no run yet or the last one ended. */
    showStart: !run || finished,
    showCancel: !!run && isActive(run.status) && canStart,
    start: () => void act("start", () => api.startResearch(companyId)),
    retry: () => run && void act("retry", () => api.retryRun(run.id)),
    cancel: () => run && void act("cancel", () => api.cancelRun(run.id)),
  };
}

export type CompanyResearch = ReturnType<typeof useCompanyResearch>;
