"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { FileQuestion, RefreshCw, Sparkles } from "lucide-react";
import { isProgressGateMessage, offersBlockedReason } from "@/lib/ui/niche";
import { OFFER_KINDS, SELECT_CONFIRMATION, type Offer, type OfferKind, type OffersState } from "@/lib/contracts/offers";
import { api } from "@/lib/ui/api";
import type { WaitingInfo } from "@/lib/ui/icp-generate";
import { generateOffersAndWait, pendingOffersTask, resumeOffersTask } from "@/lib/ui/offers-generate";
import { orderedOffers, type OfferDraft } from "@/lib/ui/offers";
import { Button } from "@/components/ui/Button";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { SummaryCard } from "@/components/ui/Stats";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Alert, EmptyState, ErrorState, Skeleton } from "@/components/ui/States";
import { useSession } from "@/components/shell/SessionProvider";
import { IcpStepper } from "@/components/icp/IcpStepper";
import { OfferCard } from "./OfferCard";
import { OfferCompare } from "./OfferCompare";
import { OffersWorking } from "./OffersWaiting";

type Regen = { kinds: OfferKind[]; label: string; selected?: boolean; typing?: boolean } | null;

/**
 * Offers page (CR-007, M4d), step 4 after Business information, ICP and Review. Exactly three AI-drafted offers for the current ICP version:
 * compare, view details, edit, regenerate one or all, copy as text, select one (with a confirmation). Offers are proposals, never facts,
 * and say so on every card. Everything the offers say is rendered as text, never as HTML.
 */
export function OffersView() {
  const { isAdmin } = useSession();
  const [state, setState] = useState<OffersState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ what: string; waiting: WaitingInfo | null } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ title: string; lines: string[] } | null>(null);
  const [editing, setEditing] = useState<{ id: string; field?: keyof OfferDraft } | null>(null);
  const [regen, setRegen] = useState<Regen>(null);
  const [selecting, setSelecting] = useState<Offer | null>(null);
  const [selectBusy, setSelectBusy] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  // The ICP has no niche yet (offers need one). Known from the ICP itself, or from the server answering 409 "Choose your niche first".
  const [missing, setMissing] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const s = await api.getOffers();
    setState(s);
    return s;
  }, []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [, icp] = await Promise.all([refresh(), api.getIcp().catch(() => null)]);
      if (icp?.current) setMissing(offersBlockedReason(icp.current.criteria));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [refresh]);

  /** A 409 "Choose your niche first" is shown as the empty state with a link to the ICP, not as a generic error. */
  const fail = useCallback((e: unknown, fallback: string) => {
    if (e instanceof Error && isProgressGateMessage(e.message)) {
      setMissing(e.message);
      return;
    }
    setActionError(e instanceof Error ? e.message : fallback);
  }, []);

  useEffect(() => {
    // Fetch on mount; state is set after the await.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const announce = (n: { title: string; lines: string[] }) => {
    setNotice(n);
    setTimeout(() => noticeRef.current?.focus(), 80);
  };

  // A reload while the AI step was running: pick the task up again instead of letting the page offer to start (and count) a second one.
  useEffect(() => {
    if (!pendingOffersTask()) return;
    let cancelled = false;
    (async () => {
      setBusy({ what: "your offers", waiting: null });
      try {
        const res = await resumeOffersTask((w) => !cancelled && setBusy({ what: "your offers", waiting: w }));
        if (res && !cancelled) {
          await refresh();
          announce({ title: "Your offers are ready", lines: res.warnings });
        }
      } catch (e) {
        if (!cancelled) fail(e, "We could not make the offers. Please try again.");
      } finally {
        if (!cancelled) setBusy(null);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once on mount; `refresh` is stable and `announce` only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(kinds: OfferKind[], what: string, done: string) {
    setActionError(null);
    setNotice(null);
    setEditing(null);
    setBusy({ what, waiting: null });
    try {
      const res = await generateOffersAndWait(kinds.length === 3 ? {} : { kinds }, (w) => setBusy({ what, waiting: w }));
      await refresh();
      announce({ title: done, lines: res.warnings });
    } catch (e) {
      fail(e, "We could not make the offers. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  function askRegenerate(kinds: OfferKind[], label: string, replacesEdits: boolean) {
    // Ask when the new draft would replace an edit, the offer you chose, or text you are still typing in an editor.
    const hitsSelected = !!state && state.offers.some((o) => selectedIds.includes(o.id) && kinds.includes(o.kind));
    if (replacesEdits || hitsSelected || editing !== null) setRegen({ kinds, label, selected: hitsSelected, typing: editing !== null });
    else void run(kinds, kinds.length === 3 ? "your three offers" : "this offer", kinds.length === 3 ? "Your three offers were made again" : "One offer was made again. The other two did not change");
  }

  const selectedIds = state ? (state.selected_offer_ids ?? (state.selected_offer_id ? [state.selected_offer_id] : [])) : [];

  async function select(offer: Offer) {
    setSelectBusy(true);
    setActionError(null);
    try {
      await api.selectOffer({ offer_ids: [...selectedIds.filter((id) => id !== offer.id), offer.id].slice(0, 2), confirm: true });
      await refresh();
      setSelecting(null);
      announce({ title: `You selected “${offer.name}”`, lines: ["It will guide your lead generation and outreach messaging. You can select one more offer, or find companies that match your ICP."] });
    } catch (e) {
      setSelecting(null);
      fail(e, "We could not save your choice. Please try again.");
      await refresh().catch(() => undefined); // the offers may have changed in another tab: show what is really there
    } finally {
      setSelectBusy(false);
    }
  }

  async function unselect(offer: Offer) {
    setSelectBusy(true);
    setActionError(null);
    try {
      await api.selectOffer({ offer_ids: selectedIds.filter((id) => id !== offer.id), confirm: true });
      await refresh();
      announce({ title: `“${offer.name}” is no longer selected`, lines: ["Your other selected offer stays."] });
    } catch (e) {
      fail(e, "We could not save your choice. Please try again.");
      await refresh().catch(() => undefined);
    } finally {
      setSelectBusy(false);
    }
  }

  const offers = state ? orderedOffers(state.offers) : [];
  const hasIcp = state?.current_icp_version != null;
  const selectedOffers = offers.filter((o) => selectedIds.includes(o.id));
  const locked = busy !== null;

  return (
    <FadeIn>
      <PageHeader
        title="Offers"
        description="Three offers drafted for the customers your ICP describes. Compare them, change what you like, and choose one to guide your outreach."
      />
      {error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : !state ? (
        <div role="status" aria-label="Loading offers" className="space-y-4">
          <Skeleton className="h-12" />
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : (
        <>
          <IcpStepper step="offers" reviewEnabled={hasIcp} missing={missing} offersDone={selectedIds.length > 0 && !state.stale} />
          <div className="space-y-4">
            {!isAdmin ? (
              <Alert tone="info" title="View only">
                Only an admin can make, edit or choose offers.
              </Alert>
            ) : null}

            <div ref={noticeRef} tabIndex={-1} className="outline-none">
              {notice ? (
                <Alert tone="success" title={notice.title}>
                  {notice.lines.map((l) => (
                    <span key={l} className="block">
                      {l}
                    </span>
                  ))}
                </Alert>
              ) : null}
            </div>
            {actionError ? (
              <Alert tone="danger" title="That did not work">
                {actionError}
              </Alert>
            ) : null}

            {busy ? <OffersWorking what={busy.what} waiting={busy.waiting} /> : null}

            {hasIcp && missing ? (
              <EmptyState
                icon={FileQuestion}
                title={missing}
                action={
                  <Link href="/icp" className="inline-flex min-h-11 items-center rounded-full border border-primary bg-primary px-5 no-underline text-sm font-medium text-white hover:bg-secondary">
                    Go to your ICP
                  </Link>
                }
              >
                Offers need a niche and a company size. Fill in what is missing on your ICP page, then come back here.
              </EmptyState>
            ) : !hasIcp ? (
              <EmptyState
                icon={FileQuestion}
                title="Finish your ICP first"
                action={
                  <Link href="/icp" className="inline-flex min-h-11 items-center rounded-full border border-primary bg-primary px-5 no-underline text-sm font-medium text-white hover:bg-secondary">
                    Go to your ICP
                  </Link>
                }
              >
                Offers are made from a complete ICP: at least one customer industry and one country.
              </EmptyState>
            ) : offers.length === 0 ? (
              !busy ? (
                <EmptyState
                  icon={Sparkles}
                  title="No offers yet"
                  action={
                    isAdmin ? (
                      <Button onClick={() => void run([...OFFER_KINDS], "your three offers", "Your three offers are ready")}>
                        <Sparkles aria-hidden className="size-4" />
                        Make my three offers
                      </Button>
                    ) : undefined
                  }
                >
                  We draft three offers from what your ICP says: one built around your customers&apos; main problem, one that lowers the risk of starting, and a standard offer.
                </EmptyState>
              ) : null
            ) : (
              <>
                {state.stale ? (
                  <Alert tone="warning" title="These offers were made for an earlier version of your ICP">
                    <span className="block">
                      They were made for version {state.icp_version}. Your ICP is now version {state.current_icp_version}. You cannot select them until you make offers for the current ICP.
                    </span>
                    {isAdmin ? (
                      <Button className="mt-3" disabled={locked} onClick={() => void run([...OFFER_KINDS], "offers for your current ICP", "Offers made for your current ICP")}>
                        <RefreshCw aria-hidden className="size-4" />
                        Make offers for my current ICP
                      </Button>
                    ) : null}
                  </Alert>
                ) : null}
                {(state.unreadable ?? 0) > 0 ? (
                  <Alert tone="warning" title={state.unreadable === 1 ? "One offer could not be read" : `${state.unreadable} offers could not be read`}>
                    <span className="block">It is not shown. Make the offers again to get a full set of three.</span>
                  </Alert>
                ) : null}
                {selectedOffers.length > 0 && !state.stale ? (
                  <Alert tone="success" title={`Selected: ${selectedOffers.map((o) => o.name).join(" and ")}`}>
                    <span className="block">
                      {selectedOffers.length === 1
                        ? "It guides your lead generation and outreach messaging. You can select one more offer, or change your choice at any time."
                        : "They guide your lead generation and outreach messaging. You can change your choice at any time."}
                    </span>
                    <Link href="/discover" className="mt-3 inline-flex min-h-11 items-center rounded-full border border-primary bg-primary px-5 no-underline text-sm font-medium text-white hover:bg-secondary">
                      Continue to find companies
                    </Link>
                  </Alert>
                ) : null}

                <SummaryCard
                  title="Your offers"
                  parts={[
                    { key: "made", label: "offers ready to compare", count: offers.length, display: `${offers.length}/${OFFER_KINDS.length}` },
                    { key: "selected", label: "selected (up to 2)", count: selectedOffers.length, highlight: selectedOffers.length > 0 && !state.stale },
                    { key: "version", label: state.stale ? "ICP version they were made for (out of date)" : "made for ICP version", count: state.icp_version ?? 0, display: state.icp_version ?? "None", tone: state.stale ? "warning" : undefined },
                  ]}
                />

                <OfferCompare offers={offers} />

                <ul aria-label="The three offers" className="grid gap-4 xl:grid-cols-3">
                  {offers.map((o) => (
                    <OfferCard
                      key={o.id}
                      offer={o}
                      selected={selectedIds.includes(o.id)}
                      selectedCount={selectedIds.length}
                      selectionFull={selectedIds.length >= 2}
                      onUnselect={(x) => void unselect(x)}
                      canEdit={isAdmin}
                      canSelect={!state.stale}
                      editing={editing?.id === o.id}
                      focusField={editing?.id === o.id ? editing.field : undefined}
                      locked={locked}
                      onEdit={(id, field) => setEditing({ id, field })}
                      onCancelEdit={() => setEditing(null)}
                      onSaved={(saved) => {
                        setEditing(null);
                        setState((s) => (s ? { ...s, offers: s.offers.map((x) => (x.id === saved.id ? saved : x)) } : s));
                        announce({ title: `Saved your changes to “${saved.name}”`, lines: ["Your edits are marked on the card."] });
                      }}
                      onRegenerate={(x) => askRegenerate([x.kind], x.name, x.status === "EDITED")}
                      onSelect={setSelecting}
                    />
                  ))}
                </ul>

                {isAdmin ? (
                  <div>
                    <Button variant="secondary" disabled={locked} onClick={() => askRegenerate([...OFFER_KINDS], "all three offers", true)}>
                      <RefreshCw aria-hidden className="size-4" />
                      Regenerate all three
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={regen !== null}
        title={regen && regen.kinds.length === 3 ? "Make all three offers again?" : "Make this offer again?"}
        confirmLabel="Yes, make again"
        onCancel={() => setRegen(null)}
        onConfirm={() => {
          const r = regen;
          setRegen(null);
          if (r) void run(r.kinds, r.kinds.length === 3 ? "your three offers" : "this offer", r.kinds.length === 3 ? "Your three offers were made again" : "One offer was made again. The other two did not change");
        }}
      >
        {regen && regen.kinds.length === 3
          ? "The new offers replace all three, including any changes you made, and the offer you selected. The old ones are not kept."
          : `“${regen?.label ?? ""}” is replaced by a new draft. The changes you made to it are lost. The other two offers do not change.`}
        {regen?.selected ? " You chose this offer, so you will need to choose again." : ""}
        {regen?.typing ? " Anything you are typing in an editor that you have not saved is lost." : ""}
      </ConfirmDialog>

      <ConfirmDialog
        open={selecting !== null}
        title="Select this offer?"
        confirmLabel="Select offer"
        confirmVariant="primary"
        busy={selectBusy}
        onCancel={() => setSelecting(null)}
        onConfirm={() => selecting && void select(selecting)}
      >
        <span className="block font-medium text-ink">{selecting?.name}</span>
        <span className="mt-1 block">{SELECT_CONFIRMATION}</span>
        {selecting && selecting.to_confirm.length > 0 ? (
          <span className="mt-1 block">
            {selecting.to_confirm.length === 1 ? "1 detail is" : `${selecting.to_confirm.length} details are`} still to fill in (see “Fill these in before you use this offer”).
          </span>
        ) : null}
      </ConfirmDialog>
    </FadeIn>
  );
}
