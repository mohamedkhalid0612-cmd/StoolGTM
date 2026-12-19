"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Search } from "lucide-react";
import type { IcpSignal } from "@/lib/contracts/icp";
import { CONFIRM_RESEARCH_TEXT, DISCOVERY_RUNS_PER_DAY, type Candidate, type DiscoveryState } from "@/lib/contracts/discovery";
import type { LeadGenContext } from "@/lib/contracts/offers";
import { api, ApiClientError } from "@/lib/ui/api";
import {
  SEARCH_TAKES_LONG_MS,
  confirmOutcome,
  emptyAdvice,
  homepageLine,
  shortlistStrengthLine,
  discoverView,
  keptCount,
  filterCandidates,
  type CriterionFilterKey,
  loadSignals,
  contactSummary,
  normalizeSignals,
  saveSignals,
  plural,
  pollDelayMs,
  previewQueries,
  researchStartedText,
  runsLeft,
  startBlockReason,
} from "@/lib/ui/discovery";
import { newCompanyIds } from "@/lib/ui/campaign";
import { activeCriteria, canBringBack, startedAtText } from "@/lib/ui/discover-cr012";
import { can } from "@/lib/ui/permissions";
import { isBroadNiche, isProgressGateMessage } from "@/lib/ui/niche";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { AddToCampaignDialog } from "@/components/campaigns/AddToCampaignDialog";
import { useSession } from "@/components/shell/SessionProvider";
import { IcpStepper } from "@/components/icp/IcpStepper";
import { ActionButton } from "./ActionButton";
import { Banner } from "./Banner";
import { CandidateList } from "./CandidateCard";
import { CheckCard } from "./CheckCard";
import { ConfirmedCard } from "./ConfirmedCard";
import { ContactPanel } from "./ContactPanel";
import { CardTitle, DCard } from "./DCard";
import { DiscoverSkeleton } from "./DiscoverSkeleton";
import { ReadyCard } from "./ReadyCard";
import { SearchSummary } from "./SearchSummary";
import { SearchesCard } from "./SearchesCard";
import { ShortlistCard } from "./ShortlistCard";
import { OutreachQualificationPanel } from "./OutreachQualificationPanel";
import { SignalPicker } from "./SignalPicker";
import { EmptyResultCard, FailedCard, NotReadyCard, SearchingCard, StaleCard } from "./StateCards";

const msg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/**
 * Discover page (CR-006, M4b; bento layout CR-012), step 5 after Offers. Find companies from the ICP and the selected offer, check the shortlist, remove what you do
 * not want, and confirm: only then are companies created and research started. Everything a search result says is untrusted and shown as text.
 * The search runs on the server, so you can leave and come back (or reload): the page picks the run up from the server again.
 *
 * Layout (board "Find companies (Discover)"): from 1,280 px the state card takes 8 of 12 columns beside the "Searches" card (the allowance and the one place a
 * new search starts after the first search); "What was searched" is full width; the shortlist takes 8 beside the contact panel (4). Below that one column in the
 * same order. Before the first search one full-width "Ready to search" card holds its own "Searches" panel.
 */
export function DiscoverView() {
  const { isAdmin, me } = useSession();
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
  const [addingToCampaign, setAddingToCampaign] = useState(false);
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
  const picker = (idPrefix: string) => <SignalPicker idPrefix={idPrefix} value={signals} onChange={changeSignals} disabled={starting} />;
  const preview = context ? previewQueries(context.criteria) : [];
  const contacts = contactSummary(candidates);
  const showPanel = contacts.checked > 0;
  const filter = activeCriteria(criteriaFilter, state?.run);
  const shown = filterCandidates(candidates, filter);
  // CR-015 phase C: the companies this confirmed run created can be added to a campaign by a Reviewer or Admin. Separate from the confirmation, which only starts research.
  const createdIds = newCompanyIds(candidates);
  const canGroup = can(me?.roles, "review") && createdIds.length > 0;
  const createdNames = Object.fromEntries(candidates.flatMap((c) => (c.company_id ? [[c.company_id, c.name] as const] : [])));
  const reason = blocked ? <p className="m-0 text-[13.5px] text-pretty text-ink-muted">{blocked}</p> : null;

  /** The button that starts a new search (disabled with the reason under it; it spins while the search is being started). */
  const findButton = (label: string, onClick: () => void, icon = Search) => (
    <ActionButton icon={icon} loading={starting} disabled={blocked !== null && !starting} onClick={onClick}>
      {label}
    </ActionButton>
  );

  /** What the Searches card holds under its line, in each state after the first search (choice S1). Researchers and reviewers see the allowance only, except while a search runs. */
  function searchesSub(): React.ReactNode {
    if (!state) return null;
    if (view === "searching") {
      return (
        <>
          <ActionButton icon={Search} disabled>
            Find companies
          </ActionButton>
          {reason}
        </>
      );
    }
    if (!isAdmin) return null;
    if (view === "shortlist") {
      return (
        <>
          <p className="m-0 text-[15px] font-semibold text-ink">Not happy with this list?</p>
          <p className="m-0 text-[13px] leading-normal text-pretty text-ink-muted">{blocked ?? `Search again for a new shortlist. It uses one of your ${state.runs_per_day} searches in the last 24 hours.`}</p>
          <ActionButton variant="secondary" icon={RefreshCw} disabled={blocked !== null} onClick={() => setReplacing(true)}>
            Find companies again
          </ActionButton>
        </>
      );
    }
    if (view === "stale") {
      return (
        <>
          <ActionButton icon={RefreshCw} disabled={blocked !== null} onClick={() => setReplacing(true)}>
            Find companies again
          </ActionButton>
          {reason}
        </>
      );
    }
    const label = view === "failed" ? "Try again" : view === "empty" ? "Search again" : "Find more companies";
    return (
      <>
        {picker(`signals-${view}`)}
        {findButton(label, () => void start(), view === "confirmed" ? Search : RefreshCw)}
        {reason}
      </>
    );
  }

  const searchesCard = state ? <SearchesCard state={state}>{searchesSub()}</SearchesCard> : null;
  const pair = (left: React.ReactNode) => (
    <BentoGrid>
      <BentoCell span={{ xl: 8 }}>{left}</BentoCell>
      <BentoCell span={{ xl: 4 }}>{searchesCard}</BentoCell>
    </BentoGrid>
  );
  const full = (card: React.ReactNode) => (
    <BentoGrid>
      <BentoCell>{card}</BentoCell>
    </BentoGrid>
  );
  /** A list beside the contact panel (8 + 4 from 1,280 px) once the contact check has run; full width before that. */
  const withPanel = (list: React.ReactNode) => (
    <BentoGrid>
      <BentoCell span={{ xl: showPanel ? 8 : 12 }}>{list}</BentoCell>
      {showPanel ? (
        <BentoCell span={{ xl: 4 }}>
          <ContactPanel summary={contacts} total={candidates.length} bringBack={canBringBack(isAdmin, view)} />
        </BentoCell>
      ) : null}
    </BentoGrid>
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
        <div className="flex justify-center">
          <ErrorBox message={error} onRetry={() => void load()} />
        </div>
      ) : view === "loading" ? (
        <DiscoverSkeleton />
      ) : (
        <>
          <IcpStepper step="discover" reviewEnabled offersDone={context !== null} />
          <div className="flex flex-col gap-4">
            {state?.outreach_qualifications?.length ? <OutreachQualificationPanel reviews={state.outreach_qualifications} now={now} /> : null}
            {!isAdmin ? (
              <Banner tone="info" title="View only">
                Only an admin can find companies, change the shortlist or confirm it.
              </Banner>
            ) : null}
            {actionError ? (
              <Banner tone="danger" title="That did not work">
                {actionError}
              </Banner>
            ) : null}

            {view === "not_ready"
              ? full(
                  gateMissing ? (
                    <NotReadyCard title={gateMissing} href="/icp" linkLabel="Go to your ICP">
                      Finding companies needs a niche and a company size. Fill in what is missing on your ICP page, then come back here.
                    </NotReadyCard>
                  ) : (
                    <NotReadyCard title="Choose an offer first" href="/offers" linkLabel="Go to Offers">
                      Finding companies uses your ICP and the offer you selected. Select an offer, then come back here.
                    </NotReadyCard>
                  ),
                )
              : null}

            {view === "ready" && state
              ? full(
                  <ReadyCard
                    niche={context?.criteria.niche ?? null}
                    broadNiche={isBroadNiche(context?.criteria.niche)}
                    preview={preview}
                    state={state}
                    isAdmin={isAdmin}
                    blocked={blocked}
                    starting={starting}
                    signals={signals}
                    onSignals={changeSignals}
                    onStart={() => void start()}
                  />,
                )
              : null}

            {view === "searching" && state?.run
              ? pair(<SearchingCard startedAt={startedAtText(state.run.created_at)} takesLong={now - Date.parse(state.run.created_at) > SEARCH_TAKES_LONG_MS} />)
              : null}

            {(view === "shortlist" || view === "stale") && state?.run ? (
              <>
                {pair(
                  view === "stale" ? (
                    <StaleCard />
                  ) : (
                    <CheckCard
                      pill={`${plural(kept, "company", "companies")} on the shortlist`}
                      strength={shortlistStrengthLine(candidates)}
                      homepage={homepageLine(state.run.counts)}
                      isAdmin={isAdmin}
                      busy={reachBusy}
                      onCheck={() => void checkReach()}
                    />
                  ),
                )}
                {full(<SearchSummary run={state.run} />)}
                {withPanel(
                  <ShortlistCard
                    run={state.run}
                    candidates={candidates}
                    shown={shown}
                    filter={filter}
                    onFilter={setCriteriaFilter}
                    canEdit={isAdmin && view === "shortlist"}
                    pendingIds={pending}
                    onToggle={(c) => void toggle(c)}
                    confirm={view === "shortlist" && isAdmin ? { kept, onConfirm: () => setConfirming(true) } : null}
                  />,
                )}
              </>
            ) : null}

            {view === "confirmed" && state?.run ? (
              <>
                {pair(<ConfirmedCard outcome={confirmOutcome(candidates)} headingRef={headingRef} onAddToCampaign={canGroup ? () => setAddingToCampaign(true) : undefined} />)}
                {full(<SearchSummary run={state.run} />)}
                {withPanel(
                  <DCard labelledBy="from-search-h">
                    <CardTitle id="from-search-h">Companies from this search</CardTitle>
                    <CandidateList label="Companies from this search" candidates={candidates} canEdit={false} pendingIds={pending} showOutcome onToggle={() => undefined} />
                  </DCard>,
                )}
              </>
            ) : null}

            {view === "empty" && state?.run ? (
              <>
                {pair(
                  <EmptyResultCard>
                    {state.run.message ?? "Nothing in the search results matched your ICP."} {homepageLine(state.run.counts)} {emptyAdvice(state.run.counts)}
                  </EmptyResultCard>,
                )}
                {full(<SearchSummary run={state.run} title="What the filters removed" />)}
              </>
            ) : null}

            {view === "failed" && state?.run ? pair(<FailedCard message={state.run.message ?? "Something went wrong while searching. Nothing was saved."} />) : null}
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

      {canGroup ? <AddToCampaignDialog open={addingToCampaign} companyIds={createdIds} names={createdNames} onClose={() => setAddingToCampaign(false)} /> : null}

      <ConfirmDialog
        open={replacing}
        title="Find companies again?"
        confirmLabel="Yes, find again"
        confirmVariant="primary"
        busy={starting}
        onCancel={() => setReplacing(false)}
        onConfirm={() => void start()}
      >
        <span className="block">
          A new search replaces this shortlist, including the companies you removed. It uses one of your {state?.runs_per_day ?? DISCOVERY_RUNS_PER_DAY} searches in the last 24 hours ({state ? runsLeft(state) : 0} left).
        </span>
        <span className="mt-3 block">{picker("signals-again")}</span>
      </ConfirmDialog>
    </FadeIn>
  );
}
