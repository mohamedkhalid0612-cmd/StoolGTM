"use client";

import { useCallback, useEffect, useState } from "react";
import type { IcpState, IcpVersion } from "@/lib/contracts/icp";
import { api } from "@/lib/ui/api";
import { EMPTY_ICP_FORM, icpToForm, type IcpFormValues } from "@/lib/ui/icp";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { Alert, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { IcpForm } from "./IcpForm";
import { IcpHistory } from "./IcpHistory";

/** ICP screen (FR-ICP-1 to FR-ICP-4): form on the left, version history on the right. */
export function IcpView() {
  const { isAdmin } = useSession();
  const [state, setState] = useState<IcpState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [seed, setSeed] = useState<{ values: IcpFormValues; nonce: number } | null>(null);
  const [saved, setSaved] = useState<number | null>(null);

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

  function handleSaved(version: IcpVersion) {
    setState((s) => ({ current: version, versions: [version, ...(s?.versions ?? [])] }));
    setSeed((s) => ({ values: icpToForm(version.criteria), nonce: (s?.nonce ?? 0) + 1 }));
    setSaved(version.version);
  }

  return (
    <FadeIn>
      <PageHeader
        title="Ideal customer profile"
        description="Tell us who you want to reach. Each answer becomes a testable rule that research and scoring use. Saving always creates a new version."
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
          {saved !== null ? (
            <Alert tone="success" title={`Saved as version ${saved}`}>
              Companies researched from now on are scored against this version. Existing scores keep the version they used.
            </Alert>
          ) : state.current === null ? (
            <Alert tone="warning" title="No ICP saved yet">
              Research cannot start until an admin saves an ICP.
            </Alert>
          ) : null}
          <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
            <IcpForm
              key={seed.nonce}
              initial={seed.values}
              readOnly={!isAdmin}
              nextVersion={(state.current?.version ?? 0) + 1}
              onSaved={handleSaved}
            />
            <IcpHistory
              versions={state.versions}
              canEdit={isAdmin}
              onUse={(v) => {
                setSeed((s) => ({ values: icpToForm(v.criteria), nonce: (s?.nonce ?? 0) + 1 }));
                setSaved(null);
                document.getElementById("main")?.focus();
                window.scrollTo({ top: 0 });
              }}
            />
          </div>
        </div>
      )}
    </FadeIn>
  );
}
