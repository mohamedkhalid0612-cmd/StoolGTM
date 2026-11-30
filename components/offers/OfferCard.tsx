"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CircleCheck, Copy, Layers, Package, Pencil, RefreshCw, ShieldCheck, Sparkles, Target, type LucideIcon } from "lucide-react";
import { GUARANTEE_LABEL, OFFER_BADGE, OFFER_DRAFT_NOTICE, type Offer, type OfferKind } from "@/lib/contracts/offers";
import { KIND_TITLE, offerToText, RISK_TYPE_LABEL, SECTION_LABEL, type OfferDraft } from "@/lib/ui/offers";
import { cx } from "@/lib/ui/cx";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { OfferEditor } from "./OfferEditor";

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
      <h4 className="mb-1 text-sm font-medium text-ink">{title}</h4>
      <ul className="list-disc space-y-1 pl-5 text-sm text-ink">
        {items.map((i, n) => (
          <li key={`${n}-${i}`}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

/** The risk reversal always sits inside this block, with the fixed label the server sets. */
export function RiskReversalBlock({ offer }: { offer: Exclude<Offer, { kind: "REGULAR" }> }) {
  const rr = offer.risk_reversal;
  return (
    <div className="space-y-2 rounded-control border border-warning/40 bg-warning-soft p-4">
      <p className="flex items-start gap-2 text-sm font-medium text-ink">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        {GUARANTEE_LABEL}
      </p>
      <p className="text-sm text-ink">
        <span className="font-medium">{RISK_TYPE_LABEL[rr.type]}.</span> {rr.description}
      </p>
      <ul className="list-disc space-y-1 pl-5 text-sm text-ink">
        {rr.conditions.map((c, n) => (
          <li key={`${n}-${c}`}>
            <span className="sr-only">Condition: </span>
            {c}
          </li>
        ))}
      </ul>
      {rr.is_template ? <p className="text-sm font-medium text-ink">Replaced by a standard safe wording; edit it.</p> : null}
    </div>
  );
}

export function OfferCard({
  offer,
  selected,
  canEdit,
  canSelect,
  editing,
  focusField,
  locked,
  onEdit,
  onSaved,
  onCancelEdit,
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
  editing: boolean;
  focusField?: keyof OfferDraft;
  /** True while something else is being generated: the buttons that change offers wait. */
  locked: boolean;
  onEdit: (id: string, field?: keyof OfferDraft) => void;
  onSaved: (o: Offer) => void;
  onCancelEdit: () => void;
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

  useEffect(() => {
    if (wasEditing.current && !editing) editBtn.current?.focus();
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
    <Card as="li" aria-labelledby={headingId} className={cx("flex flex-col gap-4 list-none", selected && "border-primary ring-2 ring-primary/30")}>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={offer.kind === "REGULAR" ? "neutral" : "info"} icon={Icon} label={OFFER_BADGE[offer.kind]} description={KIND_HINT[offer.kind]} />
          {selected ? <Badge tone="success" icon={CircleCheck} label="Selected" description="This offer will guide your lead generation and outreach messaging." /> : null}
          {offer.status === "EDITED" ? <Badge tone="neutral" icon={Pencil} label="Edited by you" description="You changed this offer after the AI drafted it." /> : null}
        </div>
        <p className="text-xs font-medium tracking-wide text-muted-aa uppercase">{KIND_TITLE[offer.kind]}</p>
        <h3 id={headingId} className="text-xl">
          {offer.name}
        </h3>
        <p className="text-base font-medium text-ink">{offer.headline}</p>
        <p className="flex items-start gap-2 text-sm text-muted-aa">
          <Sparkles aria-hidden className="mt-0.5 size-4 shrink-0 text-secondary" />
          {OFFER_DRAFT_NOTICE}
        </p>
      </div>

      {editing ? (
        <OfferEditor offer={offer} focusField={focusField} onSaved={onSaved} onCancel={onCancelEdit} />
      ) : (
        <>
          <p className="text-sm text-ink">{offer.description}</p>
          {offer.kind === "NO_BRAINER_A" ? (
            <div className="space-y-1 text-sm text-ink">
              <p>
                <span className="font-medium">Promise: </span>
                {offer.promise}
              </p>
              {offer.timeframe ? (
                <p>
                  <span className="font-medium">Timeframe (to confirm): </span>
                  {offer.timeframe}
                </p>
              ) : null}
            </div>
          ) : null}
          {offer.kind === "NO_BRAINER_B" ? <List title="Value stack" items={offer.value_stack} /> : null}
          {offer.kind !== "REGULAR" ? <RiskReversalBlock offer={offer} /> : null}
          {offer.kind === "REGULAR" ? (
            <div className="rounded-control border border-line bg-background p-4 text-sm text-ink">
              <p className="font-medium">Standard terms</p>
              {offer.pricing_model ? (
                <p className="mt-1">
                  <span className="font-medium">Pricing: </span>
                  {offer.pricing_model}
                </p>
              ) : (
                <p className="mt-1 text-muted-aa">
                  No pricing yet. We never make up a price.{" "}
                  {canEdit ? (
                    <button type="button" onClick={() => onEdit(offer.id, "pricing_model")} className="min-h-6 font-medium text-primary underline underline-offset-2">
                      Add your pricing
                    </button>
                  ) : (
                    "Ask an admin to add your pricing."
                  )}
                </p>
              )}
            </div>
          ) : null}
          <div id={detailsId} hidden={!open} className="space-y-4">
            <List title="Benefits for the customer" items={offer.customer_benefits} />
            <List title="What is included" items={offer.deliverables} />
            {offer.why_compelling ? (
              <div>
                <h4 className="mb-1 text-sm font-medium text-ink">Why it is attractive</h4>
                <p className="text-sm text-ink">{offer.why_compelling}</p>
              </div>
            ) : null}
            <List title="Limitations" items={offer.limitations} />
            {(offer.to_confirm ?? []).length > 0 ? (
              <div className="rounded-control border border-line bg-background p-4 text-sm text-ink">
                <p className="font-medium">Fill these in before you use this offer</p>
                <p className="mt-1 text-muted-aa">Your ICP does not state these, so they are left for you instead of guessed.</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {(offer.to_confirm ?? []).map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div>
              <h4 className="mb-1 text-sm font-medium text-ink">Next step for the customer</h4>
              <p className="text-sm text-ink">{offer.cta}</p>
            </div>
            {offer.based_on.length > 0 ? (
              <div>
                <h4 className="mb-1 text-sm font-medium text-ink">Based on these parts of your ICP</h4>
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-aa">
                  {offer.based_on.map((b, n) => (
                    <li key={`${n}-${b.section}-${b.text}`}>
                      {SECTION_LABEL[b.section] ?? b.section}: {b.text}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
          <div className="mt-auto flex flex-wrap gap-2">
            <Button variant="secondary" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((o) => !o)}>
              {open ? "Hide details" : "View details"}
              <span className="sr-only"> of {offer.name}</span>
            </Button>
            <Button variant="secondary" onClick={() => void copy()}>
              <Copy aria-hidden className="size-4" />
              Copy as text<span className="sr-only">: {offer.name}</span>
            </Button>
            {canEdit ? (
              <>
                <Button ref={editBtn} variant="secondary" disabled={locked} onClick={() => onEdit(offer.id)}>
                  <Pencil aria-hidden className="size-4" />
                  Edit<span className="sr-only"> {offer.name}</span>
                </Button>
                <Button variant="secondary" disabled={locked} onClick={() => onRegenerate(offer)}>
                  <RefreshCw aria-hidden className="size-4" />
                  Regenerate<span className="sr-only"> {offer.name}</span>
                </Button>
              </>
            ) : null}
          </div>
          <p role="status" aria-live="polite" className={cx("text-sm", copied ? "text-ink" : "sr-only")}>
            {copied === "ok" ? "Copied to your clipboard." : copied === "fail" ? "Your browser did not allow copying. Open the details and copy the text by hand." : ""}
          </p>
          {canEdit ? (
            selected ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-sm font-medium text-ink">
                  <CircleCheck aria-hidden className="size-4" />
                  Selected
                </span>
                {selectedCount > 1 ? (
                  <Button variant="secondary" disabled={locked || !canSelect} onClick={() => onUnselect(offer)}>
                    Remove from selection<span className="sr-only">: {offer.name}</span>
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                <Button disabled={locked || !canSelect || selectionFull} onClick={() => onSelect(offer)}>
                  {selectedCount > 0 ? "Add as second offer" : "Select this offer"}
                  <span className="sr-only">: {offer.name}</span>
                </Button>
                {selectionFull ? <p className="text-sm text-muted-aa">You selected two offers. Remove one to choose this one.</p> : null}
              </>
            )
          ) : null}
        </>
      )}
    </Card>
  );
}
