"use client";

import { useEffect, useState } from "react";
import { SearchX } from "lucide-react";
import type { CompanyDetail } from "@/lib/contracts/company";
import type { FindingList, ScoreResult } from "@/lib/contracts/evidence";
import { api } from "@/lib/ui/api";
import { canResolve, isContactFinding, openConflicts } from "@/lib/ui/evidence";
import { Card } from "@/components/ui/Card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { ConflictResolution } from "./ConflictResolution";
import { ContactDetailsCard } from "./ContactDetailsCard";
import { FindingsList, InjectionBanner } from "./FindingsList";
import { ScoreCard } from "./ScoreCard";

interface Loaded {
  findings: FindingList;
  score: ScoreResult;
}

/**
 * Evidence on the company detail page (M4): the score card, the conflict to resolve (when there is one) and the findings.
 * The server decides every label, score and `citable` flag; this panel only shows them. It re-reads whenever the company's
 * status changes, which is how a finished research run or a resolution shows up.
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

  return (
    <Card aria-labelledby="evidence-heading" className="space-y-5">
      <h2 id="evidence-heading" className="text-lg">
        Evidence and score
      </h2>
      {error ? (
        <ErrorState title="Could not load the evidence" message={error} onRetry={() => setTick((n) => n + 1)} />
      ) : !loaded ? (
        <div role="status" aria-label="Loading evidence" className="space-y-3">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
      ) : nothingYet ? (
        <EmptyState icon={SearchX} title="Nothing researched yet">
          Once research has run, the facts we found and the score against your ICP appear here.
        </EmptyState>
      ) : (
        <>
          {loaded.findings.injection_flagged ? <InjectionBanner /> : null}

          <section aria-labelledby="score-heading" className="space-y-3">
            <h3 id="score-heading" className="text-base font-medium text-ink">
              Score against your ICP
            </h3>
            <p role="status" className="text-sm text-primary">
              {justResolved ? "Choice saved. The company has been scored again." : ""}
            </p>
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

          <ContactDetailsCard findings={allFindings} />

          <section aria-labelledby="findings-heading" className="space-y-3">
            <h3 id="findings-heading" className="text-base font-medium text-ink">
              What we found
            </h3>
            {findings.length === 0 ? (
              <p className="text-sm text-muted-aa">No facts were found on the pages we read. That is a result, not an error.</p>
            ) : (
              <FindingsList findings={findings} />
            )}
          </section>
        </>
      )}
    </Card>
  );
}
