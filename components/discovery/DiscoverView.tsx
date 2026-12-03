"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Building2, Check, LoaderCircle, Mail, TriangleAlert, RefreshCw, Search, SearchX } from "lucide-react";
import type { IcpSignal } from "@/lib/contracts/icp";
import { CONFIRM_RESEARCH_TEXT, SHORTLIST_NOTICE, type Candidate, type DiscoveryState } from "@/lib/contracts/discovery";
import type { LeadGenContext } from "@/lib/contracts/offers";
import { api, ApiClientError } from "@/lib/ui/api";
import {
  SEARCH_TAKES_LONG_MS,
  confirmOutcome,
  countsLines,
  emptyAdvice,
  homepageLine,
  shortlistStrengthLine,
  discoverView,
  keptCount,
  CRITERIA_FILTERS,
  contactSummary,
  funnelParts,
  criterionCounts,
  filterCandidates,
  type CriterionFilterKey,
  loadSignals,
  normalizeSignals,
  saveSignals,
  signalsText,
  plural,
  pollDelayMs,
  previewQueries,
  researchStartedText,
  runsLeft,
  runsTodayText,
  startBlockReason,
} from "@/lib/ui/discovery";
import { NICHE_SPECIFIC_HINT, isBroadNiche, isProgressGateMessage } from "@/lib/ui/niche";
import { cx } from "@/lib/ui/cx";
import { Button } from "@/components/ui/Button";
import { ContactPanel } from "./ContactPanel";
import { Card, FadeIn, PageHeader } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { IcpStepper } from "@/components/icp/IcpStepper";
import { CandidateCard } from "./CandidateCard";
import { SignalPicker } from "./SignalPicker";

const LINK_BUTTON = "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border px-5 no-underline text-sm font-semibold transition-colors";
const LINK_PRIMARY = `${LINK_BUTTON} border-primary bg-primary text-white hover:border-secondary hover:bg-secondary`;
const LINK_SECONDARY = `${LINK_BUTTON} border-line bg-card text-primary hover:border-primary`;

const msg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/**
 * Discover page (CR-006, M4b), step 5 after Offers. Find companies from the ICP and the selected offer, check the shortlist, remove what you do not
 * want, and confirm: only then are companies created and research started. Everything a search result says is untrusted and shown as text.
 * The search runs on the server, so you can leave and come back (or reload): the page picks the run up from the server again.
 */
export function DiscoverView() {
  const { isAdmin } = useSession();
  const [state, setState] = useState<DiscoveryState | null>(null);
  const [context, setContext] = useState<LeadGenContext | null>(null);
  const [gateMissing, setGateMissing] = useState<string | null>(null);
  const [signals, setSignals] = useState<IcpSignal[]>(() => loadSignals());
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [reachBusy, setReachBusy] = useState(false);
  const [criteriaFilter, setCriteriaFilter] = useState<CriterionFilterKey[]>([]);
  const [replacing, setReplacing] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const headingRef = useRef<HTMLHeadingElement>(null);
  const lastView = useRef<string | null>(null);

  const view = discoverView(state, context !== null);

  const refresh = useCallback(async () => {
    const s = await api.getDiscovery();
    setState(s);
    return s;
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [s, ctx] = await Promise.all([
        api.getDiscovery(),
        // 409 "Choose an offer first" is the normal "not ready" answer, not an error.
        api.getSelectedOffer().catch((e: unknown) => {
          if (e instanceof ApiClientError && e.status === 409) {
            setGateMissing(isProgressGateMessage(e.message) ? e.message : null);
            return null;
          }
          throw e;
        }),
      ]);
      setContext(ctx);
      setState(s);
    } catch (e) {
      setError(msg(e, "Something went wrong."));
    }
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // While a search runs, ask the server again until it is done. A reload or coming back later does the same, because the run lives on the server.
  useEffect(() => {
    if (view !== "searching") return;
    let cancelled = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        await refresh();
        setNow(Date.now());
      } catch (e) {
        if (!cancelled) setActionError(msg(e, "We could not check on the search."));
      }
      if (!cancelled) timer = setTimeout(() => void tick(), pollDelayMs(attempt++));
    };
    timer = setTimeout(() => void tick(), pollDelayMs(attempt++));
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [view, refresh]);

  // Say what happened when the search ends (the live region is always on the page and empty until now, so it is announced).
  useEffect(() => {
    const prev = lastView.current;
    lastView.current = view;
    if (prev !== "searching" || view === "searching") return;
    const n = state?.candidates.length ?? 0;
    // Announcing a change of state: the text only exists after the search has finished.
    setAnnouncement(view === "failed" ? "The search failed." : view === "empty" ? "The search finished. No companies were found." : `The search finished. ${plural(n, "company", "companies")} on the shortlist.`);
  }, [view, state]);

  function changeSignals(next: IcpSignal[]) {
    const n = normalizeSignals(next);
    setSignals(n);
    saveSignals(n);
  }

  async function start() {
    setStarting(true);
    setActionError(null);
    setAnnouncement("");
    try {
      await api.startDiscovery({ signals });
      await refresh();
      setAnnouncement("The search has started. You can leave this page and come back.");
    } catch (e) {
      setActionError(msg(e, "We could not start the search. Please try again."));
      await refresh().catch(() => undefined);
    } finally {
      setStarting(false);
      setReplacing(false);
    }
  }

  async function toggle(c: Candidate) {
    if (!state?.run) return;
    const removed = !c.removed;
    setActionError(null);
    setPending((p) => new Set(p).add(c.id));
    try {
      await api.setCandidateRemoved(state.run.id, c.id, removed);
      setState((s) => (s ? { ...s, candidates: s.candidates.map((x) => (x.id === c.id ? { ...x, removed } : x)) } : s));
      const left = keptCount(state.candidates.map((x) => (x.id === c.id ? { ...x, removed } : x)));
      setAnnouncement(`${removed ? "Removed" : "Brought back"} ${c.name}. ${plural(left, "company stays", "companies stay")} on the shortlist.`);
    } catch (e) {
      setActionError(msg(e, "We could not save that change. Please try again."));
      await refresh().catch(() => undefined);
    } finally {
      setPending((p) => {
        const n = new Set(p);
        n.delete(c.id);
        return n;
      });
    }
  }

  async function checkReach() {
    if (!state?.run) return;
    setReachBusy(true);
    setActionError(null);
    try {
      const next = await api.checkReachability(state.run.id);
      setState(next);
      const gone = next.candidates.filter((x) => x.removed).length;
      setAnnouncement(`Contact check done. ${plural(gone, "company was", "companies were")} removed because no contact route was found.`);
    } catch (e) {
      setActionError(msg(e, "We could not check the companies. Please try again."));
      await refresh().catch(() => undefined);
    } finally {
      setReachBusy(false);
    }
  }

  async function confirm() {
    if (!state?.run) return;
    setConfirmBusy(true);
    setActionError(null);
    try {
      const res = await api.confirmDiscovery(state.run.id);
      setState((s) => (s ? { ...s, run: res.run, candidates: res.candidates } : s));
      setConfirming(false);
      setAnnouncement(`Confirmed. ${researchStartedText(res.research_started)}`);
      setTimeout(() => headingRef.current?.focus(), 80);
    } catch (e) {
      setConfirming(false);
      setActionError(msg(e, "We could not confirm the shortlist. Please try again."));
      await refresh().catch(() => undefined); // the shortlist may be out of date: show what is really there
    } finally {
      setConfirmBusy(false);
    }
  }

  const blocked = state ? startBlockReason({ isAdmin, state, busy: starting || state.run?.status === "SEARCHING" }) : null;
  const candidates = state?.candidates ?? [];
  const kept = keptCount(candidates);
  const lookingFor = signalsText(signals);
  const picker = (idPrefix: string) => <SignalPicker idPrefix={idPrefix} value={signals} onChange={changeSignals} disabled={starting} />;
  const preview = context ? previewQueries(context.criteria) : [];

  const findButton = (label: string, onClick: () => void) => (
    <Button onClick={onClick} loading={starting} disabled={blocked !== null && !starting}>
      <Search aria-hidden className="size-4" />
      {label}
    </Button>
  );

  return (
    <FadeIn>
      <PageHeader
        title="Find companies"
        description="Find companies that match your ICP on public websites. You check the shortlist first. Nothing is researched until you confirm."
      />
      {/* Always on the page and empty until something changes, so screen readers announce each message. */}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : view === "loading" ? (
        <div role="status" aria-label="Loading" className="space-y-4">
          <Skeleton className="h-12" />
          <Skeleton className="h-48" />
        </div>
      ) : (
        <>
          <IcpStepper step="discover" reviewEnabled offersDone={context !== null} />
          <div className="space-y-6">
            {!isAdmin ? (
              <Alert tone="info" title="View only">
                Only an admin can find companies, change the shortlist or confirm it.
              </Alert>
            ) : null}
            {actionError ? (
              <Alert tone="danger" title="That did not work">
                {actionError}
              </Alert>
            ) : null}

            {view === "not_ready" ? (
              gateMissing ? (
                <EmptyState
                  icon={Building2}
                  title={gateMissing}
                  action={
                    <Link href="/icp" className={LINK_PRIMARY}>
                      Go to your ICP
                    </Link>
                  }
                >
                  Finding companies needs a niche and a company size. Fill in what is missing on your ICP page, then come back here.
                </EmptyState>
              ) : (
                <EmptyState
                  icon={Building2}
                  title="Choose an offer first"
                  action={
                    <Link href="/offers" className={LINK_PRIMARY}>
                      Go to Offers
                    </Link>
                  }
                >
                  Finding companies uses your ICP and the offer you selected. Select an offer, then come back here.
                </EmptyState>
              )
            ) : null}

            {view === "ready" && state ? (
              <Card aria-labelledby="ready-h" className="space-y-4">
                <h2 id="ready-h" className="text-lg">
                  Ready to search
                </h2>
                {context?.criteria.niche ? (
                  <p className="text-sm text-ink">
                    Your niche: <span className="font-medium break-words">{context.criteria.niche}</span> <span className="rounded-full border border-secondary/30 bg-secondary/10 px-2 py-0.5 text-xs font-medium text-secondary">From you</span>
                  </p>
                ) : null}
                {isBroadNiche(context?.criteria.niche) ? (
                  <p className="flex items-start gap-2 text-sm text-warning">
                    <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                    <span>This niche is a single broad word. {NICHE_SPECIFIC_HINT} You can change it on your ICP.</span>
                  </p>
                ) : null}
                <p className="text-sm text-muted-aa">These searches will run. They are built from your niche (or your ICP&apos;s industries) and countries only.</p>
                {preview.length > 0 ? (
                  <ul aria-label="Searches that will run" className="space-y-2">
                    {preview.map((q) => (
                      <li key={`${q.industry}|${q.country}`} className="flex items-center gap-2 rounded-control border border-line bg-canvas px-3 py-2 text-sm break-words">
                        <Search aria-hidden className="size-4 shrink-0 text-secondary" />
                        {q.text}
                        {lookingFor ? <span className="text-muted-aa"> (looking for: {lookingFor})</span> : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {isAdmin ? picker("signals-ready") : null}
                <p className="text-sm text-muted-aa">
                  {runsTodayText(state)}. {runsLeft(state)} left.
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  {findButton("Find companies", () => void start())}
                  {blocked ? <p className="text-sm text-muted-aa">{blocked}</p> : null}
                </div>
              </Card>
            ) : null}

            {view === "searching" && state?.run ? (
              <div className="space-y-3 rounded-card border border-line bg-card p-5">
                <p className="flex items-center gap-2 text-base font-medium text-ink">
                  <LoaderCircle aria-hidden className="size-5 animate-spin text-secondary" />
                  Searching the web for companies like your customers…
                </p>
                <p className="text-sm text-muted-aa">You can leave this page and come back. The search keeps running and the shortlist will be here.</p>
                {state.run.queries.length > 0 ? (
                  <ul aria-label="Searches sent" className="list-inside list-disc text-sm text-muted-aa">
                    {state.run.queries.map((q) => (
                      <li key={`${q.industry}|${q.country}`}>{q.text}</li>
                    ))}
                  </ul>
                ) : null}
                {now - Date.parse(state.run.created_at) > SEARCH_TAKES_LONG_MS ? (
                  <Alert tone="warning" title="This is taking longer than usual">
                    Keep this page open or come back later. If nothing changes, reload the page.
                  </Alert>
                ) : null}
              </div>
            ) : null}

            {(view === "shortlist" || view === "stale") && state?.run ? (
              <>
                {view === "stale" ? (
                  <Alert tone="warning" title="This shortlist is out of date">
                    <span className="block">Your ICP or your selected offer changed after this search. You cannot confirm it. Find companies again to get a new shortlist.</span>
                    {isAdmin ? (
                      <Button className="mt-3" disabled={blocked !== null} onClick={() => setReplacing(true)}>
                        <RefreshCw aria-hidden className="size-4" />
                        Find companies again
                      </Button>
                    ) : null}
                    {isAdmin && blocked ? <span className="mt-2 block">{blocked}</span> : null}
                  </Alert>
                ) : (
                  <section aria-labelledby="check-h" className="overflow-hidden rounded-card border border-line bg-card">
                    <div className="flex flex-wrap items-center gap-3.5 bg-tint px-5 py-4">
                      <span className="inline-flex items-center rounded-full bg-primary px-3 py-1 text-xs font-semibold text-accent">{kept} on the shortlist</span>
                      <h2 id="check-h" className="min-w-60 flex-1 text-base font-semibold">
                        {shortlistStrengthLine(state.candidates)} Check them before you confirm.
                      </h2>
                    </div>
                    <p className="px-5 py-3 text-sm text-muted-aa">
                      {homepageLine(state.run.counts) ? `${homepageLine(state.run.counts)} ` : ""}
                      {SHORTLIST_NOTICE}
                    </p>
                    {isAdmin ? (
                      <div className="grid border-t border-line md:grid-cols-2">
                        <div className="flex items-start gap-3.5 border-line p-5 md:border-r">
                          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-lime-soft text-primary">
                            <Mail className="size-5" />
                          </span>
                          <div className="flex flex-1 flex-col gap-1.5">
                            <b className="text-[15px]">Check who can be reached</b>
                            <span className="text-sm text-muted-aa">Looks for a contact page, email or phone on each company&apos;s own site. No new search. You can bring a company back.</span>
                            <span>
                              <Button className="mt-1.5" disabled={reachBusy} aria-busy={reachBusy} onClick={checkReach}>
                                {reachBusy ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <Mail aria-hidden className="size-4" />}
                                {reachBusy ? "Checking contact routes…" : "Check contact routes"}
                              </Button>
                              {reachBusy ? (
                                <span role="status" className="mt-2.5 flex flex-col gap-1.5">
                                  <span aria-hidden className="relative block h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-line">
                                    <span className="absolute inset-y-0 w-1/3 animate-[reach-slide_1.2s_ease-in-out_infinite] rounded-full bg-secondary" />
                                  </span>
                                  <span className="text-xs text-muted-aa">Reading each company&apos;s own site, one at a time. This can take a few minutes (the Firecrawl plan allows 10 reads a minute).</span>
                                </span>
                              ) : null}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-start gap-3.5 border-t border-line p-5 md:border-t-0">
                          <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line bg-background text-primary">
                            <RefreshCw className="size-5" />
                          </span>
                          <div className="flex flex-1 flex-col gap-1.5">
                            <b className="text-[15px]">Not happy with this list?</b>
                            <span className="text-sm text-muted-aa">Search again for a new shortlist. Uses one of today&apos;s searches.</span>
                            <span className="mt-1.5 flex flex-wrap items-center gap-2.5">
                              <Button variant="secondary" disabled={blocked !== null} onClick={() => setReplacing(true)}>
                                <RefreshCw aria-hidden className="size-4" />
                                Find companies again
                              </Button>
                              {state ? <span className="rounded-full border border-line bg-background px-2.5 py-0.5 text-xs font-semibold text-muted-aa">{runsLeft(state)} of {state.runs_per_day} left</span> : null}
                            </span>
                            {blocked !== null ? <span className="text-sm text-muted-aa">{blocked}</span> : null}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </section>
                )}
                <Card aria-labelledby="queries-h" className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 id="queries-h" className="text-[17px] font-semibold">
                      What was searched
                    </h2>
                    <span className="text-sm text-muted-aa">
                      {plural(state.run.queries.length, "search", "searches")}
                      {signalsText(state.run.signals) ? ` · signals: ${signalsText(state.run.signals)}` : ""}
                    </span>
                  </div>
                  <ul aria-label="Searches sent" className="flex flex-wrap gap-2">
                    {state.run.queries.map((q) => (
                      <li key={`${q.industry}|${q.country}`} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-background px-3 py-1 text-xs font-medium break-all">
                        <Search aria-hidden className="size-3 shrink-0" />
                        {q.text}
                      </li>
                    ))}
                  </ul>
                  {(() => {
                    const f = funnelParts(state.run.counts);
                    const tiles: Array<{ n: number; label: string; color: string | null; last?: boolean }> = [
                      { n: f.looked, label: "results looked at", color: null },
                      { n: f.sites, label: "directories, job, news or your own sites removed", color: "#c9d6cd" },
                      { n: f.noMatch, label: "removed, text showed no match", color: "#9fb4a8" },
                      { n: f.duplicates, label: "duplicates merged", color: "#5b6b63" },
                      { n: f.shortlisted, label: "on the shortlist", color: "#b7e34a", last: true },
                    ];
                    return (
                      <>
                        <div
                          role="img"
                          aria-label={`${f.looked} results: ${f.sites} directories and similar removed, ${f.noMatch} with no match, ${f.duplicates} duplicates merged, ${f.shortlisted} on the shortlist`}
                          className="flex h-4 gap-0.5 overflow-hidden rounded-full"
                        >
                          {tiles.slice(1).map((t) => (
                            <span key={t.label} style={{ flex: Math.max(t.n, 0), background: t.color ?? undefined }} />
                          ))}
                        </div>
                        <ul aria-label="What the filters removed" className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                          {tiles.map((t) => (
                            <li key={t.label} className={cx("flex min-w-0 flex-col gap-0.5 rounded-2xl px-4 py-3.5", t.last ? "bg-primary text-white" : "bg-background")}>
                              <b className="flex items-center text-[26px] font-bold tracking-tight">
                                {t.color ? <i aria-hidden className="mr-1.5 inline-block size-2.5 rounded-[3px]" style={{ background: t.color }} /> : null}
                                {t.n}
                              </b>
                              <span className={cx("text-[12.5px] leading-snug", t.last ? "text-white/80" : "text-muted-aa")}>{t.label}</span>
                            </li>
                          ))}
                        </ul>
                      </>
                    );
                  })()}
                </Card>
                <div className={contactSummary(candidates).checked > 0 ? "grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]" : undefined}>
                  <div className="min-w-0 space-y-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-[19px] font-semibold">
                      Shortlist <span className="text-sm font-normal text-muted-aa">({plural(kept, "company stays", "companies stay")} of {candidates.length})</span>
                    </h2>
                    <span aria-live="polite" className="text-sm text-muted-aa">
                      Showing {filterCandidates(candidates, criteriaFilter).length} of {candidates.length}
                      {criteriaFilter.length > 0 ? (
                        <>
                          {" · "}
                          <button type="button" className="font-semibold text-primary underline" onClick={() => setCriteriaFilter([])}>
                            Clear filter
                          </button>
                        </>
                      ) : null}
                    </span>
                  </div>
                  <fieldset className="min-w-0 space-y-3 rounded-card border border-line bg-card p-4">
                    <legend className="sr-only">Filter by your criteria</legend>
                    <p className="text-sm font-semibold">
                      Filter by your criteria <span className="font-normal text-muted-aa">· shows companies that match every ticked one. Confirming still uses every company you kept.</span>
                    </p>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                      {CRITERIA_FILTERS.map((f) => {
                        const on = criteriaFilter.includes(f.key);
                        const n = criterionCounts(candidates)[f.key];
                        const pct = candidates.length ? Math.round((n / candidates.length) * 100) : 0;
                        return (
                          <button
                            key={f.key}
                            type="button"
                            aria-pressed={on}
                            onClick={() => setCriteriaFilter((cur) => (on ? cur.filter((k) => k !== f.key) : [...cur, f.key]))}
                            className={cx(
                              "flex min-w-0 flex-col gap-2 rounded-2xl border px-3.5 py-3 text-left transition-colors",
                              on ? "border-primary bg-primary text-white" : "border-line bg-card text-ink hover:border-secondary",
                            )}
                          >
                            <span className="flex items-center gap-2 text-sm font-semibold">
                              <span aria-hidden className={cx("flex size-[18px] shrink-0 items-center justify-center rounded-md border-[1.5px]", on ? "border-accent bg-accent text-primary" : "border-[#c9d6cd]")}>
                                {on ? <Check className="size-3" strokeWidth={3.5} /> : null}
                              </span>
                              {f.label}
                            </span>
                            <span aria-hidden className={cx("h-1.5 overflow-hidden rounded-full", on ? "bg-white/20" : "bg-line")}>
                              <i className={cx("block h-full rounded-full", on ? "bg-accent" : "bg-secondary")} style={{ width: `${pct}%` }} />
                            </span>
                            <span className={cx("text-xs", on ? "text-white/80" : "text-muted-aa")}>
                              {n} of {candidates.length} match
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                  {criteriaFilter.length > 0 && filterCandidates(candidates, criteriaFilter).length === 0 ? (
                    <p className="text-sm text-muted-aa">No company matches all the ticked criteria. Untick one to see more.</p>
                  ) : null}
                  <ol aria-label="Shortlist, best match first" className="space-y-3">
                    {filterCandidates(candidates, criteriaFilter).map((c) => (
                      <CandidateCard key={c.id} candidate={c} canEdit={isAdmin && view === "shortlist"} pending={pending.has(c.id)} showOutcome={false} onToggle={(x) => void toggle(x)} />
                    ))}
                  </ol>
                  {view === "shortlist" && isAdmin ? (
                    <div className="space-y-2">
                      <Button disabled={kept === 0} onClick={() => setConfirming(true)}>
                        Confirm and start research for {plural(kept, "company", "companies")}
                      </Button>
                      {kept === 0 ? <p className="text-sm text-muted-aa">Bring back at least one company to continue.</p> : null}
                      <p className="max-w-2xl text-sm text-muted-aa">{CONFIRM_RESEARCH_TEXT}</p>
                    </div>
                  ) : null}
                  </div>
                  {contactSummary(candidates).checked > 0 ? <ContactPanel summary={contactSummary(candidates)} total={candidates.length} /> : null}
                </div>
              </>
            ) : null}

            {view === "confirmed" && state?.run
              ? (() => {
                  const out = confirmOutcome(candidates);
                  return (
                    <>
                      <Card aria-labelledby="done-h" className="space-y-3">
                        <h2 id="done-h" ref={headingRef} tabIndex={-1} className="text-lg outline-none">
                          Shortlist confirmed
                        </h2>
                        <p className="text-base font-medium text-ink">{researchStartedText(out.researchStarted)}</p>
                        <ul aria-label="What happened to each company" className="list-inside list-disc text-sm text-muted-aa">
                          {out.results.map((r) => (
                            <li key={r.result}>
                              {r.label}: {r.count}
                            </li>
                          ))}
                          {out.removed > 0 ? <li>Removed by you: {out.removed}</li> : null}
                        </ul>
                        {isAdmin ? picker("signals-done") : null}
                        <div className="flex flex-wrap gap-3">
                          <Link href="/companies" className={LINK_PRIMARY}>
                            See your companies
                          </Link>
                          {isAdmin ? findButton("Find more companies", () => void start()) : null}
                        </div>
                        {isAdmin && blocked ? <p className="text-sm text-muted-aa">{blocked}</p> : null}
                      </Card>
                      <ol aria-label="Companies from this search" className="space-y-3">
                        {candidates.map((c) => (
                          <CandidateCard key={c.id} candidate={c} canEdit={false} pending={false} showOutcome onToggle={() => undefined} />
                        ))}
                      </ol>
                    </>
                  );
                })()
              : null}

            {view === "empty" && state?.run ? (
              <EmptyState
                icon={SearchX}
                title="No companies found"
                action={
                  <div className="flex flex-wrap justify-center gap-3">
                    <Link href="/icp" className={LINK_SECONDARY}>
                      Review your ICP
                    </Link>
                    {isAdmin ? findButton("Search again", () => void start()) : null}
                  </div>
                }
              >
                {state.run.message ?? "Nothing in the search results matched your ICP."} {homepageLine(state.run.counts)} {emptyAdvice(state.run.counts)}
              </EmptyState>
            ) : null}
            {view === "empty" && state?.run ? (
              <Card aria-labelledby="empty-h" className="space-y-2">
                <h2 id="empty-h" className="text-base">
                  What the filters removed
                </h2>
                <ul className="list-inside list-disc text-sm text-muted-aa">
                  {countsLines(state.run.counts).map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
                {isAdmin ? picker("signals-empty") : null}
                {isAdmin && blocked ? <p className="text-sm text-muted-aa">{blocked}</p> : null}
              </Card>
            ) : null}

            {view === "failed" && state?.run ? (
              <Alert tone="danger" title="The search did not finish">
                <span className="block">{state.run.message ?? "Something went wrong while searching. Nothing was saved."}</span>
                {isAdmin ? <div className="mt-3">{picker("signals-failed")}</div> : null}
                {isAdmin ? (
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {findButton("Try again", () => void start())}
                    {blocked ? <span>{blocked}</span> : null}
                  </div>
                ) : null}
              </Alert>
            ) : null}
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirming}
        title={`Start research for ${plural(kept, "company", "companies")}?`}
        confirmLabel="Confirm and start research"
        confirmVariant="primary"
        busy={confirmBusy}
        onCancel={() => setConfirming(false)}
        onConfirm={() => void confirm()}
      >
        <span className="block">{CONFIRM_RESEARCH_TEXT}</span>
        <span className="mt-2 block font-medium text-ink">
          {plural(kept, "company stays", "companies stay")} on the list{candidates.length - kept > 0 ? `, ${candidates.length - kept} removed` : ""}.
        </span>
      </ConfirmDialog>

      <ConfirmDialog
        open={replacing}
        title="Find companies again?"
        confirmLabel="Yes, find again"
        confirmVariant="primary"
        busy={starting}
        onCancel={() => setReplacing(false)}
        onConfirm={() => void start()}
      >
        <span className="block">A new search replaces this shortlist, including the companies you removed. It uses one of your searches for today ({state ? runsLeft(state) : 0} left).</span>
        <span className="mt-3 block">{picker("signals-again")}</span>
      </ConfirmDialog>
    </FadeIn>
  );
}
