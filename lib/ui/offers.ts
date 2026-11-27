/**
 * Pure helpers for the Offers page (CR-007, M4d). Owner: WS-FE.
 * Offer text is data: everything here returns plain strings and the components render them as text (never as HTML).
 */
import { OFFER_BADGE, OFFER_KINDS, type EditOfferInput, type Offer, type OfferKind, type RiskReversalType } from "@/lib/contracts/offers";

/** Cards are shown in this order, whatever order the server sends. */
export function orderedOffers(offers: readonly Offer[]): Offer[] {
  return [...offers].sort((a, b) => OFFER_KINDS.indexOf(a.kind) - OFFER_KINDS.indexOf(b.kind));
}

/** Short label for the "Offer A / Offer B / Regular offer" headings; the badge carries the strategy. */
export const KIND_TITLE: Record<OfferKind, string> = {
  NO_BRAINER_A: "No-Brainer A",
  NO_BRAINER_B: "No-Brainer B",
  REGULAR: "Regular offer",
};

export const RISK_TYPE_LABEL: Record<RiskReversalType, string> = {
  SERVICE_CREDIT: "Service credit if a deliverable is late",
  REVISIONS: "Revisions until the agreed requirements are met",
  MILESTONE_PAYMENTS: "Pay per accepted milestone",
  FREE_TRIAL: "Free trial",
  REFUND_WINDOW: "Refund within a set period",
  CANCEL_ANYTIME: "Cancel anytime",
  FREE_ONBOARDING: "Free onboarding",
  FREE_AUDIT: "Free audit before any commitment",
  DELIVERY_GUARANTEE: "Delivery by an agreed date",
  WARRANTY: "Warranty",
  PAID_PILOT_CREDIT: "Paid pilot credited to the full price",
  OTHER_CONTROLLABLE: "Another safeguard you control",
};

export const SECTION_LABEL: Record<string, string> = {
  pain_points: "Customer problems",
  desired_outcomes: "Desired outcomes",
  buying_triggers: "Buying triggers",
  objections: "Objections",
  offering: "What you sell",
  purchasing: "How customers buy",
};

/** True when the page should ask for the user's pricing (the regular offer has none, and the server never invents one). */
export function needsPricing(offer: Offer): boolean {
  return offer.kind === "REGULAR" && (offer.pricing_model === null || offer.pricing_model.trim() === "");
}

const bullets = (title: string, items: readonly string[]): string[] => (items.length ? ["", `${title}:`, ...items.map((i) => `- ${i}`)] : []);

/** The offer as plain text for pasting (copy button). Includes the draft notice and the guarantee label so they travel with it. */
export function offerToText(offer: Offer, notice: string, guaranteeLabel: string): string {
  const lines: string[] = [`${offer.name} (${OFFER_BADGE[offer.kind]})`, offer.headline, "", offer.description];
  if (offer.kind === "NO_BRAINER_A") {
    lines.push("", `Promise: ${offer.promise}`);
    if (offer.timeframe) lines.push(`Timeframe (to confirm): ${offer.timeframe}`);
  }
  if (offer.kind === "NO_BRAINER_B") lines.push(...bullets("Value stack", offer.value_stack));
  lines.push(...bullets("Benefits for the customer", offer.customer_benefits), ...bullets("What is included", offer.deliverables));
  if (offer.kind !== "REGULAR") {
    lines.push("", `${guaranteeLabel}:`, offer.risk_reversal.description, ...offer.risk_reversal.conditions.map((c) => `- Condition: ${c}`));
  } else if (offer.pricing_model) {
    lines.push("", `Pricing: ${offer.pricing_model}`);
  }
  if (offer.why_compelling) lines.push("", `Why it is attractive: ${offer.why_compelling}`);
  lines.push(...bullets("Limitations", offer.limitations), ...bullets("Fill these in before you use this offer", offer.to_confirm ?? []), "", `Next step: ${offer.cta}`, "", notice);
  return lines.join("\n");
}

/** Text areas hold one item per line. */
export const toLines = (items: readonly string[]): string => items.join("\n");
export const fromLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

export interface OfferDraft {
  name: string;
  headline: string;
  description: string;
  customer_benefits: string;
  deliverables: string;
  limitations: string;
  /** Specifics the owner must add before the offer is used, one per line (the owner removes a line once it is filled in). */
  to_confirm: string;
  cta: string;
  why_compelling: string;
  promise: string;
  timeframe: string;
  value_stack: string;
  pricing_model: string;
  rr_type: RiskReversalType;
  rr_description: string;
  rr_conditions: string;
}

export function draftFrom(offer: Offer): OfferDraft {
  const rr = offer.kind === "REGULAR" ? null : offer.risk_reversal;
  return {
    name: offer.name,
    headline: offer.headline,
    description: offer.description,
    customer_benefits: toLines(offer.customer_benefits),
    deliverables: toLines(offer.deliverables),
    limitations: toLines(offer.limitations),
    to_confirm: toLines(offer.to_confirm ?? []),
    cta: offer.cta,
    why_compelling: offer.why_compelling ?? "",
    promise: offer.kind === "NO_BRAINER_A" ? offer.promise : "",
    timeframe: offer.kind === "NO_BRAINER_A" ? (offer.timeframe ?? "") : "",
    value_stack: offer.kind === "NO_BRAINER_B" ? toLines(offer.value_stack) : "",
    pricing_model: offer.kind === "REGULAR" ? (offer.pricing_model ?? "") : "",
    rr_type: rr?.type ?? "REVISIONS",
    rr_description: rr?.description ?? "",
    rr_conditions: rr ? toLines(rr.conditions) : "",
  };
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Only the fields that changed go to the server (PUT sends the fields to change). The label and approval flag are never sent. */
export function editFromDraft(offer: Offer, d: OfferDraft): EditOfferInput {
  const out: Record<string, unknown> = {};
  const text = (key: "name" | "headline" | "description" | "cta", cur: string) => {
    if (d[key].trim() !== cur) out[key] = d[key].trim();
  };
  text("name", offer.name);
  text("headline", offer.headline);
  text("description", offer.description);
  text("cta", offer.cta);
  if (d.why_compelling.trim() !== (offer.why_compelling ?? "") && d.why_compelling.trim() !== "") out.why_compelling = d.why_compelling.trim();
  const list = (key: "customer_benefits" | "deliverables" | "limitations" | "to_confirm", cur: readonly string[]) => {
    const next = fromLines(d[key]);
    if (!same(next, cur)) out[key] = next;
  };
  list("customer_benefits", offer.customer_benefits);
  list("deliverables", offer.deliverables);
  list("limitations", offer.limitations);
  list("to_confirm", offer.to_confirm ?? []);
  if (offer.kind === "NO_BRAINER_A") {
    if (d.promise.trim() !== offer.promise) out.promise = d.promise.trim();
    if (d.timeframe.trim() !== (offer.timeframe ?? "") && d.timeframe.trim() !== "") out.timeframe = d.timeframe.trim();
  }
  if (offer.kind === "NO_BRAINER_B") {
    const next = fromLines(d.value_stack);
    if (!same(next, offer.value_stack)) out.value_stack = next;
  }
  if (offer.kind === "REGULAR") {
    const next = d.pricing_model.trim();
    if (next !== (offer.pricing_model ?? "")) out.pricing_model = next === "" ? null : next;
  } else {
    const rr: Record<string, unknown> = {};
    if (d.rr_type !== offer.risk_reversal.type) rr.type = d.rr_type;
    if (d.rr_description.trim() !== offer.risk_reversal.description) rr.description = d.rr_description.trim();
    const conds = fromLines(d.rr_conditions);
    if (!same(conds, offer.risk_reversal.conditions)) rr.conditions = conds;
    if (Object.keys(rr).length) out.risk_reversal = rr;
  }
  return out as EditOfferInput;
}

/** Maps the server's field names (including risk_reversal.*) onto the editor's fields so each refusal shows next to its field. */
export function draftFieldFor(serverField: string): keyof OfferDraft | null {
  const map: Record<string, keyof OfferDraft> = {
    name: "name",
    headline: "headline",
    description: "description",
    customer_benefits: "customer_benefits",
    deliverables: "deliverables",
    limitations: "limitations",
    to_confirm: "to_confirm",
    cta: "cta",
    why_compelling: "why_compelling",
    promise: "promise",
    timeframe: "timeframe",
    value_stack: "value_stack",
    pricing_model: "pricing_model",
    "risk_reversal.type": "rr_type",
    "risk_reversal.description": "rr_description",
    "risk_reversal.conditions": "rr_conditions",
    risk_reversal: "rr_description",
  };
  return map[serverField] ?? null;
}
