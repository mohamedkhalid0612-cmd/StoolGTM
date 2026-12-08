"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, CircleCheck, Circle, FileUp, Search, Tag, type LucideIcon } from "lucide-react";
import type { IcpState } from "@/lib/contracts/icp";
import type { CompanyStatus } from "@/lib/contracts/status";
import { api } from "@/lib/ui/api";
import { cx } from "@/lib/ui/cx";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { AddCompaniesLink } from "./AddCompaniesLink";
import { ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "./SessionProvider";

function Step({ done, title, children, href, cta }: { done: boolean; title: string; children: React.ReactNode; href?: string; cta?: string }) {
  return (
    <li className="flex gap-4 rounded-control border border-line bg-background p-4">
      {done ? <CircleCheck aria-hidden className="mt-0.5 size-6 shrink-0 text-primary" /> : <Circle aria-hidden className="mt-0.5 size-6 shrink-0 text-muted" />}
      <div className="min-w-0 flex-1 space-y-1">
        <h3 className="text-base font-semibold">
          {title}
          <span className="sr-only">{done ? " (done)" : " (to do)"}</span>
        </h3>
        <p className="text-sm text-muted-aa">{children}</p>
        {href && cta && !done ? (
          <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold">
            {cta}
            <ArrowRight aria-hidden className="size-4" />
          </Link>
        ) : null}
      </div>
    </li>
  );
}

interface Tile {
  key: string;
  label: string;
  status?: CompanyStatus;
  note: string;
  highlight?: boolean;
}

/** Counts come from GET /api/companies (total per status). Nothing here is estimated or invented. */
const TILES: Tile[] = [
  { key: "all", label: "Companies", note: "In your workspace" },
  { key: "researched", label: "Researched", status: "RESEARCHED", note: "Findings and fit scores ready" },
  { key: "resolve", label: "Needs your decision", status: "NEEDS_RESOLUTION", note: "Conflicting facts block scoring", highlight: true },
  { key: "hold", label: "On hold", status: "ON_HOLD", note: "Paused until you release them" },
];

type Counts = Record<string, number | null>;

const ACTIONS: { href: string; icon: LucideIcon; title: string; text: string }[] = [
  { href: "/import", icon: FileUp, title: "Import companies", text: "Upload a CSV from your CRM or add companies by hand." },
  { href: "/offers", icon: Tag, title: "Choose your offer", text: "Pick the offer research and drafts should focus on." },
  { href: "/discover", icon: Search, title: "Discover companies", text: "Find real company websites that match your ICP." },
];

export function DashboardView() {
  const { me, isAdmin } = useSession();
  const [icp, setIcp] = useState<IcpState | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    // Counts are a summary: one failed count shows "–" and never blocks the checklist.
    void Promise.allSettled(TILES.map((t) => api.listCompanies({ status: t.status, page_size: 1 }))).then((results) => {
      const next: Counts = {};
      results.forEach((r, i) => (next[TILES[i].key] = r.status === "fulfilled" ? r.value.total : null));
      setCounts(next);
    });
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
      <PageHeader
        title={`Welcome to ${me?.org.name ?? "StoolGTM"}`}
        description="Your ICP is created from your website, so there is no form to fill in. Research starts once it exists."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {icp?.current ? (
              <p className="inline-flex min-h-11 items-center gap-2 rounded-full bg-surface-sunken px-4 text-sm font-medium">
                <span aria-hidden className="size-2 rounded-full bg-accent" />
                ICP version {icp.current.version} is active
              </p>
            ) : null}
            <AddCompaniesLink />
          </div>
        }
      />

      <section aria-label="Company summary" className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {TILES.map((t) => {
          const value = counts?.[t.key];
          return (
            <Link
              key={t.key}
              href="/companies"
              className={cx(
                "flex flex-col gap-2 rounded-card border p-4 no-underline transition-shadow hover:shadow-lift sm:p-5",
                t.highlight ? "border-primary bg-primary text-white hover:text-white" : "border-line bg-card text-ink hover:text-ink",
              )}
            >
              <span className={cx("text-sm font-medium", t.highlight ? "text-white/80" : "text-muted-aa")}>{t.label}</span>
              {counts === null ? (
                <Skeleton className={cx("h-9 w-14", t.highlight && "bg-white/15")} />
              ) : (
                <span className={cx("text-[2rem] leading-tight font-semibold tracking-[-0.03em]", t.highlight ? "text-accent" : "text-primary")}>
                  {value ?? "–"}
                  {value === null ? <span className="sr-only">Count unavailable</span> : null}
                </span>
              )}
              <span className={cx("text-xs", t.highlight ? "text-white/80" : "text-muted-aa")}>{t.note}</span>
            </Link>
          );
        })}
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : (
          <Card aria-labelledby="setup-heading">
            <h2 id="setup-heading" className="mb-4 text-lg font-semibold">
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

        <Card aria-labelledby="next-heading" className="flex flex-col gap-3">
          <h2 id="next-heading" className="text-lg font-semibold">
            Next steps
          </h2>
          <ul className="flex flex-col gap-2">
            {ACTIONS.map((a) => (
              <li key={a.href}>
                <Link
                  href={a.href}
                  className="group flex items-start gap-3 rounded-control border border-line p-3.5 text-ink no-underline transition-colors hover:border-primary hover:text-ink"
                >
                  <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-lime-soft text-primary">
                    <a.icon className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-primary">{a.title}</span>
                    <span className="block text-sm text-muted-aa">{a.text}</span>
                  </span>
                  <ArrowRight aria-hidden className="mt-2.5 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-auto rounded-control bg-tint p-3 text-sm text-ink">Nothing is ever sent automatically. Every draft waits for a person to approve it.</p>
        </Card>
      </div>
    </FadeIn>
  );
}
