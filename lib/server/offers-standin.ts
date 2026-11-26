/**
 * STAND-IN for the WS-AI half of M4d (`lib/ai/offers.ts` generateOffers, `lib/ai/offer-guard.ts` checkOffer, `lib/ai/offers-mock.ts`).
 * It exists only so the backend can be built and tested before that PR lands. The coordinator joins the seam: `offers-ai.ts` then calls the
 * real functions and THIS FILE IS DELETED. Nothing outside offers-ai.ts and the tests imports it.
 *
 * The check below is deliberately small: a few outcome-guarantee patterns. The real guard (WS-AI) is the authority on guarantee safety
 * and on the number rule; the backend only calls it and never saves what it refuses.
 */
import { Offer, type OfferKind } from "@/lib/contracts";
import type { OfferIcpInput } from "@/lib/domain/offers";
import type { OfferBody, OffersAiInput, OffersAiResult } from "./offers-ai";

export type OfferCheck = { ok: true } | { ok: false; reason: string };

export const UNSAFE_REASON = "This promises a result you cannot control, such as revenue or rankings. Offer a deliverable or a refund window instead.";

const OUTCOME = "(revenue|sales|income|profit|roi|leads?|new customers|new clients|bookings?|rankings?|positions?|page one|traffic|conversions?)";
const UNSAFE: RegExp[] = [
  new RegExp(`\\b(guarantee[sd]?|promise[sd]?|assure[sd]?|ensure[sd]?|or (?:we|you) pay)\\b[^.]{0,80}\\b${OUTCOME}\\b`),
  new RegExp(`\\b${OUTCOME}\\b[^.]{0,80}\\b(guaranteed|or your money back)\\b`),
  /\b(unlimited|no matter what|whatever it takes)\b/,
  /(#1|\bpage one\b|\bfirst page\b|\btop of google\b)/,
  /\b\d+(?:\.\d+)?\s?x\b/,
  /\b(double|triple|quadruple)\s+(your|the)\b/,
];

/** The text the guarantee rules read: everything an offer says that could promise something. */
function promiseText(o: Record<string, unknown>): string {
  const rr = (o.risk_reversal ?? {}) as { description?: string; conditions?: string[] };
  const parts = [o.name, o.headline, o.description, o.promise, ...((o.customer_benefits as string[] | undefined) ?? []), ...((o.value_stack as string[] | undefined) ?? []), rr.description, ...(rr.conditions ?? [])];
  return parts.filter((p): p is string => typeof p === "string").join(" . ").toLowerCase();
}

export function standInCheckOffer(offer: Offer, _icp: OfferIcpInput): OfferCheck {
  void _icp;
  const text = promiseText(offer as unknown as Record<string, unknown>);
  return UNSAFE.some((re) => re.test(text)) ? { ok: false, reason: UNSAFE_REASON } : { ok: true };
}

const TEMPLATE_CONDITIONS = ["Revisions are made within 30 days of delivery.", "The client supplies the agreed materials on time."];

/** Three fixed, safe, deterministic offers from the ICP. Test and mock-provider use only. */
export function standInMockGenerate(input: OffersAiInput): OffersAiResult {
  const p = input.profile;
  const problem = p.pain_points[0]?.text ?? p.offering[0]?.text ?? "your customers' main need";
  const outcome = p.desired_outcomes[0]?.text ?? "a clear, agreed result";
  const what = p.offering[0]?.text ?? "our service";
  const grounded = (section: "pain_points" | "desired_outcomes" | "offering", text: string | undefined) => (text ? [{ section, text }] : []);
  const rr = (type: string, description: string) => ({ type, description, conditions: TEMPLATE_CONDITIONS });
  const common = (name: string, headline: string) => ({ name, headline, description: `A drafted offer built on ${what}.`, customer_benefits: [`Addresses: ${problem}`], deliverables: [`${what}, delivered to an agreed brief`], limitations: ["Subject to the agreed scope."], cta: "Book a short call" });
  const offers: OfferBody[] = [
    { kind: "NO_BRAINER_A", ...common("Outcome Focus", "Start with the result that matters"), promise: `We work toward ${outcome}`, risk_reversal: rr("REVISIONS", "We revise the work until it matches the agreed brief."), based_on: [...grounded("pain_points", p.pain_points[0]?.text), ...grounded("desired_outcomes", p.desired_outcomes[0]?.text)] },
    { kind: "NO_BRAINER_B", ...common("Free Audit First", "See what we would do before you commit"), value_stack: ["A free audit of your current set-up", "A written plan"], risk_reversal: rr("FREE_AUDIT", "A free audit comes before any commitment."), based_on: grounded("offering", p.offering[0]?.text) },
    { kind: "REGULAR", ...common("Standard Service", "A steady, dependable service"), pricing_model: null, based_on: grounded("offering", p.offering[0]?.text) },
  ];
  return { offers: offers.filter((o) => input.kinds.includes(o.kind)), warnings: [] };
}

/** Checks one raw answer from the development queue: shape, then the guarantee rules. Throws a plain message the queue records as the reason. */
export function standInVerify(raw: unknown, input: OffersAiInput): OffersAiResult {
  const list = (raw as { offers?: unknown } | null)?.offers;
  if (!Array.isArray(list)) throw new Error('The answer must be {"offers": [...]}');
  const offers: OfferBody[] = [];
  for (const item of list) {
    const kind = (item as { kind?: unknown } | null)?.kind;
    if (typeof kind !== "string" || !input.kinds.includes(kind as OfferKind)) throw new Error("An offer has a missing or unexpected kind");
    offers.push(item as OfferBody);
  }
  for (const k of input.kinds) if (!offers.some((o) => o.kind === k)) throw new Error(`The offer of kind ${k} is missing`);
  return { offers, warnings: [] };
}
