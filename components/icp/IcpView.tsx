"use client";

import { useCallback, useEffect, useState } from "react";
import type { IcpState, IcpVersion } from "@/lib/contracts/icp";
import { api } from "@/lib/ui/api";
import { EMPTY_ICP_FORM, icpToForm, type IcpFormValues } from "@/lib/ui/icp";
import { Button } from "@/components/ui/Button";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { Alert, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { GenerateIcpPanel, IcpSummaryCard } from "./IcpAuto";
import { IcpForm } from "./IcpForm";
import { IcpHistory } from "./IcpHistory";

/**
 * ICP screen (CR-003). The ICP is created automatically from the client's website, so the default view is a read-only
 * summary with its evidence. The form (FR-ICP-1) is an optional "adjust by hand" fallback, never a required step.
 */
export function IcpView() {
  const { isAdmin } = useSession();
  const [state, setState] = useState<IcpState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seed, setSeed] = useState<{ values: IcpFormValues; nonce: number } | null>(null);
  const [saved, setSaved] = useState<{ version: number; auto: boolean; warnings: string[] } | null>(null);
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const s = await api.getIcp();
      setState(s);
      setSeed({ values: s.current ? icpToForm(s.current.criteria) : EMPTY_ICP_FORM, nonce: 0 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  function adopt(version: IcpVersion, auto: boolean, warnings: string[] = []) {
    setState((s) => ({ current: version, versions: [version, ...(s?.versions ?? [])] }));
    setSeed((s) => ({ values: icpToForm(version.criteria), nonce: (s?.nonce ?? 0) + 1 }));
    setSaved({ version: version.version, auto, warnings });
    setShowForm(false);
  }

  const current = state?.current ?? null;

  return (
    <FadeIn>
      <PageHeader
        title="Ideal customer profile"
        description="We work out who you want to reach by reading your own website, so you do not have to fill in a form. Research and scoring use the latest version."
      />
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !state || !seed ? (
        <div role="status" aria-label="Loading ICP" className="space-y-4">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : (
        <div className="space-y-6">
          {saved ? (
            <Alert tone="success" title={saved.auto ? `Created from your website as version ${saved.version}` : `Saved as version ${saved.version}`}>
              Companies researched from now on are scored against this version. Existing scores keep the version they used.
              {saved.warnings.map((w) => (
                <span key={w} className="mt-1 block">
                  {w}
                </span>
              ))}
            </Alert>
          ) : current === null ? (
            <Alert tone="warning" title="No ICP yet">
              Research cannot start until an ICP exists. {isAdmin ? "Create it from your website below." : "Ask an admin to create it."}
            </Alert>
          ) : null}

          {current ? <IcpSummaryCard version={current} /> : null}

          {isAdmin ? <GenerateIcpPanel hasIcp={current !== null} onGenerated={(v, w) => adopt(v, true, w)} /> : null}

          {isAdmin ? (
            <div className="space-y-4">
              <div>
                <Button variant="secondary" aria-expanded={showForm} aria-controls="icp-manual" onClick={() => setShowForm((v) => !v)}>
                  {showForm ? "Hide the manual form" : current ? "Adjust by hand" : "Or enter it by hand"}
                </Button>
              </div>
              {showForm ? (
                <div id="icp-manual" className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
                  <IcpForm key={seed.nonce} initial={seed.values} readOnly={false} nextVersion={(current?.version ?? 0) + 1} onSaved={(v) => adopt(v, false)} />
                </div>
              ) : null}
            </div>
          ) : null}

          <IcpHistory
            versions={state.versions}
            canEdit={isAdmin}
            onUse={(v) => {
              setSeed((s) => ({ values: icpToForm(v.criteria), nonce: (s?.nonce ?? 0) + 1 }));
              setSaved(null);
              setShowForm(true);
            }}
          />
        </div>
      )}
    </FadeIn>
  );
}
