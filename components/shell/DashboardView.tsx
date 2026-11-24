"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CircleCheck, Circle } from "lucide-react";
import type { IcpState } from "@/lib/contracts/icp";
import { api } from "@/lib/ui/api";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "./SessionProvider";

function Step({ done, title, children, href, cta }: { done: boolean; title: string; children: React.ReactNode; href?: string; cta?: string }) {
  return (
    <li className="flex gap-4 rounded-control border border-line bg-background p-4">
      {done ? <CircleCheck aria-hidden className="mt-0.5 size-6 shrink-0 text-primary" /> : <Circle aria-hidden className="mt-0.5 size-6 shrink-0 text-muted" />}
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="text-base">
          {title}
          <span className="sr-only">{done ? " (done)" : " (to do)"}</span>
        </h3>
        <p className="text-sm text-muted-aa">{children}</p>
        {href && cta && !done ? (
          <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium">
            {cta}
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        ) : null}
      </div>
    </li>
  );
}

export function DashboardView() {
  const { me, isAdmin } = useSession();
  const [icp, setIcp] = useState<IcpState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setIcp(await api.getIcp());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  return (
    <FadeIn>
      <PageHeader title={`Welcome to ${me?.org.name ?? "StoolGTM"}`} description="Two short steps and research can start. Your ICP is created from your website, so there is no form to fill in." />
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : (
        <Card aria-labelledby="setup-heading">
          <h2 id="setup-heading" className="mb-4 text-lg">
            Setup checklist
          </h2>
          {icp === null ? (
            <div role="status" aria-label="Loading checklist" className="space-y-3">
              <Skeleton className="h-20" />
              <Skeleton className="h-20" />
            </div>
          ) : (
            <ol className="space-y-3">
              <Step done title="Create your organization">
                Done. {me?.org.name} is ready and you are its admin.
              </Step>
              <Step
                done={icp.current !== null}
                title="Your ideal customer (ICP)"
                href="/icp"
                cta={isAdmin ? "Create it from your website" : "See the ICP"}
              >
                {icp.current
                  ? icp.current.source === "website"
                    ? `Created automatically from your website (version ${icp.current.version}). Check it on the ICP page; research already uses it.`
                    : `Saved as version ${icp.current.version}. Research uses the latest version.`
                  : "We create it by reading your website, so there is no form. Research cannot start until it exists."}
              </Step>
              {isAdmin ? (
                <Step done={false} title="Invite your team" href="/members" cta="Invite members">
                  Add researchers and reviewers. Researchers prepare, reviewers approve. One person can hold several roles.
                </Step>
              ) : null}
            </ol>
          )}
        </Card>
      )}
    </FadeIn>
  );
}
