"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { Pause, Search } from "lucide-react";
import type { CompanySummary } from "@/lib/contracts/company";
import { FINAL_BLOCKING_STATUSES } from "@/lib/contracts/status";
import { api } from "@/lib/ui/api";
import { Button } from "@/components/ui/Button";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { HOLD_REASON_INFO, HoldReasonBadge } from "@/components/ui/IntakeBadges";
import { SummaryCard } from "@/components/ui/Stats";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { useSession } from "@/components/shell/SessionProvider";

function PlaceHold({ onPlaced }: { onPlaced: (c: CompanySummary) => void }) {
  const [draft, setDraft] = useState("");
  const [results, setResults] = useState<CompanySummary[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [placing, setPlacing] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const searchId = useId();

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim()) return setMessage({ tone: "danger", text: "Type part of a company name or domain to search." });
    setSearching(true);
    setMessage(null);
    try {
      const r = await api.listCompanies({ q: draft, page_size: 10 });
      setResults(r.companies);
    } catch (err) {
      setMessage({ tone: "danger", text: err instanceof Error ? err.message : "The search did not work. Please try again." });
    } finally {
      setSearching(false);
    }
  }

  async function place(c: CompanySummary) {
    setPlacing(c.id);
    setMessage(null);
    try {
      const updated = await api.placeHold(c.id);
      setResults((rs) => (rs ?? []).map((x) => (x.id === c.id ? { ...x, status: updated.status, hold_reason: updated.hold_reason } : x)));
      setMessage({ tone: "success", text: `${c.name} is on hold.` });
      onPlaced({ ...c, status: updated.status, hold_reason: updated.hold_reason });
    } catch (err) {
      setMessage({ tone: "danger", text: err instanceof Error ? err.message : "The hold was not placed." });
    } finally {
      setPlacing(null);
    }
  }

  return (
    <Card aria-labelledby="place-heading" className="space-y-4">
      <h2 id="place-heading" className="text-lg">
        Place a hold
      </h2>
      <p className="text-sm text-muted-aa">Find the company, then hold it. Nothing runs for a held company until someone releases it.</p>
      <form role="search" aria-label="Find a company to hold" onSubmit={search} noValidate className="flex flex-wrap items-end gap-3">
        <div className="w-full min-w-0 space-y-1.5 sm:max-w-sm sm:flex-1">
          <label htmlFor={searchId} className="block text-sm font-medium text-ink">
            Company name or domain
          </label>
          <input id={searchId} type="search" value={draft} onChange={(e) => setDraft(e.target.value)} autoComplete="off" className="block min-h-11 w-full rounded-control border border-muted bg-card px-3 text-base text-ink" />
        </div>
        <Button type="submit" variant="secondary" loading={searching}>
          <Search aria-hidden className="size-4" />
          Find
        </Button>
      </form>
      <div role="status">{message ? <Alert tone={message.tone}>{message.text}</Alert> : null}</div>
      {results === null ? null : results.length === 0 ? (
        <p className="text-sm text-muted-aa">No company matches that search.</p>
      ) : (
        <ul className="divide-y divide-line rounded-control border border-line">
          {results.map((c) => {
            const stopped = FINAL_BLOCKING_STATUSES.includes(c.status);
            return (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{c.name}</p>
                  <p className="text-sm text-muted-aa">{c.domain}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={c.status} />
                  {c.status === "ON_HOLD" ? (
                    <span className="text-sm text-muted-aa">Already on hold</span>
                  ) : stopped ? (
                    <span className="text-sm text-muted-aa">Already stopped</span>
                  ) : (
                    <Button variant="secondary" loading={placing === c.id} onClick={() => void place(c)}>
                      Place hold<span className="sr-only"> on {c.name}</span>
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Holds: companies waiting for a person, with release; and a way to place a manual hold (FR-SUP-4). Admin and reviewer act. */
export function HoldsView() {
  const { me } = useSession();
  const canAct = !!me?.roles.some((r) => r === "admin" || r === "reviewer");
  const [held, setHeld] = useState<CompanySummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<CompanySummary | null>(null);
  const [releasing, setReleasing] = useState(false);
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setHeld((await api.listCompanies({ status: "ON_HOLD", page_size: 100 })).companies);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function release() {
    if (!pending) return;
    setReleasing(true);
    try {
      await api.releaseHold(pending.id);
      setHeld((l) => (l ?? []).filter((c) => c.id !== pending.id));
      setNotice({ tone: "success", text: `Hold released on ${pending.name}.` });
    } catch (e) {
      setNotice({ tone: "danger", text: e instanceof Error ? e.message : "The hold was not released." });
    } finally {
      setReleasing(false);
      setPending(null);
    }
  }

  return (
    <FadeIn>
      <PageHeader
        title="Holds"
        description="Companies waiting for a person to decide. Some are held automatically (a free-mail contact, a sole trader, or a country we do not know the rules for); others are held by hand."
      />
      <div className="space-y-4">
        {held && held.length > 0 ? (
          <SummaryCard
            title={`${held.length} on hold, by reason`}
            bar
            parts={[
              ...(Object.keys(HOLD_REASON_INFO) as (keyof typeof HOLD_REASON_INFO)[]).map((r, n) => ({
                key: r,
                label: HOLD_REASON_INFO[r].label,
                count: held.filter((c) => c.hold_reason === r).length,
                swatch: ["bg-[#f3d9a4]", "bg-[#93aa9d]", "bg-secondary"][n % 3],
              })),
              ...(held.some((c) => !c.hold_reason) ? [{ key: "none", label: "No reason recorded", count: held.filter((c) => !c.hold_reason).length, swatch: "bg-[#c9d6cd]" }] : []),
            ]}
          />
        ) : null}
        {!canAct ? (
          <Alert tone="info" title="Reviewers and admins manage holds">
            You can see what is on hold. Ask a reviewer or admin to release or place a hold.
          </Alert>
        ) : null}
        <div role="status">{notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}</div>

        <section aria-labelledby="held-heading" className="space-y-3">
          <h2 id="held-heading" className="text-lg">
            On hold now{held ? ` (${held.length})` : ""}
          </h2>
          {error ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : held === null ? (
            <div role="status" aria-label="Loading holds" className="space-y-3">
              <Skeleton className="h-20" />
              <Skeleton className="h-20" />
            </div>
          ) : held.length === 0 ? (
            <EmptyState icon={Pause} title="Nothing is on hold">
              Companies that need a check appear here, with the reason.
            </EmptyState>
          ) : (
            <ul className="space-y-3">
              {held.map((c) => (
                <Card as="li" key={c.id} className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <p className="font-medium text-ink">
                      <Link href={`/companies/${encodeURIComponent(c.id)}`} className="text-secondary underline">
                        {c.name}
                      </Link>
                    </p>
                    <p className="text-sm text-muted-aa">{c.domain}</p>
                    <div className="flex flex-wrap gap-2">{c.hold_reason ? <HoldReasonBadge reason={c.hold_reason} /> : <StatusBadge status="ON_HOLD" />}</div>
                  </div>
                  {canAct ? (
                    <Button variant="secondary" onClick={() => setPending(c)}>
                      Release hold<span className="sr-only"> on {c.name}</span>
                    </Button>
                  ) : null}
                </Card>
              ))}
            </ul>
          )}
        </section>

        {canAct ? (
          <PlaceHold
            onPlaced={(c) => {
              setHeld((l) => (l && !l.some((x) => x.id === c.id) ? [c, ...l] : l));
            }}
          />
        ) : null}
      </div>
      <ConfirmDialog open={pending !== null} title={`Release the hold on ${pending?.name ?? "this company"}?`} confirmLabel="Release hold" busy={releasing} onConfirm={() => void release()} onCancel={() => setPending(null)}>
        The company goes back to Imported and can be researched. The release is recorded with your name.
      </ConfirmDialog>
    </FadeIn>
  );
}
