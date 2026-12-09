"use client";

import { useEffect, useState } from "react";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { FindingList, ScoreResult } from "@/lib/contracts/evidence";
import { api } from "@/lib/ui/api";
import { canResolve, isContactFinding, openConflicts } from "@/lib/ui/evidence";
import { Banner } from "@/components/companies/Banner";
import { BentoCard } from "@/components/ui/bento/BentoCard";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { useSession } from "@/components/shell/SessionProvider";
import { ConflictResolution } from "./ConflictResolution";
import { FindingsList, InjectionBanner } from "./FindingsList";
import { ScoreCard } from "./ScoreCard";

interface Loaded {
  findings: FindingList;
  score: ScoreResult;
}

/**
 * Evidence on the company detail page (M4, CR-012 Company board): the score card, the conflict to resolve (when there is one) and
 * the findings. The server decides every label, score and `citable` flag; this panel only shows them. It re-reads whenever the
 * company's status changes, which is how a finished research run or a resolution shows up.
 *
 * While a new run is going (the company is Queued or Researching) the facts and score on screen are the previous run's, and the
 * card says so ("From the previous run", Company choice E1) until the new run finishes.
 */
export function EvidencePanel({ company, onCompanyChanged }: { company: CompanyDetail; onCompanyChanged: () => void }) {
  const { me } = useSession();
  const canChoose = canResolve(me?.roles);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [justResolved, setJustResolved] = useState(false);

  const companyId = company.id;
  const status = company.status;
  useEffect(() => {
    let stale = false;
    (async () => {
      try {
        const [findings, score] = await Promise.all([api.getFindings(companyId), api.getScore(companyId)]);
        if (stale) return;
        setError(null);
        setLoaded({ findings, score });
      } catch (e) {
        if (!stale) setError(e instanceof Error ? e.message : "Something went wrong.");
      }
    })();
    return () => {
      stale = true;
    };
    // Re-read when the company's status changes (a run finished, or a conflict was resolved).
  }, [companyId, status, tick]);

  const allFindings = loaded?.findings.findings ?? [];
  const findings = allFindings.filter((f) => !isContactFinding(f)); // contact details have their own card and never count as facts
  const conflicts = loaded ? openConflicts(findings) : [];
  const showConflict = loaded?.score.status === "NEEDS_RESOLUTION" && conflicts.length > 0;
  const nothingYet = loaded && loaded.score.status === "NOT_RESEARCHED" && findings.length === 0;
  const fromPreviousRun = !!loaded && !nothingYet && (status === "QUEUED" || status === "RESEARCHING");

  return (
    <BentoCard
      title="Evidence and score"
      busy={!loaded && !error}
      actions={fromPreviousRun ? <span className="inline-flex h-6 items-center rounded-full bg-surface-sunken px-2.5 text-xs font-semibold whitespace-nowrap text-ink-muted">From the previous run</span> : null}
      bodyClassName="gap-4"
    >
      {error ? (
        <ErrorBox className="mx-auto" title="Could not load the evidence" message={error} onRetry={() => setTick((n) => n + 1)} />
      ) : !loaded ? (
        <div role="status" aria-label="Loading evidence" className="flex flex-col gap-3">
          <div aria-hidden className="h-8 w-56 animate-pulse rounded-[10px] bg-surface-sunken" />
          <div aria-hidden className="h-24 animate-pulse rounded-[10px] bg-surface-sunken" />
          <div aria-hidden className="h-24 animate-pulse rounded-[10px] bg-surface-sunken" />
        </div>
      ) : nothingYet ? (
        <div className="flex flex-col items-center gap-2 rounded-[18px] border-[1.5px] border-dashed border-line-strong px-4 py-7 text-center">
          <h3 className="m-0 text-base leading-snug font-bold text-ink">Nothing researched yet</h3>
          <p className="m-0 text-sm text-pretty text-ink-muted">Once research has run, the facts we found and the score against your ICP appear here.</p>
        </div>
      ) : (
        <>
          {loaded.findings.injection_flagged ? <InjectionBanner /> : null}

          <section aria-labelledby="score-heading" className="flex flex-col gap-3">
            <h3 id="score-heading" className="m-0 mt-1 text-base leading-[normal] font-semibold tracking-[-0.005em]">
              Score against your ICP
            </h3>
            {justResolved ? <Banner tone="ok">Choice saved. The company has been scored again.</Banner> : null}
            <ScoreCard result={loaded.score} findings={findings} />
          </section>

          {showConflict ? (
            <ConflictResolution
              companyId={companyId}
              groups={conflicts}
              canChoose={canChoose}
              onResolved={(score) => {
                setJustResolved(true);
                // Show the new score at once, then re-read the findings (the chosen one is now citable, the other rejected).
                setLoaded((prev) => (prev ? { ...prev, score } : prev));
                setTick((n) => n + 1);
                onCompanyChanged();
              }}
            />
          ) : null}

          <div aria-hidden className="my-1 h-px bg-line" />

          <section aria-labelledby="findings-heading" className="flex flex-col gap-3">
            <h3 id="findings-heading" className="m-0 mt-1 text-base leading-[normal] font-semibold tracking-[-0.005em]">
              What we found
            </h3>
            {findings.length === 0 ? (
              <p className="m-0 text-sm leading-[1.55] text-pretty text-ink-muted">No facts were found on the pages we read. That is a result, not an error.</p>
            ) : (
              <FindingsList findings={findings} />
            )}
          </section>
        </>
      )}
    </BentoCard>
  );
}
