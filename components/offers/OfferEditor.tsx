"use client";

import { useEffect, useId, useRef, useState } from "react";
import { GUARANTEE_LABEL, RiskReversalType, type Offer } from "@/lib/contracts/offers";
import { ApiClientError, api } from "@/lib/ui/api";
import { draftFieldFor, draftFrom, editFromDraft, RISK_TYPE_LABEL, type OfferDraft } from "@/lib/ui/offers";
import { Button } from "@/components/ui/Button";
import { INPUT_CLASS, TextAreaField, TextField } from "@/components/ui/Field";
import { Alert } from "@/components/ui/States";

/**
 * Edit one offer. Only the fields that changed are sent. The server runs the same safety rules as for the AI's own text and refuses an
 * unsafe edit with a plain reason, which is shown here (at the top, and next to the field when the server names it). The guarantee label
 * and the approval flag are never editable.
 */
export function OfferEditor({
  offer,
  focusField,
  onSaved,
  onCancel,
}: {
  offer: Offer;
  /** The field to focus first (the "Add your pricing" hint opens the editor on the pricing field). */
  focusField?: keyof OfferDraft;
  onSaved: (o: Offer) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<OfferDraft>(() => draftFrom(offer));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fields: Partial<Record<keyof OfferDraft, string>> } | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLFormElement>(null);
  const typeId = useId();
  const set = <K extends keyof OfferDraft>(k: K, v: OfferDraft[K]) => setD((cur) => ({ ...cur, [k]: v }));
  const err = (k: keyof OfferDraft) => error?.fields[k];

  useEffect(() => {
    const target = focusField ? root.current?.querySelector<HTMLElement>(`[data-field="${focusField}"]`) : root.current?.querySelector<HTMLElement>("input,textarea,select");
    target?.focus();
  }, [focusField]);

  async function save() {
    const input = editFromDraft(offer, d);
    if (Object.keys(input).length === 0) {
      setError({ message: "You have not changed anything yet.", fields: {} });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await api.editOffer(offer.id, input);
      onSaved(saved);
    } catch (e) {
      const fields: Partial<Record<keyof OfferDraft, string>> = {};
      if (e instanceof ApiClientError) for (const [k, m] of Object.entries(e.fields)) {
        const f = draftFieldFor(k);
        if (f) fields[f] = m;
      }
      setError({ message: e instanceof Error ? e.message : "We could not save your changes. Please try again.", fields });
      requestAnimationFrame(() => alertRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  const f = (k: keyof OfferDraft) => ({ "data-field": k, error: err(k) }) as const;

  return (
    <form
      ref={root}
      noValidate
      aria-label={`Edit ${offer.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="space-y-4"
    >
      {error ? (
        <div ref={alertRef} tabIndex={-1} className="outline-none">
          <Alert tone="danger" title="We could not save this change">
            {error.message}
          </Alert>
        </div>
      ) : null}
      <TextField label="Offer name" value={d.name} onChange={(e) => set("name", e.target.value)} maxLength={100} {...f("name")} />
      <TextField label="Headline" value={d.headline} onChange={(e) => set("headline", e.target.value)} maxLength={200} {...f("headline")} />
      <TextAreaField label="Description" value={d.description} onChange={(e) => set("description", e.target.value)} maxLength={800} {...f("description")} />
      {offer.kind === "NO_BRAINER_A" ? (
        <>
          <TextAreaField label="Promise" hint="Promise only what you control: a deliverable, a date, a revision period." value={d.promise} onChange={(e) => set("promise", e.target.value)} maxLength={400} {...f("promise")} />
          <TextField label="Timeframe (optional)" hint="Only if you can really deliver in that time." value={d.timeframe} onChange={(e) => set("timeframe", e.target.value)} maxLength={100} {...f("timeframe")} />
        </>
      ) : null}
      {offer.kind === "NO_BRAINER_B" ? (
        <TextAreaField label="Value stack" hint="One item per line." value={d.value_stack} onChange={(e) => set("value_stack", e.target.value)} {...f("value_stack")} />
      ) : null}
      <TextAreaField label="Benefits for the customer" hint="One per line, up to 6." value={d.customer_benefits} onChange={(e) => set("customer_benefits", e.target.value)} {...f("customer_benefits")} />
      <TextAreaField label="What is included" hint="One per line, up to 8." value={d.deliverables} onChange={(e) => set("deliverables", e.target.value)} {...f("deliverables")} />
      {offer.kind === "REGULAR" ? (
        <TextField
          label="Pricing"
          hint="Type your own pricing. We never make up a price. Leave it empty if you do not want to show one."
          value={d.pricing_model}
          onChange={(e) => set("pricing_model", e.target.value)}
          maxLength={300}
          {...f("pricing_model")}
        />
      ) : (
        <fieldset className="space-y-4 rounded-control border border-line bg-background p-4">
          <legend className="px-1 text-sm font-medium text-ink">Risk reversal</legend>
          <p className="text-sm text-muted-aa">{GUARANTEE_LABEL}. This label stays on the offer and cannot be changed here.</p>
          <div className="space-y-1.5">
            <label htmlFor={typeId} className="block text-sm font-medium text-ink">
              Kind of safeguard
            </label>
            <select id={typeId} data-field="rr_type" className={INPUT_CLASS} value={d.rr_type} onChange={(e) => set("rr_type", e.target.value as RiskReversalType)}>
              {RiskReversalType.options.map((t) => (
                <option key={t} value={t}>
                  {RISK_TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </div>
          <TextAreaField label="What you offer" value={d.rr_description} onChange={(e) => set("rr_description", e.target.value)} maxLength={400} {...f("rr_description")} />
          <TextAreaField label="Conditions" hint="One per line. At least one: who qualifies, what is excluded, what the customer must do." value={d.rr_conditions} onChange={(e) => set("rr_conditions", e.target.value)} {...f("rr_conditions")} />
        </fieldset>
      )}
      <TextAreaField label="Limitations" hint="One per line." value={d.limitations} onChange={(e) => set("limitations", e.target.value)} {...f("limitations")} />
      <TextAreaField label="Fill these in before you use this offer" hint="One per line. Delete a line once you have added that detail to the offer." value={d.to_confirm} onChange={(e) => set("to_confirm", e.target.value)} {...f("to_confirm")} />
      <TextField label="Call to action" value={d.cta} onChange={(e) => set("cta", e.target.value)} maxLength={150} {...f("cta")} />
      <TextAreaField label="Why it is attractive (optional)" value={d.why_compelling} onChange={(e) => set("why_compelling", e.target.value)} maxLength={400} {...f("why_compelling")} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" loading={busy}>
          Save changes
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
