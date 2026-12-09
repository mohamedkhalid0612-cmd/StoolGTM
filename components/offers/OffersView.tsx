"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { FileQuestion, RefreshCw, Sparkles, TriangleAlert } from "lucide-react";
import { isProgressGateMessage, offersBlockedReason } from "@/lib/ui/niche";
import { OFFER_DRAFT_NOTICE, OFFER_KINDS, type Offer, type OfferKind, type OffersState } from "@/lib/contracts/offers";
import { api } from "@/lib/ui/api";
import { draftsFor, draftsLine } from "@/lib/ui/api-cr012-icp";
import type { WaitingInfo } from "@/lib/ui/icp-generate";
import { generateOffersAndWait, pendingOffersTask, resumeOffersTask } from "@/lib/ui/offers-generate";
import { noticeToneFor, OFFERS_DESCRIPTION, offersLabel, pickedIds, pickedNotice, SELECT_CONFIRMATION_TEXT, selectedBanner } from "@/lib/ui/offers-cr012";
import { orderedOffers, type OfferDraft } from "@/lib/ui/offers";
import { cx } from "@/lib/ui/cx";
import { BentoCell, BentoGrid } from "@/components/ui/bento/BentoGrid";
import { ProgressBar } from "@/components/ui/charts/ProgressBar";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorBox } from "@/components/ui/ErrorBox";
import { FadeIn, PageHeader } from "@/components/ui/Card";
import { KpiLine, KpiValue } from "@/components/ui/Kpi";
import { PillButton } from "@/components/ui/Pill";
import { Sheet } from "@/components/ui/Sheet";
import { useSession } from "@/components/shell/SessionProvider";
import { IcpStepper } from "@/components/icp/IcpStepper";
import { EmptyPanel, Notice, PrimaryButton, SkeletonBlock, SkeletonCard } from "@/components/icp/parts";
import { OfferCard } from "./OfferCard";
import { OfferCompare } from "./OfferCompare";
import { OfferEditor } from "./OfferEditor";
import { OffersWorking } from "./OffersWaiting";

type Regen = { kinds: OfferKind[]; label: string; selected?: boolean; typing?: boolean } | null;
type Announcement = { title: string; lines: string[]; tone: "ok" | "warn" };

const LABEL = "m-0 text-xs font-semibold tracking-[0.08em] text-ink-muted uppercase";

/** One of the three numbers at the top (Offers choice K1): a figure, its words, and for the first two a hatched bar. `tone="brand"` is the dark card (something is selected), `warn` the amber one (out of date). */
function KpiCard({ tone = "surface", figure, label, bar, className }: { tone?: "surface" | "brand" | "warn"; figure: React.ReactNode; label: React.ReactNode; bar?: React.ReactNode; className?: string }) {
  return (
    <section
      className={cx(
        "flex min-w-0 flex-col justify-between gap-3.5 rounded-card p-5 sm:p-6",
        tone === "brand" && "on-dark bg-brand text-on-brand shadow-[0_16px_40px_-20px_color-mix(in_srgb,var(--p-brand)_60%,transparent)]",
        tone === "warn" && "bg-warning-soft text-warning shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-warning)_40%,transparent)]",
        tone === "surface" && "bg-surface text-ink shadow-card",
        className,
      )}
    >
      <div className="flex flex-col gap-1.5">
        <KpiLine>{figure}</KpiLine>
        <span className={cx("text-[13.5px]", tone === "brand" ? "text-on-brand/85" : tone === "warn" ? "flex items-start gap-1.5 font-semibold" : "text-ink-muted")}>{label}</span>
      </div>
      {bar}
    </section>
  );
}

/** Grey placeholders in the shape of the page (board "Loading"): the step bar, three number cards and three offer cards. One status line says what is loading. */
function OffersLoading() {
  return (
    <div role="status" aria-label="Loading offers" className="flex flex-col gap-4">
      <SkeletonBlock className="h-[52px] w-full max-w-[1000px] rounded-[16px]" />
      <div aria-hidden className="grid gap-4 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <SkeletonCard key={i} className="min-h-[148px]">
            <SkeletonBlock className="h-11 w-[40%] rounded-[14px]" />
            <SkeletonBlock className="h-3.5 w-[60%] rounded-full" />
          </SkeletonCard>
        ))}
      </div>
      <div aria-hidden className="grid gap-4 xl:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <SkeletonCard key={i} className="min-h-[398px]">
            <SkeletonBlock className="h-11 w-[35%] rounded-[14px]" />
            <SkeletonBlock className="min-h-[200px] w-full flex-1 rounded-[14px]" />
          </SkeletonCard>
        ))}
      </div>
    </div>
  );
}

/**
 * Offers page (CR-007, M4d; CR-012), step 4 after Business information, ICP and Review. Exactly three AI-drafted offers for the current ICP version:
 * compare them, view details, edit (in a side panel), regenerate one or all, copy as text, select one or two (with a confirmation). Offers are
 * proposals, never facts, and say so on every card. Everything the offers say is rendered as text, never as HTML.
 * Admins also see how many offer drafts their organization has used in the last 24 hours (`drafts`, hidden when the server does not send it).
 */
export function OffersView() {
  const { isAdmin } = useSession();
  const [state, setState] = useState<OffersState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ what: string; waiting: WaitingInfo | null } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Announcement | null>(null);
  const [editing, setEditing] = useState<{ id: string; field?: keyof OfferDraft } | null>(null);
  const [regen, setRegen] = useState<Regen>(null);
  const [selecting, setSelecting] = useState<Offer | null>(null);
  const [selectBusy, setSelectBusy] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const listLabelId = useId();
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

  const announce = (n: { title: string; lines: string[]; tone?: "ok" | "warn" }) => {
    setNotice({ tone: n.tone ?? noticeToneFor(n.lines), ...n });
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
          announce({ title: "Your offers are ready", lines: res.warnings, tone: noticeToneFor(res.warnings) });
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
      announce({ title: done, lines: res.warnings, tone: noticeToneFor(res.warnings) });
    } catch (e) {
      fail(e, "We could not make the offers. Please try again.");
      await refresh().catch(() => undefined); // a refused or failed draft still counts: show the count as it is now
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

  const rawSelected = state ? (state.selected_offer_ids ?? (state.selected_offer_id ? [state.selected_offer_id] : [])) : [];
  // Offers made for an earlier ICP version cannot be selected: the page shows none as selected (the board draws 0 and no dark card).
  const selectedIds = pickedIds(rawSelected, state?.stale ?? false);

  async function select(offer: Offer) {
    setSelectBusy(true);
    setActionError(null);
    try {
      const ids = [...selectedIds.filter((id) => id !== offer.id), offer.id].slice(0, 2);
      await api.selectOffer({ offer_ids: ids, confirm: true });
      await refresh();
      setSelecting(null);
      announce({ ...pickedNotice(offer.name, ids.length), tone: "ok" });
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
      announce({ title: `“${offer.name}” is no longer selected`, lines: ["Your other selected offer stays."], tone: "ok" });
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
  const drafts = draftsFor(state, isAdmin);
  const editingOffer = editing ? (offers.find((o) => o.id === editing.id) ?? null) : null;
  const banner = selectedOffers.length > 0 && state && !state.stale ? selectedBanner(selectedOffers.map((o) => o.name), isAdmin) : null;

  return (
    <FadeIn>
      <PageHeader title="Offers" description={OFFERS_DESCRIPTION} />
      {error ? (
        <ErrorBox className="max-w-none" message={error} onRetry={() => void load()} />
      ) : !state ? (
        <OffersLoading />
      ) : (
        <div className="flex flex-col gap-4">
          <IcpStepper step="offers" reviewEnabled={hasIcp} missing={missing} offersDone={selectedIds.length > 0 && !state.stale} />
          <>
            {!isAdmin ? (
              <Notice tone="info" title="View only">
                Only an admin can make, edit or choose offers.
              </Notice>
            ) : null}

            {notice ? (
              <div ref={noticeRef} tabIndex={-1} className="outline-none">
                <Notice tone={notice.tone} title={notice.title}>
                  {notice.lines.map((l) => (
                    <span key={l} className="block">
                      {l}
                    </span>
                  ))}
                </Notice>
              </div>
            ) : null}
            {actionError ? (
              <Notice tone="danger" title="That did not work">
                {actionError}
              </Notice>
            ) : null}

            {busy ? <OffersWorking what={busy.what} waiting={busy.waiting} /> : null}

            {hasIcp && missing ? (
              <EmptyPanel icon={FileQuestion} title={missing} action={<PrimaryButton href="/icp">Go to your ICP</PrimaryButton>}>
                Offers need a niche and a company size. Fill in what is missing on your ICP page, then come back here.
              </EmptyPanel>
            ) : !hasIcp ? (
              <EmptyPanel icon={FileQuestion} title="Finish your ICP first" action={<PrimaryButton href="/icp">Go to your ICP</PrimaryButton>}>
                Offers are made from a complete ICP: at least one customer industry and one country.
              </EmptyPanel>
            ) : offers.length === 0 ? (
              !busy ? (
                <EmptyPanel
                  icon={Sparkles}
                  title="No offers yet"
                  action={
                    isAdmin ? (
                      <PrimaryButton icon={Sparkles} onClick={() => void run([...OFFER_KINDS], "your three offers", "Your three offers are ready")}>
                        Make my three offers
                      </PrimaryButton>
                    ) : undefined
                  }
                >
                  We draft three offers from what your ICP says: one built around your customers&apos; main problem, one that lowers the risk of starting, and a standard offer.
                </EmptyPanel>
              ) : null
            ) : (
              <>
                {state.stale ? (
                  <Notice
                    tone="warn"
                    title="These offers were made for an earlier version of your ICP"
                    action={
                      isAdmin ? (
                        <PrimaryButton icon={RefreshCw} disabled={locked} onClick={() => void run([...OFFER_KINDS], "offers for your current ICP", "Offers made for your current ICP")}>
                          Make offers for my current ICP
                        </PrimaryButton>
                      ) : undefined
                    }
                  >
                    <span className="block">
                      They were made for version {state.icp_version}. Your ICP is now version {state.current_icp_version}. You cannot select them until you make offers for the current ICP.
                    </span>
                  </Notice>
                ) : null}
                {(state.unreadable ?? 0) > 0 ? (
                  <Notice tone="warn" title={state.unreadable === 1 ? "One offer could not be read" : `${state.unreadable} offers could not be read`}>
                    <span className="block">It is not shown. Make the offers again to get a full set of three.</span>
                  </Notice>
                ) : null}
                {banner ? (
                  <Notice tone="ok" title={banner.title} action={<PrimaryButton href="/discover">Continue to find companies</PrimaryButton>}>
                    <span className="block">{banner.line}</span>
                  </Notice>
                ) : null}

                <h2 className={LABEL}>Your offers</h2>
                <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
                  <KpiCard
                    figure={<KpiValue value={offers.length} format={(n) => `${n}/${OFFER_KINDS.length}`} />}
                    label="offers ready to compare"
                    bar={<ProgressBar value={offers.length} max={OFFER_KINDS.length} ariaLabel={`${offers.length} of ${OFFER_KINDS.length} offers ready to compare`} />}
                  />
                  <KpiCard
                    tone={banner ? "brand" : "surface"}
                    figure={<KpiValue value={selectedOffers.length} />}
                    label="selected (up to 2)"
                    bar={<ProgressBar value={selectedOffers.length} max={2} ariaLabel={`${selectedOffers.length} of 2 offers selected`} />}
                  />
                  <KpiCard
                    tone={state.stale ? "warn" : "surface"}
                    className="col-span-2 md:col-span-1"
                    figure={state.icp_version === null ? <span className="text-kpi font-medium">None</span> : <KpiValue value={state.icp_version} />}
                    label={
                      state.stale ? (
                        <>
                          <TriangleAlert aria-hidden className="mt-px size-4 shrink-0" />
                          ICP version they were made for (out of date)
                        </>
                      ) : (
                        "made for ICP version"
                      )
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-1">
                  <h2 id={listLabelId} className={LABEL}>
                    {offersLabel(offers.length)}
                  </h2>
                  {isAdmin ? (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      {drafts ? <p className="m-0 text-[13.5px] text-ink-muted">{draftsLine(drafts)}</p> : null}
                      <PillButton variant="sunken" icon={RefreshCw} disabled={locked} onClick={() => askRegenerate([...OFFER_KINDS], "all three offers", true)}>
                        Regenerate all three
                      </PillButton>
                    </div>
                  ) : null}
                </div>

                <BentoGrid as="ul" aria-labelledby={listLabelId} className="list-none p-0">
                  {offers.map((o) => (
                    <BentoCell key={o.id} as="li" span={{ xl: offers.length === 3 ? 4 : offers.length === 2 ? 6 : 12 }}>
                      <OfferCard
                        offer={o}
                        selected={selectedIds.includes(o.id)}
                        selectedCount={selectedIds.length}
                        selectionFull={selectedIds.length >= 2}
                        onUnselect={(x) => void unselect(x)}
                        canEdit={isAdmin}
                        canSelect={!state.stale}
                        editing={editing?.id === o.id}
                        locked={locked}
                        onEdit={(id, field) => setEditing({ id, field })}
                        onRegenerate={(x) => askRegenerate([x.kind], x.name, x.status === "EDITED")}
                        onSelect={setSelecting}
                      />
                    </BentoCell>
                  ))}
                </BentoGrid>

                {offers.length > 1 ? <OfferCompare offers={offers} /> : null}
              </>
            )}
          </>
        </div>
      )}

      <Sheet
        open={editingOffer !== null}
        onClose={() => setEditing(null)}
        title={editingOffer ? `Edit ${editingOffer.name}` : "Edit offer"}
        description={
          <span className="flex items-start gap-1.5">
            <Sparkles aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {OFFER_DRAFT_NOTICE}
          </span>
        }
        size="md"
      >
        {editingOffer ? (
          <OfferEditor
            key={editingOffer.id}
            offer={editingOffer}
            focusField={editing?.field}
            onCancel={() => setEditing(null)}
            onSaved={(saved) => {
              setEditing(null);
              setState((s) => (s ? { ...s, offers: s.offers.map((x) => (x.id === saved.id ? saved : x)) } : s));
              announce({ title: `Saved your changes to “${saved.name}”`, lines: ["Your edits are marked on the card."], tone: "ok" });
            }}
          />
        ) : null}
      </Sheet>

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
        <span className="mt-1 block">{SELECT_CONFIRMATION_TEXT}</span>
        {selecting && selecting.to_confirm.length > 0 ? (
          <span className="mt-1 block">
            {selecting.to_confirm.length === 1 ? "1 detail is" : `${selecting.to_confirm.length} details are`} still to fill in (see “Fill these in before you use this offer”).
          </span>
        ) : null}
      </ConfirmDialog>
    </FadeIn>
  );
}
