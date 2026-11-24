"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import type { ImportDetail } from "@/lib/contracts/company";
import { api, ApiClientError } from "@/lib/ui/api";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { ImportSummaryView } from "./ImportSummaryView";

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
      <Link href="/import" className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-secondary underline">
        <ArrowLeft aria-hidden className="size-4" />
        Back to imports
      </Link>
      <PageHeader title="Import result" />
      {error ? (
        <ErrorState title={error.notFound ? "Import not found" : "Something went wrong"} message={error.message} onRetry={error.notFound ? undefined : () => void load()} />
      ) : !detail ? (
        <div role="status" aria-label="Loading import" className="space-y-3">
          <Skeleton className="h-40" />
          <Skeleton className="h-64" />
        </div>
      ) : (
        <ImportSummaryView detail={detail} />
      )}
    </FadeIn>
  );
}
