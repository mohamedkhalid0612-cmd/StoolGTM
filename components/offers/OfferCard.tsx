"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CircleCheck, Copy, Layers, Package, Pencil, RefreshCw, ShieldCheck, Sparkles, Target, type LucideIcon } from "lucide-react";
import { GUARANTEE_LABEL, OFFER_BADGE, OFFER_DRAFT_NOTICE, type Offer, type OfferKind } from "@/lib/contracts/offers";
import { KIND_TITLE, offerToText, RISK_TYPE_LABEL, SECTION_LABEL, type OfferDraft } from "@/lib/ui/offers";
import { EDITED_TOOLTIP, SELECTED_TOOLTIP, STALE_REASON } from "@/lib/ui/offers-cr012";
import { cx } from "@/lib/ui/cx";
import { PillButton } from "@/components/ui/Pill";
import { PrimaryButton, TipChip } from "@/components/icp/parts";

const KIND_ICON: Record<OfferKind, LucideIcon> = { NO_BRAINER_A: Target, NO_BRAINER_B: Layers, REGULAR: Package };
const KIND_HINT: Record<OfferKind, string> = {
  NO_BRAINER_A: "Built around your customer's most important problem and the result they want.",
  NO_BRAINER_B: "A different way in from the first offer: lower risk to start, or more included.",
  REGULAR: "A realistic, sustainable offer on standard terms. An equal choice, not a lesser one.",
};

function List({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <h4 className="m-0 mb-1 text-sm font-semibold">{title}</h4>
      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-sm leading-normal">
        {items.map((i, n) => (
          <li key={`${n}-${i}`}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

/** The risk reversal always sits inside this block, with the fixed label the server sets. The block is light on every card, so its text stays dark. */
export function RiskReversalBlock({ offer }: { offer: Exclude<Offer, { kind: "REGULAR" }> }) {
  const rr = offer.risk_reversal;
  return (
    <div className="flex flex-col gap-2 rounded-[16px] bg-warning-soft px-4 py-3.5 text-ink shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--p-warning)_40%,transparent)]">
      <p className="m-0 flex items-start gap-2 text-[13.5px] leading-[1.4] font-semibold">
        <ShieldCheck aria-hidden className="mt-px size-4 shrink-0 text-warning" />
        {GUARANTEE_LABEL}
      </p>
      <p className="m-0 text-sm leading-normal">
        <b className="font-semibold">{RISK_TYPE_LABEL[rr.type]}.</b> {rr.description}
      </p>
      <ul className="m-0 flex list-disc flex-col gap-0.5 pl-5 text-sm leading-normal">
        {rr.conditions.map((c, n) => (
          <li key={`${n}-${c}`}>
            <span className="sr-only">Condition: </span>
            {c}
          </li>
        ))}
      </ul>
      {rr.is_template ? <p className="m-0 text-sm font-semibold">Replaced by a standard safe wording; edit it.</p> : null}
    </div>
  );
}

/**
 * One offer card (G3 board "Offers"). A selected offer is the dark brand card (Offers choice, "selected = brand card"). Everything in the card is
 * text, never HTML. The editor opens in a side panel (choice E2), so the card itself never turns into a form.
 */
export function OfferCard({
  offer,
  selected,
  canEdit,
  canSelect,
  editing,
  locked,
  onEdit,
  onRegenerate,
  onSelect,
  onUnselect,
  selectionFull,
  selectedCount,
}: {
  offer: Offer;
  selected: boolean;
  canEdit: boolean;
  /** False while the offers are for an older ICP version: they must be refreshed first. */
  canSelect: boolean;
  /** This card's editor is open (in the side panel): when it closes, the keyboard comes back to this card's Edit button. */
  editing: boolean;
  /** True while something else is being generated: the buttons that change offers wait. */
  locked: boolean;
  onEdit: (id: string, field?: keyof OfferDraft) => void;
  onRegenerate: (o: Offer) => void;
  onSelect: (o: Offer) => void;
  /** Take this offer out of the selection (only offered while two are selected: one must stay). */
  onUnselect: (o: Offer) => void;
  /** Two offers are already selected: a third cannot be added. */
  selectionFull: boolean;
  selectedCount: number;
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<"ok" | "fail" | null>(null);
  const editBtn = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const detailsId = useId();
  const headingId = useId();
  const Icon = KIND_ICON[offer.kind];
  const dark = selected;
  const muted = dark ? "text-on-brand/85" : "text-ink-muted";

  useEffect(() => {
    // The side panel closes first (it hands the keyboard back to the opener), then this card puts it on the Edit button: the opener may be the
    // "Add your pricing" link, which disappears once a price is saved.
    if (wasEditing.current && !editing) requestAnimationFrame(() => editBtn.current?.focus());
    wasEditing.current = editing;
  }, [editing]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(offerToText(offer, OFFER_DRAFT_NOTICE, GUARANTEE_LABEL));
      setCopied("ok");
    } catch {
      setCopied("fail");
    }
    setTimeout(() => setCopied(null), 4000);
  }

  return (
    <article
      aria-labelledby={headingId}
      className={cx(
        "flex h-full min-w-0 flex-col gap-3 rounded-card p-5 sm:p-6",
        dark ? "on-dark bg-brand text-on-brand shadow-[0_16px_40px_-20px_color-mix(in_srgb,var(--p-brand)_60%,transparent)]" : "bg-surface text-ink shadow-card",
      )}
    >
      <div className="flex flex-wrap gap-1.5">
        <TipChip tone={offer.kind === "REGULAR" ? "neutral" : "info"} icon={Icon} label={OFFER_BADGE[offer.kind]} description={KIND_HINT[offer.kind]} />
        {selected ? <TipChip tone="ok" icon={CircleCheck} label="Selected" description={SELECTED_TOOLTIP} /> : null}
        {offer.status === "EDITED" ? <TipChip tone="neutral" icon={Pencil} label="Edited" description={EDITED_TOOLTIP} /> : null}
      </div>
      <p className={cx("m-0 mt-1 text-xs font-semibold tracking-[0.06em] uppercase", muted)}>{KIND_TITLE[offer.kind]}</p>
      <h3 id={headingId} className="m-0 text-[1.3125rem] leading-[1.2] font-medium tracking-[-0.015em] text-inherit sm:text-2xl">
        {offer.name}
      </h3>
      <p className="m-0 text-[15.5px] leading-[1.45] font-semibold">{offer.headline}</p>
      <p className={cx("m-0 flex items-start gap-2 text-[13px] leading-[1.45]", muted)}>
        <Sparkles aria-hidden className="mt-px size-4 shrink-0" />
        {OFFER_DRAFT_NOTICE}
      </p>

      <p className="m-0 text-sm leading-[1.55]">{offer.description}</p>
      {offer.kind === "NO_BRAINER_A" ? (
        <div className="flex flex-col gap-1 text-sm leading-normal">
          <p className="m-0">
            <b className="font-semibold">Promise: </b>
            {offer.promise}
          </p>
          {offer.timeframe ? (
            <p className="m-0">
              <b className="font-semibold">Timeframe (to confirm): </b>
              {offer.timeframe}
            </p>
          ) : null}
        </div>
      ) : null}
      {offer.kind === "NO_BRAINER_B" ? <List title="Value stack" items={offer.value_stack} /> : null}
      {offer.kind !== "REGULAR" ? <RiskReversalBlock offer={offer} /> : null}
      {offer.kind === "REGULAR" ? (
        <div className="flex flex-col gap-1 rounded-[16px] bg-surface-sunken px-4 py-3.5 text-sm text-ink">
          <p className="m-0 font-semibold">Standard terms</p>
          {offer.pricing_model ? (
            <p className="m-0">
              <b className="font-semibold">Pricing: </b>
              {offer.pricing_model}
            </p>
          ) : (
            <p className="m-0 text-ink-muted">
              No pricing yet. We never make up a price.
              <br />
              {canEdit ? (
                <button type="button" onClick={() => onEdit(offer.id, "pricing_model")} className="mt-1 min-h-11 cursor-pointer text-left font-medium text-link underline underline-offset-[3px]">
                  Add your pricing
                </button>
              ) : (
                "Ask an admin to add your pricing."
              )}
            </p>
          )}
        </div>
      ) : null}
      <div id={detailsId} hidden={!open} className={cx("flex-col gap-3.5 border-t pt-3", dark ? "border-on-brand/25" : "border-line", open && "flex")}>
        <List title="Benefits for the customer" items={offer.customer_benefits} />
        <List title="What is included" items={offer.deliverables} />
        {offer.why_compelling ? (
          <div>
            <h4 className="m-0 mb-1 text-sm font-semibold">Why it is attractive</h4>
            <p className="m-0 text-sm leading-normal">{offer.why_compelling}</p>
          </div>
        ) : null}
        <List title="Limitations" items={offer.limitations} />
        {(offer.to_confirm ?? []).length > 0 ? (
          <div className="rounded-[16px] bg-surface-sunken px-4 py-3.5 text-sm text-ink">
            <p className="m-0 font-semibold">Fill these in before you use this offer</p>
            <p className="m-0 mt-1 text-ink-muted">Your ICP does not state these, so they are left for you instead of guessed.</p>
            <ul className="m-0 mt-2 flex list-disc flex-col gap-1 pl-5">
              {(offer.to_confirm ?? []).map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <div>
          <h4 className="m-0 mb-1 text-sm font-semibold">Next step for the customer</h4>
          <p className="m-0 text-sm leading-normal">{offer.cta}</p>
        </div>
        {offer.based_on.length > 0 ? (
          <div>
            <h4 className="m-0 mb-1 text-sm font-semibold">Based on these parts of your ICP</h4>
            <ul className={cx("m-0 flex list-disc flex-col gap-0.5 pl-5 text-sm leading-normal", muted)}>
              {offer.based_on.map((b, n) => (
                <li key={`${n}-${b.section}-${b.text}`}>
                  {SECTION_LABEL[b.section] ?? b.section}: {b.text}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="mt-auto flex flex-wrap gap-2 pt-1.5">
        <PillButton variant="sunken" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((o) => !o)}>
          {open ? "Hide details" : "View details"}
          <span className="sr-only"> of {offer.name}</span>
        </PillButton>
        <PillButton variant="sunken" icon={Copy} onClick={() => void copy()}>
          Copy as text<span className="sr-only">: {offer.name}</span>
        </PillButton>
        {canEdit ? (
          <>
            <PillButton ref={editBtn} variant="sunken" icon={Pencil} disabled={locked} onClick={() => onEdit(offer.id)}>
              Edit<span className="sr-only"> {offer.name}</span>
            </PillButton>
            <PillButton variant="sunken" icon={RefreshCw} disabled={locked || !canSelect} onClick={() => onRegenerate(offer)}>
              Regenerate<span className="sr-only"> {offer.name}</span>
            </PillButton>
          </>
        ) : null}
      </div>
      <p role="status" aria-live="polite" className={cx("m-0 text-[13.5px] font-medium", copied ? "" : "sr-only")}>
        {copied === "ok" ? "Copied to your clipboard." : copied === "fail" ? "Your browser did not allow copying. Open the details and copy the text by hand." : ""}
      </p>
      {canEdit ? (
        selected ? (
          <div className={cx("flex flex-wrap items-center gap-2.5 border-t pt-3.5", dark ? "border-on-brand/25" : "border-line")}>
            <span className="inline-flex min-h-11 items-center gap-[7px] text-sm font-semibold">
              <CircleCheck aria-hidden className="size-4" />
              Selected
            </span>
            {selectedCount > 1 ? (
              <PillButton variant="sunken" disabled={locked || !canSelect} onClick={() => onUnselect(offer)}>
                Remove from selection<span className="sr-only">: {offer.name}</span>
              </PillButton>
            ) : null}
          </div>
        ) : (
          <div className={cx("flex flex-wrap items-center gap-x-2.5 gap-y-2 border-t pt-3.5", "border-line")}>
            <PrimaryButton disabled={locked || !canSelect || selectionFull} onClick={() => onSelect(offer)}>
              {selectedCount > 0 ? "Add as second offer" : "Select this offer"}
              <span className="sr-only">: {offer.name}</span>
            </PrimaryButton>
            {!canSelect ? (
              <p className="m-0 w-full text-[13px] leading-[1.45] text-ink-muted">{STALE_REASON}</p>
            ) : selectionFull ? (
              <p className="m-0 w-full text-[13px] leading-[1.45] text-ink-muted">You selected two offers. Remove one to choose this one.</p>
            ) : null}
          </div>
        )
      ) : null}
    </article>
  );
}
