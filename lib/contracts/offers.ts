/**
 * Offers contract (CR-007, milestone M4d). Owner: coordinator.
 * After the ICP is reviewed, the platform drafts EXACTLY THREE offers for the customers the ICP describes: two no-brainer offers
 * (A: outcome-focused, B: reduced-risk or value-stacked) and one regular offer. The user compares, edits, regenerates, selects ONE and confirms.
 * Lead discovery (M4b) is blocked until an offer is selected for the current ICP version.
 *
 * Rules that live in CODE, not only in the prompt (the model proposes, code decides):
 *  - every risk reversal is "requires approval", carries the fixed label GUARANTEE_LABEL and has stated conditions (the server sets label and flag);
 *  - no guarantee of revenue, sales, customer or lead counts, rankings, profit or other results the business does not control, no unlimited liability;
 *  - no invented numbers or prices: digits outside the risk reversal and the timeframe must appear in the ICP inputs, and pricing comes only from the
 *    user's own (FROM_YOU) purchasing items;
 *  - every offer names the ICP items it answers (`based_on`), and code checks that each one exists in the ICP version the offer was made from.
 * Offers are AI-drafted PROPOSALS, never facts about the company, and are labelled so.
 */
import { z } from "zod";
import { IcpInput, IcpProfile, QualificationItem } from "./icp";
import { UsageLast24Hours } from "./status";

export const OfferKind = z.enum(["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"]);
export type OfferKind = z.infer<typeof OfferKind>;

export const OFFER_KINDS: readonly OfferKind[] = OfferKind.options;

/** Shown on every card: what the offer is and how to treat it. */
export const OFFER_DRAFT_NOTICE = "Drafted by AI for your review. Edit it before you use it.";
/** The only wording for a guarantee, refund, credit or free service. Set by the server; the model cannot change it. */
export const GUARANTEE_LABEL = "Suggested guarantee, requires business approval before publishing";

/**
 * Mechanisms the business controls. There is deliberately NO type for a result outcome (revenue, leads, rankings, sales):
 * a measurable outcome guarantee is not offered at all; the safer alternatives below are.
 */
export const RiskReversalType = z.enum([
  "SERVICE_CREDIT", // credit if an agreed deliverable is late through our fault
  "REVISIONS", // revisions within a defined period until the agreed requirements are met
  "MILESTONE_PAYMENTS", // pay per accepted milestone
  "FREE_TRIAL",
  "REFUND_WINDOW", // refund within a defined period
  "CANCEL_ANYTIME",
  "FREE_ONBOARDING",
  "FREE_AUDIT", // free assessment before any commitment
  "DELIVERY_GUARANTEE", // deliverables by an agreed date, with a stated remedy
  "WARRANTY",
  "PAID_PILOT_CREDIT", // a small paid pilot credited toward the full purchase
  "OTHER_CONTROLLABLE", // another mechanism within the business's control, with conditions
]);
export type RiskReversalType = z.infer<typeof RiskReversalType>;

export const RiskReversal = z.object({
  type: RiskReversalType,
  description: z.string().trim().min(10).max(400),
  /** Eligibility, exclusions, client responsibilities and dependencies. At least one: a guarantee without conditions is refused. */
  conditions: z.array(z.string().trim().min(10).max(250)).min(1).max(6),
  /** Always true. A refund, credit or free service is a financial commitment the business must approve first. */
  requires_approval: z.literal(true),
  label: z.literal(GUARANTEE_LABEL),
  /** True when code replaced an unsafe proposal by a fixed safe template (after two rejected attempts). */
  is_template: z.boolean().optional(),
});
export type RiskReversal = z.infer<typeof RiskReversal>;

/** The ICP item an offer answers. Code checks that `text` exists in that section of the ICP version (exact match, case-insensitive). */
export const OfferBasis = z.object({
  section: z.enum(["pain_points", "desired_outcomes", "buying_triggers", "objections", "offering", "purchasing"]),
  text: z.string().trim().min(1).max(300),
});
export type OfferBasis = z.infer<typeof OfferBasis>;

const list = (maxItems: number, maxChars: number) => z.array(z.string().trim().min(1).max(maxChars)).max(maxItems).default([]);

const meta = {
  id: z.string().min(1),
  /** The ICP version the offer was made from. Offers belong to one ICP version. */
  icp_version: z.number().int().min(1),
  /** DRAFT = as the AI wrote it. EDITED = the user changed it. */
  status: z.enum(["DRAFT", "EDITED"]),
  created_at: z.iso.datetime({ offset: true }),
  updated_at: z.iso.datetime({ offset: true }),
};

const common = {
  name: z.string().trim().min(1).max(100),
  headline: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(800),
  customer_benefits: list(6, 200),
  deliverables: list(8, 200),
  limitations: list(6, 200),
  cta: z.string().trim().min(1).max(150),
  why_compelling: z.string().trim().max(400).optional(),
  based_on: z.array(OfferBasis).max(6).default([]),
  /**
   * Specifics the ICP does not state and the owner must add before the offer is used (a price, delivery dates, the number of revision
   * rounds, what a pilot covers). The AI lists them instead of inventing them or hiding the gap behind a vague promise. Shown on the card.
   */
  to_confirm: list(6, 200),
};

/** No-Brainer A: built around the customer's most important problem and desired outcome. */
export const NoBrainerOfferA = z.object({
  kind: z.literal("NO_BRAINER_A"),
  ...meta,
  ...common,
  promise: z.string().trim().min(1).max(400),
  /** Only when the business can really deliver in that time; a suggestion to confirm. */
  timeframe: z.string().trim().max(100).optional(),
  risk_reversal: RiskReversal,
});
export type NoBrainerOfferA = z.infer<typeof NoBrainerOfferA>;

/** No-Brainer B: a different strategy from A (reduced risk, value stack). */
export const NoBrainerOfferB = z.object({
  kind: z.literal("NO_BRAINER_B"),
  ...meta,
  ...common,
  value_stack: z.array(z.string().trim().min(1).max(200)).min(1).max(8),
  risk_reversal: RiskReversal,
});
export type NoBrainerOfferB = z.infer<typeof NoBrainerOfferB>;

/** The regular offer: realistic, sustainable, no aggressive risk reversal. */
export const RegularOffer = z.object({
  kind: z.literal("REGULAR"),
  ...meta,
  ...common,
  /** Only when the user gave pricing (a FROM_YOU purchasing item); otherwise null and the page asks for it. Never invented. */
  pricing_model: z.string().trim().max(300).nullable().default(null),
});
export type RegularOffer = z.infer<typeof RegularOffer>;

export const Offer = z.discriminatedUnion("kind", [NoBrainerOfferA, NoBrainerOfferB, RegularOffer]);
export type Offer = z.infer<typeof Offer>;

/** Badge text per kind (the page shows these). */
export const OFFER_BADGE: Record<OfferKind, string> = {
  NO_BRAINER_A: "Outcome-Focused",
  NO_BRAINER_B: "Reduced-Risk / Value-Stacked",
  REGULAR: "Standard Offer",
};

// ---------------------------------------------------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------------------------------------------------

/** POST /api/offers/generate (admin). `kinds` absent or empty = all three; one kind = regenerate that offer only (the other two are untouched). */
export const GenerateOffersInput = z.object({
  /** Defaults to the current (latest complete) ICP version. */
  icp_version: z.number().int().min(1).optional(),
  kinds: z.array(OfferKind).max(3).optional(),
});
export type GenerateOffersInput = z.infer<typeof GenerateOffersInput>;

export const GenerateOffersResponse = z.object({
  icp_version: z.number().int().min(1),
  /** All three offers of the ICP version after the call. */
  offers: z.array(Offer).length(3),
  warnings: z.array(z.string()).default([]),
});
export type GenerateOffersResponse = z.infer<typeof GenerateOffersResponse>;

/** 202 in development, when the AI step waits in the file queue (CR-004). Production answers 201 directly. */
export const GenerateOffersPending = z.object({ status: z.literal("waiting_for_ai"), task_id: z.string().uuid(), message: z.string() });
export type GenerateOffersPending = z.infer<typeof GenerateOffersPending>;

/** GET /api/offers/generate/[taskId] */
export const OffersTaskStatus = z.union([
  GenerateOffersPending.extend({ last_error: z.string().optional() }),
  GenerateOffersResponse.extend({ status: z.literal("done") }),
  z.object({ status: z.literal("failed"), error: z.object({ code: z.string(), message: z.string() }) }),
]);
export type OffersTaskStatus = z.infer<typeof OffersTaskStatus>;

/**
 * GET /api/offers: the offers of the current ICP version (or of an older one when none exist for the current one yet), and the selection.
 * `stale` is true when the offers were made from an older ICP version than the current complete one.
 */
export const OffersState = z.object({
  current_icp_version: z.number().int().min(1).nullable(),
  icp_version: z.number().int().min(1).nullable(),
  offers: z.array(Offer),
  /** The first selected offer (kept for older callers). */
  selected_offer_id: z.string().nullable(),
  /** Every selected offer: one or two. Empty when none. */
  selected_offer_ids: z.array(z.string()).max(2).optional(),
  stale: z.boolean(),
  /** How many saved offers of the shown version could not be read (format changed). The page tells the owner to make the offers again. */
  unreadable: z.number().int().min(0).optional(),
  /** CR-012 decision 15 (Offers choice D1): offer drafts used in the last 24 hours out of OFFER_GENERATIONS_PER_DAY. */
  drafts: UsageLast24Hours.optional(),
});
export type OffersState = z.infer<typeof OffersState>;

/** PUT /api/offers/[id] (admin). Only the fields sent change. The same safety rules run again; an unsafe edit is refused with a plain reason. */
export const EditOfferInput = z
  .object({
    name: common.name.optional(),
    headline: common.headline.optional(),
    description: common.description.optional(),
    customer_benefits: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
    deliverables: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
    limitations: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
    cta: common.cta.optional(),
    why_compelling: z.string().trim().max(400).optional(),
    promise: z.string().trim().min(1).max(400).optional(),
    timeframe: z.string().trim().max(100).optional(),
    /** The owner removes an item once the specific is filled in. */
    to_confirm: z.array(z.string().trim().min(1).max(200)).max(6).optional(),
    value_stack: z.array(z.string().trim().min(1).max(200)).min(1).max(8).optional(),
    pricing_model: z.string().trim().max(300).nullable().optional(),
    /** The label and the approval flag are never sent: the server sets them. */
    risk_reversal: z
      .object({
        type: RiskReversalType.optional(),
        description: z.string().trim().min(10).max(400).optional(),
        conditions: z.array(z.string().trim().min(10).max(250)).min(1).max(6).optional(),
      })
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Send at least one field to change" });
export type EditOfferInput = z.infer<typeof EditOfferInput>;

/** POST /api/offers/select (admin). `confirm` must be true: the page asks the user first. */
export const MAX_SELECTED_OFFERS = 2;
/**
 * The owner may select ONE or TWO offers (owner request 2026-11-30). Send `offer_ids` (the whole selection, 1 or 2 ids) or, as before, a single
 * `offer_id`. The selection is always sent as a whole: it replaces the earlier one.
 */
export const SelectOfferInput = z
  .object({ offer_id: z.string().min(1).optional(), offer_ids: z.array(z.string().min(1)).min(1).max(MAX_SELECTED_OFFERS).optional(), confirm: z.literal(true) })
  .refine((v) => (v.offer_id === undefined) !== (v.offer_ids === undefined), { message: "Send offer_ids (one or two offers)", path: ["offer_ids"] });
export type SelectOfferInput = z.infer<typeof SelectOfferInput>;

export const SELECT_CONFIRMATION = "Your selected offer will be used to guide your lead generation and outreach messaging.";

/**
 * GET /api/offers/selected: what lead discovery (M4b) and later drafting (M5) receive. 409 CONFLICT "Choose an offer first" when none is
 * selected for the current ICP version. Verified and From you items keep their labels.
 */
export const LeadGenContext = z.object({
  icp_version: z.number().int().min(1),
  /** The first selected offer (kept for older callers). */
  offer: Offer,
  /** Every selected offer, the first one first (one or two). */
  offers: z.array(Offer).min(1).max(2).optional(),
  criteria: IcpInput,
  qualification: z.array(QualificationItem).max(100),
  profile: IcpProfile,
});
export type LeadGenContext = z.infer<typeof LeadGenContext>;

/** Offers made per organization per rolling 24 hours (cost guard, reserved before the AI is asked, like the ICP). */
export const OFFER_GENERATIONS_PER_DAY = 10;
