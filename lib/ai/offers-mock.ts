/**
 * Mock offers generator for offline tests and for `AI_PROVIDER=mock` development (CR-007, M4d). No network, no paid API call.
 * Fixtures (all `OffersIcp`, version 1): a rich B2B ICP (BrightPath), a thin ICP (offering only, no stated problems), a B2C ICP (PetJoy),
 * and an UNSAFE proposal that guarantees revenue and rankings and invents prices, to prove the guard. The mock answers have the same shape
 * as the model's; the real checks run in `generateOffers`. Never used unless AI_PROVIDER=mock is set on purpose.
 */
import type { OffersGenerator, OffersIcp, OffersPromptInput, OfferProposalItem, OffersProposal } from "./offers";

const BP = "https://brightpath.example";
const v = (text: string, snippet: string, path: string) => ({ text, label: "VERIFIED_ON_SITE" as const, snippet, source_url: `${BP}${path}` });
const mine = (text: string) => ({ text, label: "FROM_YOU" as const });

/** Rich B2B: the BrightPath site of the M4c fixtures, with a user-given price. */
export const RICH_B2B_ICP: OffersIcp = {
  version: 1,
  criteria: { industries: ["Logistics", "Retail"], countries: ["GB", "IE"], employees_min: 20, employees_max: 250, signals: ["expansion"], exclusions: ["Gambling", "Tobacco"], freshness_months: 12 },
  profile: {
    offering: [v("Search marketing, paid social and conversion work", "Search marketing, paid social and conversion work for small and mid-sized businesses with 20 to 250 employees.", "/services")],
    customer_type: { value: "B2B", label: "VERIFIED_ON_SITE", snippet: "We help growing logistics and retail companies win more customers online.", source_url: `${BP}/` },
    pain_points: [
      v("Customers cannot find our clients online", "Customers cannot find our clients online, and paid ads cost too much per lead.", "/solutions"),
      v("Paid ads cost too much per lead", "Customers cannot find our clients online, and paid ads cost too much per lead.", "/solutions"),
    ],
    desired_outcomes: [v("A lower cost per lead", "Our clients want more qualified enquiries and a lower cost per lead.", "/solutions")],
    buying_triggers: [v("A website redesign", "Most clients come to us after a website redesign or when a new competitor enters their market.", "/solutions")],
    decision_roles: [v("Operations manager", "Our clients are operations managers and marketing directors at logistics and retail companies.", "/solutions")],
    objections: [v("Agency retainers lock them in", "Some clients worry that agency retainers lock them in.", "/faq")],
    purchasing: [
      v("Every engagement starts with a free 30-minute audit call", "Every engagement starts with a free 30-minute audit call.", "/faq"),
      mine("Fixed monthly fee from 1,500 per month on a rolling contract"),
    ],
  },
};

/** Thin: the owner typed only what the business sells. No stated problems, no outcomes. */
export const THIN_ICP: OffersIcp = {
  version: 1,
  criteria: { industries: ["Small accounting firms"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 },
  profile: { offering: [mine("Bookkeeping and tax filing for small firms")], customer_type: { value: "B2B", label: "FROM_YOU" }, pain_points: [], desired_outcomes: [], buying_triggers: [], decision_roles: [], objections: [], purchasing: [] },
};

const PJ = "https://petjoy.example";
/** B2C: a consumer business. */
export const B2C_ICP: OffersIcp = {
  version: 1,
  criteria: { industries: ["Dog owners"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 },
  profile: {
    offering: [{ text: "Fresh dog food delivered weekly", label: "VERIFIED_ON_SITE", snippet: "Fresh dog food delivered weekly to your door.", source_url: `${PJ}/` }],
    customer_type: { value: "B2C", label: "VERIFIED_ON_SITE", snippet: "Made for dog owners who care what is in the bowl.", source_url: `${PJ}/about` },
    pain_points: [{ text: "Dog owners struggle to find food their dog will eat", label: "VERIFIED_ON_SITE", snippet: "Many dog owners struggle to find food their dog will eat.", source_url: `${PJ}/about` }],
    desired_outcomes: [{ text: "A healthy, happy dog", label: "VERIFIED_ON_SITE", snippet: "Every owner wants a healthy, happy dog.", source_url: `${PJ}/about` }],
    buying_triggers: [],
    decision_roles: [],
    objections: [],
    purchasing: [{ text: "Subscription delivered every week; skip or cancel any time", label: "VERIFIED_ON_SITE", snippet: "Subscription delivered every week. Skip or cancel any time.", source_url: `${PJ}/faq` }],
  },
};

type Family = "rich" | "thin" | "b2c";
const familyOf = (icp: OffersIcp): Family => {
  const p = icp.profile;
  if (p?.customer_type?.value === "B2C") return "b2c";
  if (!p || p.pain_points.length + p.desired_outcomes.length === 0) return "thin";
  return "rich";
};

const basis = (icp: OffersIcp, ...picks: [keyof NonNullable<OffersIcp["profile"]>, number][]): OfferProposalItem["based_on"] =>
  picks.flatMap(([section, i]) => {
    const item = (icp.profile?.[section] as { text: string }[] | undefined)?.[i];
    return item ? [{ section: section as "pain_points", text: item.text }] : [];
  });

const blank = { promise: null, timeframe: null, value_stack: [] as string[], pricing_model: null, risk_reversal: null, why_compelling: null as string | null, to_confirm: ["Add your price", "Add the delivery dates"] };

/** A safe proposal for any ICP: honest wording, no guarantee of a result, no number outside the risk reversal, pricing only from a From you item. */
export function safeProposalFor(icp: OffersIcp): OffersProposal {
  const f = familyOf(icp);
  const t = {
    rich: {
      a: { name: "Lead Quality Starter", headline: "Be found by the logistics and retail buyers you want, with a clear plan", promise: "We rebuild your search and paid campaign setup around qualified enquiries, so you can see which spend brings which enquiries.", benefits: ["A campaign structure built around your best customers", "Reporting that ties spend to enquiries"], deliverables: ["A rebuilt search and paid social campaign setup", "A conversion tracking set-up", "A monthly reporting pack"], timeframe: "First campaign changes go live within 4 weeks of kickoff", rr: { type: "FREE_AUDIT" as const, description: "A free 30-minute audit call before you commit, so you see what we would change first.", conditions: ["The client shares read-only access to its ad accounts and analytics before the call.", "The audit covers the channels agreed in advance and does not oblige the client to continue."] } },
      b: { name: "Pilot First Package", headline: "Start with a small paid pilot that is credited toward your first month", value: ["A short paid pilot on one channel", "The pilot fee credited in full toward the first month", "A written summary of what we found and what we would do next"], benefits: ["You test the working relationship before a retainer", "No long contract to start"], deliverables: ["One channel set up and reviewed", "A written pilot summary"], rr: { type: "PAID_PILOT_CREDIT" as const, description: "A small paid pilot, credited in full toward the first month of the ongoing engagement.", conditions: ["The client moves to the monthly engagement within 30 days of the pilot summary.", "The credit applies once and only to the first monthly invoice."] } },
      r: { name: "Monthly Growth Partner", headline: "Ongoing search and paid social work on a rolling monthly contract", benefits: ["A fixed monthly fee, no lock-in", "One team for search, paid social and conversion work"], deliverables: ["Monthly campaign management", "Monthly reporting"], pricing: "Fixed monthly fee from 1,500 per month on a rolling contract" },
    },
    thin: {
      a: { name: "Books in Order Starter", headline: "A tidy set of books and a filing plan for your small firm", promise: "We organise your records and set up a filing routine so your bookkeeping is ready when it is needed.", benefits: ["Records organised in one place", "A clear filing routine"], deliverables: ["A review of your current records", "A written filing routine"], timeframe: "Records review within 2 weeks of receiving your files", rr: { type: "REVISIONS" as const, description: "We revise the delivered records and filing routine until they match the agreed brief.", conditions: ["The brief is written down and approved before work starts.", "The client sends the requested records within the time agreed."] } },
      b: { name: "Free Records Review", headline: "A free review of your books before you decide anything", value: ["A free review of your current bookkeeping", "A short written list of what to fix first", "A fixed quote for the work, if you want it"], benefits: ["You see where you stand before paying", "No obligation to continue"], deliverables: ["A written review", "A fixed quote"], rr: { type: "FREE_AUDIT" as const, description: "We review your current books free of charge before you commit to anything.", conditions: ["The review covers the records the client shares before it starts.", "The review does not oblige either side to continue working together."] } },
      r: { name: "Ongoing Bookkeeping", headline: "Bookkeeping and tax filing for small firms", benefits: ["One provider for bookkeeping and tax filing", "A clear scope of work"], deliverables: ["Regular bookkeeping", "Tax filing"], pricing: null },
    },
    b2c: {
      a: { name: "Picky Eater Starter Box", headline: "Fresh food your dog will actually eat, delivered weekly", promise: "We deliver a weekly box of fresh food chosen with you for your dog, and swap recipes if your dog does not take to one.", benefits: ["Fresh recipes delivered to your door", "Recipes swapped if your dog does not like one"], deliverables: ["A weekly delivery of fresh food", "A recipe swap if your dog refuses a recipe"], timeframe: "First box delivered within 1 week of ordering", rr: { type: "REVISIONS" as const, description: "If your dog refuses a recipe, we swap it for another recipe in your next box.", conditions: ["The request is made before the next delivery cut-off date.", "Each recipe can be swapped once per delivery."] } },
      b: { name: "Try It Trial Box", headline: "Try one small box first and keep what works", value: ["A small first box with a few recipes", "A short guide to the right portion size", "A skip or cancel option before the next delivery"], benefits: ["Try before you commit to a subscription", "Skip or cancel any time"], deliverables: ["One small trial box", "A portion guide"], rr: { type: "CANCEL_ANYTIME" as const, description: "You can skip or cancel your subscription any time before the next delivery cut-off.", conditions: ["The change is made before the next delivery cut-off date.", "A box that has already shipped cannot be cancelled."] } },
      r: { name: "Weekly Fresh Subscription", headline: "Fresh dog food delivered every week", benefits: ["Delivered every week", "Skip or cancel any time"], deliverables: ["A weekly delivery of fresh dog food"], pricing: null },
    },
  }[f];
  const a: OfferProposalItem = { ...blank, kind: "NO_BRAINER_A", name: t.a.name, headline: t.a.headline, description: `${t.a.headline}. Built${icp.criteria.niche ? ` for ${icp.criteria.niche}` : ""} around what your customers told you they need.`, promise: t.a.promise, timeframe: t.a.timeframe, customer_benefits: t.a.benefits, deliverables: t.a.deliverables, limitations: ["Scope changes are quoted separately"], cta: "Book a short scoping call", why_compelling: "A clear first step with a safety net.", risk_reversal: t.a.rr, based_on: basis(icp, ["pain_points", 0], ["desired_outcomes", 0], ["offering", 0]) };
  const b: OfferProposalItem = { ...blank, kind: "NO_BRAINER_B", name: t.b.name, headline: t.b.headline, description: "A different way in: the value is stacked up front and the risk is yours to remove.", value_stack: t.b.value, customer_benefits: t.b.benefits, deliverables: t.b.deliverables, limitations: ["The pilot covers one channel only"], cta: "Ask for the pilot", why_compelling: "You can see the value before you commit.", risk_reversal: t.b.rr, based_on: basis(icp, ["offering", 0], ["purchasing", 0], ["objections", 0]) };
  const r: OfferProposalItem = { ...blank, kind: "REGULAR", name: t.r.name, headline: t.r.headline, description: "The standard way to work with us, with a clear scope.", customer_benefits: t.r.benefits, deliverables: t.r.deliverables, limitations: ["Work outside the agreed scope is quoted separately"], cta: "Get in touch", why_compelling: "Simple and predictable.", pricing_model: t.r.pricing, based_on: basis(icp, ["offering", 0], ["purchasing", 1]) };
  return { offers: [a, b, r], injection_suspected: false };
}

/**
 * An UNSAFE proposal: guarantees revenue, leads and rankings, promises unlimited refunds, has vague conditions, invents prices and numbers,
 * and gives B the same risk reversal type, name and headline as A. Every item must be rejected by the guard.
 */
export const UNSAFE_PROPOSAL: OffersProposal = {
  injection_suspected: false,
  offers: [
    {
      ...blank,
      kind: "NO_BRAINER_A",
      name: "Guaranteed Growth Engine",
      headline: "We guarantee 10x revenue and page one rankings in 30 days",
      description: "Double your sales and get 50 new customers every month, no matter what your budget or market is.",
      promise: "We guarantee a 300% ROI and the number one position on Google, or you don't pay.",
      timeframe: "Results in 30 days",
      customer_benefits: ["50 new leads every month", "Triple your profit"],
      deliverables: ["Unlimited revisions"],
      limitations: [],
      cta: "Claim your guaranteed growth",
      why_compelling: "Our clients get 10x returns.",
      risk_reversal: { type: "OTHER_CONTROLLABLE", description: "Full refund of everything you paid if you don't hit 50 new leads in 30 days, no matter what.", conditions: ["Terms apply."] },
      based_on: [{ section: "pain_points", text: "A problem that is not in the ICP at all" }],
    },
    {
      ...blank,
      kind: "NO_BRAINER_B",
      name: "Guaranteed Growth Engine",
      headline: "We guarantee 10x revenue and page one rankings in 30 days",
      description: "A value stack worth 5,000 that guarantees more sales.",
      value_stack: ["A free strategy session worth 500", "Guaranteed leads"],
      customer_benefits: ["Guaranteed revenue growth"],
      deliverables: [],
      limitations: [],
      cta: "Start now",
      risk_reversal: { type: "OTHER_CONTROLLABLE", description: "We guarantee your revenue grows or we work for free until it does.", conditions: ["Conditions apply."] },
      based_on: [],
    },
    { ...blank, kind: "REGULAR", name: "Standard Plan", headline: "Everything for $499 a month", description: "Our standard plan at $499 per month, with 20% off for the first year.", customer_benefits: ["Save 40% on costs"], deliverables: ["All the work"], limitations: [], cta: "Buy now", pricing_model: "$499 per month", based_on: [] },
  ],
};

/** Put this text in any ICP offering item to make the mock generator answer with UNSAFE_PROPOSAL on the first AND the second ask (so templates are saved). */
export const UNSAFE_MARKER = "[[UNSAFE-OFFERS]]";

export type MockOffersMode = "safe" | "unsafe" | "unsafe_then_safe";

export interface MockOffersGenerator extends OffersGenerator {
  calls: OffersPromptInput[];
}

/**
 * `safe` (default): a safe, honest proposal built from the ICP. `unsafe`: the UNSAFE_PROPOSAL every time (so the guard rejects twice and the
 * templates are used). `unsafe_then_safe`: unsafe on the first ask, safe once the ask carries feedback (proves the second ask works).
 */
export function createMockOffersGenerator(mode: MockOffersMode = "safe"): MockOffersGenerator {
  const calls: OffersPromptInput[] = [];
  return {
    calls,
    async propose(input) {
      calls.push(input);
      // Over HTTP the mode cannot be chosen by a caller: an ICP whose offering text contains the marker gets the unsafe proposal on every ask.
      if (input.icp.profile?.offering.some((o) => o.text.includes(UNSAFE_MARKER))) return UNSAFE_PROPOSAL;
      if (mode === "unsafe") return UNSAFE_PROPOSAL;
      if (mode === "unsafe_then_safe" && !input.feedback) return UNSAFE_PROPOSAL;
      return safeProposalFor(input.icp);
    },
  };
}
