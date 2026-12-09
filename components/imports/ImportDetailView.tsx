"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ImportDetail } from "@/lib/contracts/company";
import { api, ApiClientError } from "@/lib/ui/api";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { ImportSummaryView } from "./ImportSummaryView";
import { BACK_LINK, SkeletonBlock } from "./parts";

/** One earlier import with all of its rows. Another organization's id shows the same "not found" as a missing one. */
export function ImportDetailView({ id }: { id: string }) {
  const [detail, setDetail] = useState<ImportDetail | null>(null);
  const [error, setError] = useState<{ message: string; notFound: boolean } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setDetail(await api.getImport(id));
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "Something went wrong.", notFound: e instanceof ApiClientError && e.status === 404 });
    }
  }, [id]);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <FadeIn>
      <Link href="/import" className={BACK_LINK}>
        <ArrowLeft aria-hidden className="size-4" />
        Back to imports
      </Link>
      <PageHeader title="Import result" />
      {error ? (
        <div className="flex justify-center">
          <ErrorBox title={error.notFound ? "Import not found" : "Something went wrong"} message={error.message} onRetry={error.notFound ? undefined : () => void load()} />
        </div>
      ) : !detail ? (
        <div role="status" aria-label="Loading import" className="flex flex-col gap-4">
          <SkeletonBlock className="h-40" />
          <SkeletonBlock className="h-64" />
        </div>
      ) : (
        <ImportSummaryView detail={detail} />
      )}
    </FadeIn>
  );
}
