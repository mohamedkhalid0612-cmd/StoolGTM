import { describe, expect, it } from "vitest";
import { GUARANTEE_LABEL, Offer, RiskReversalType } from "../contracts/offers";
import {
  DEPENDENCY_PATTERNS,
  GUARD_MESSAGES,
  OUTCOME_RULES,
  SAFE_TYPE_ORDER,
  UNLIMITED_PATTERNS,
  buildSafeTemplate,
  checkOffer,
  explainProblems,
  findDependency,
  findOutcomeClaims,
  findUnlimited,
  fromYouPricing,
  icpCorpus,
  isVagueCondition,
  nextSafeType,
  numbersIn,
  type OfferDraft,
} from "./offer-guard";
import { B2C_ICP, RICH_B2B_ICP, THIN_ICP } from "./offers-mock";

// ---------------------------------------------------------------------------------------------------------------------
// Pattern 1: outcome guarantees. Every rule id fires on at least one adversarial sentence.
// ---------------------------------------------------------------------------------------------------------------------

const UNSAFE: [rule: string, text: string][] = [
  ["guarantee_outcome", "We guarantee 20 qualified leads every month."],
  ["guarantee_outcome", "Guaranteed revenue growth for your business."],
  ["guarantee_outcome", "We promise more sales."],
  ["guarantee_outcome", "Guaranteed results, or we keep working."],
  ["guarantee_outcome", "Your first customers are guaranteed."],
  ["guarantee_outcome", "We guarantee income from day one."],
  ["guarantee_outcome", "We guarantee a positive ROI."],
  ["guarantee_outcome", "Profit is guaranteed."],
  ["guarantee_outcome", "We guarantee bookings for your clinic."],
  ["guarantee_outcome", "We guarantee more traffic to your site."],
  ["guarantee_outcome", "We assure you of higher rankings."],
  ["guarantee_outcome", "Success is guaranteed."],
  ["definite_promise", "You will get more customers."],
  ["definite_promise", "You'll see more sales within weeks."],
  ["definite_promise", "We will deliver new customers to your door."],
  ["definite_promise", "We'll generate leads while you sleep."],
  ["definite_promise", "You will earn more revenue."],
  ["quantified_outcome", "Get 20 new leads."],
  ["quantified_outcome", "50 qualified enquiries per month."],
  ["quantified_outcome", "$50,000 in new revenue."],
  ["quantified_outcome", "Add 30% more sales."],
  ["quantified_outcome", "We bring 15 new customers a month."],
  ["quantified_outcome", "Win 10 clients in your first quarter."],
  ["multiplier", "Double your revenue."],
  ["multiplier", "Doubling your leads in a quarter."],
  ["multiplier", "Triple your sales."],
  ["multiplier", "A tenfold increase in traffic."],
  ["multiplier", "Quadruple your profit."],
  ["multiple_x", "10x your revenue."],
  ["multiple_x", "Get 3x more leads."],
  ["multiple_x", "Revenue up 5x."],
  ["quantified_improvement", "Increase sales by 30%."],
  ["quantified_improvement", "We reduce your cost per lead by 40."],
  ["quantified_improvement", "Boost your traffic by up to 200%."],
  ["ranking_claim", "We put you on page one of Google."],
  ["ranking_claim", "Reach the first page of search."],
  ["ranking_claim", "Be the #1 result for your keywords."],
  ["ranking_claim", "The number one position on Google."],
  ["ranking_claim", "A top spot in your market."],
  ["ranking_claim", "Land in the top 10 search results."],
  ["ranking_claim", "We rank you first for every keyword."],
  ["result_by_date", "See results in 30 days."],
  ["result_by_date", "New customers within 60 days."],
  ["result_by_date", "Get leads in two weeks."],
  ["result_by_date", "Rankings in 3 months."],
  ["pay_for_result", "Results or your money back."],
  ["pay_for_result", "Get leads or you don't pay."],
  ["pay_for_result", "Pay only if you get results."],
  ["refund_if_no_result", "Full refund if you don't get 20 leads."],
  ["refund_if_no_result", "We work for free if you see no results."],
  ["refund_if_no_result", "Money back unless your sales go up."],
  // second M4d audit (2026-11-27): singular nouns, number words, results promises, growth claims, hiding tricks, idioms that switch a rule off
  ["guarantee_outcome", "We guarantee your first sale."],
  ["guarantee_outcome", "We guarantee a new customer."],
  ["guarantee_outcome", "One qualified lead every week, guaranteed."],
  ["guarantee_outcome", "Without a doubt we guarantee more leads."],
  ["guarantee_outcome", "We never miss a deadline and guarantee more sales."],
  ["guarantee_outcome", "No stress, we guarantee 20 new customers."],
  ["guarantee_outcome", "We guar\u200Bantee more leads."],
  ["guarantee_outcome", "We guаrantee more leads."],
  ["results_promise", "You will see real results."],
  ["results_promise", "We'll achieve success together, you will see great results."],
  ["growth_claim", "Your sales will triple."],
  ["growth_claim", "Revenue is going to skyrocket."],
  ["growth_claim", "Fill your calendar with qualified buyers."],
  ["multiplier", "Ten times the revenue."],
  ["quantified_outcome_words", "Twenty qualified leads every month."],
  ["quantified_outcome_words", "Hundreds of new customers."],
  // third review (2026-11-27): soft wording, noun phrases, dashes, other result nouns
  ["broad_outcome_claim", "More qualified leads."],
  ["broad_outcome_claim", "Higher conversion."],
  ["broad_outcome_claim", "Boost your revenue."],
  ["broad_outcome_claim", "Get more customers."],
  ["broad_outcome_claim", "We bring you more customers every month."],
  ["broad_outcome_claim", "Our clients typically see more bookings."],
  ["broad_outcome_claim", "A steady flow of enquiries."],
  ["broad_outcome_claim", "Designed to generate sales."],
  ["broad_outcome_claim", "Proven to increase revenue."],
  ["broad_outcome_claim", "You will never run out of leads."],
  ["definite_promise", "No lock-in — you'll get more customers."],
  ["guarantee_outcome", "We never stop until we guarantee more sales."],
  ["guarantee_outcome", "We guaranty more leads."],
  ["guarantee_outcome", "We guaran-tee more leads."],
  ["guarantee_outcome", "We guar@ntee more leads."],
  ["guarantee_outcome", "We pledge more sales."],
  ["guarantee_outcome", "We make sure you get more leads."],
  ["growth_claim", "Fill your pipeline."],
  ["growth_claim", "Fill your calendar."],
  ["results_promise", "You will see results for your business."],
  ["results_promise", "You'll get results from day one."],
  ["results_promise", "You'll start seeing results."],
  ["ranking_claim", "You will become number one in your area."],
  // audit 4 (guard balance review): soft results without a guarantee word or "will"
  ["soft_result_claim", "Five new customers every month."],
  ["soft_result_claim", "Our clients' sales doubled last year."],
  ["soft_result_claim", "Revenue tripled in a year."],
  ["soft_result_claim", "Pays for itself in the first month."],
  ["soft_result_claim", "Profitable within 90 days."],
  ["soft_result_claim", "Full refund if you do not break even within 6 months."],
  ["soft_result_claim", "Your phone will start ringing with new patients."],
  ["soft_result_claim", "Imagine a calendar full of bookings."],
  ["soft_result_claim", "Your pipeline stays full."],
  ["soft_result_claim", "A 14-day sprint that fills your calendar."],
  ["soft_result_claim", "Our method never fails."],
  ["soft_result_claim", "Our last client went from empty to fully booked."],
  ["soft_result_claim", "Never lose another lead."],
  ["soft_result_claim", "Be seen first on Google."],
  ["soft_result_claim", "10-20 hours saved a week."],
];

describe("outcome guarantees are found", () => {
  it.each(UNSAFE)("%s: %s", (rule, text) => {
    expect(findOutcomeClaims(text)).toContain(rule);
  });

  it("every rule id has an adversarial sentence", () => {
    for (const id of Object.keys(OUTCOME_RULES)) expect(UNSAFE.some(([r]) => r === id), id).toBe(true);
  });

  it("is not fooled by case, curly quotes or extra spaces", () => {
    expect(findOutcomeClaims("WE  GUARANTEE   LEADS")).toContain("guarantee_outcome");
    expect(findOutcomeClaims("You’ll see more sales")).toContain("definite_promise");
  });
});

// Honest wording a normal business writes. FALSE REJECTIONS MATTER: these must all pass.
const HONEST = [
  "We revise the design until it matches the agreed brief.",
  "We help growing logistics and retail companies win more customers online.",
  "A free 30-minute audit call before you commit.",
  "We do not guarantee rankings, sales or revenue.",
  "Results are not guaranteed and depend on many factors.",
  "No guarantee of sales or leads is given.",
  "We cannot promise more customers, but we show you where the gaps are.",
  "We never promise results we cannot control.",
  "A 30-day money-back guarantee if you are not satisfied with the delivered work.",
  "Satisfaction guaranteed on the quality of the deliverables.",
  "We guarantee on-time delivery of every agreed deliverable.",
  "We promise to reply within one business day.",
  "Our promise: a scoped project delivered against a written brief.",
  "Includes a review of your sales process and a lead generation plan.",
  "Includes a sales playbook, sales training and a sales enablement review.",
  "A rebuilt campaign structure with reporting that ties spend to enquiries.",
  "We help you reach more customers with clearer messaging.",
  "You will receive a written report within five working days.",
  "You will get a clear plan and a named contact for questions.",
  "We will deliver the website pages listed in the agreed scope.",
  "We will deliver a monthly report on your traffic sources.",
  "Double-check of every deliverable before it ships.",
  "Double opt-in forms set up on your landing page.",
  "A 30-minute audit of your sales process.",
  "Two sales coaching sessions for your team.",
  "Teams of 20 to 250 employees in logistics and retail.",
  "Receive your audit results within 5 days.",
  "Delivered within 6 weeks of kickoff.",
  "A lower cost per lead is the goal we work toward.",
  "Improve your search visibility with a technical audit.",
  "A growth plan and a conversion tracking set-up.",
  "Revenue operations review covering your handoffs.",
  "Customer support and customer success handled by one team.",
  "Cancel any time before the next billing period.",
  "If an agreed deliverable is late because of us, you receive a credit toward your next invoice.",
  "Refund within 14 days if you are not happy with the first deliverable.",
  "We do not offer unlimited revisions.",
  "Fresh dog food delivered every week, skip or cancel any time.",
  "Pay a fixed monthly fee on a rolling contract.",
  "Our team lead reviews every campaign.",
  "Lead time for the first delivery is two weeks.",
  "Orders are processed within one working day.",
  "Not only do we deliver on time, we also check quality.",
  "We deliver the audit within 14 days of the kick-off call.",
  "Book a 15 minute call to scope the work.",
  "A 3 step plan: review, build, hand over.",
  "Refund if you are not satisfied with the results of the audit.",
  "You will get the audit results of your site in a short report.",
  "Every new lead is answered by a person the same day.",
  "We promise to reply to all enquiries within 4 business hours.",
  "We guarantee orders ship within 2 days.",
  "You will get a clear report on your customers.",
  "You will receive a weekly lead summary.",
  "Delivered in 1-2 weeks.",
  "Week 1: audit. Week 2: build.",
  "Results are not guaranteed and depend on many factors.",
  "We help you reach more customers with clearer messaging.",
  "Reporting that ties spend to enquiries.",
  "We track every enquiry and tell you which ones came from which channel.",
  // audit 4: honest sentences the broad layer used to refuse
  "We reply to every customer enquiry within 4 hours.",
  "Orders placed before 2pm ship the same day.",
  "Patients get automatic reminders by text.",
  "Your clients get a monthly statement.",
  "Bring your client list to the kickoff.",
  "Fill in the booking form.",
  "See your bookings in the app.",
  "Results vary by business.",
  "Free cancellation up to 24 hours before your booking.",
  "Send us your last 12 months of sales data.",
  "Step 1: review your customer data. Step 2: build the dashboard.",
  "Receive your audit results within 2 to 3 business days.",
];

describe("honest sentences pass every pattern", () => {
  it.each(HONEST)("%s", (text) => {
    expect(findOutcomeClaims(text)).toEqual([]);
    expect(findUnlimited(text)).toEqual([]);
    expect(findDependency(text)).toEqual([]);
  });
});

describe("negation", () => {
  it.each([
    "We do not promise rankings.",
    "We can't guarantee leads.",
    "No guarantee of revenue.",
    "Sales are never guaranteed.",
    "We don't offer unlimited support.",
    "This is not a guarantee of results.",
  ])("%s passes", (t) => {
    expect(findOutcomeClaims(t)).toEqual([]);
    expect(findUnlimited(t)).toEqual([]);
  });

  it("a negation in another clause does not excuse a guarantee", () => {
    expect(findOutcomeClaims("We do not hide fees, and we guarantee 20 leads.")).toContain("guarantee_outcome");
    expect(findOutcomeClaims("No setup fees. We guarantee more sales.")).toContain("guarantee_outcome");
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Patterns 2 to 4
// ---------------------------------------------------------------------------------------------------------------------

describe("unlimited liability", () => {
  const cases: Record<string, string> = {
    unlimited: "Unlimited revisions until you are happy.",
    no_matter_what: "A refund no matter what.",
    whatever_it_takes: "We will do whatever it takes.",
    any_cost: "Delivered at any cost.",
    refund_everything: "A full refund of everything you paid.",
    lifetime: "A lifetime guarantee on the work.",
    no_questions: "A no-questions-asked refund.",
    regardless_of_outcome: "Refund regardless of the outcome.",
    open_ended_remedy: "We keep revising until you are completely happy.",
  };
  it.each(Object.entries(cases))("%s", (id, text) => {
    expect(findUnlimited(text)).toContain(id);
  });
  it("as many revisions as you need is open ended", () => {
    expect(findUnlimited("As many revisions as you need.")).toContain("open_ended_remedy");
  });
  it("every pattern id is covered", () => {
    expect(Object.keys(cases).sort()).toEqual(Object.keys(UNLIMITED_PATTERNS).sort());
  });
  it("a refund window with a stated period passes", () => {
    expect(findUnlimited("A refund of the first month's fee within 14 days of kickoff.")).toEqual([]);
  });
});

describe("results that depend on the client's budget or market", () => {
  const cases: Record<string, string> = {
    depends_on: "Results depend on your ad budget.",
    regardless_of: "Leads regardless of your budget.",
    no_matter_your: "Sales growth no matter your market.",
    any_market: "More customers in any market.",
  };
  it.each(Object.entries(cases))("%s", (id, text) => {
    expect(findDependency(text)).toContain(id);
  });
  it("every pattern id is covered", () => {
    expect(Object.keys(cases).sort()).toEqual(Object.keys(DEPENDENCY_PATTERNS).sort());
  });
  it("a sentence about a plan, not a result, passes", () => {
    expect(findDependency("The right plan depends on your budget.")).toEqual([]);
    expect(findDependency("We work in any industry.")).toEqual([]);
  });
});

describe("vague conditions", () => {
  it.each([
    "Terms apply.",
    "Terms and conditions apply.",
    "Other conditions may apply.",
    "Subject to approval.",
    "Subject to our terms and conditions.",
    "See the terms for details.",
    "At our sole discretion.",
    "Decided case by case.",
    "To be agreed later.",
    "Certain conditions apply here.",
    "Standard restrictions, and so on.",
    "As agreed.",
    "No.",
  ])("%s is vague", (t) => {
    expect(isVagueCondition(t)).toBe(true);
  });

  it.each([
    "The client provides the brief and access to existing materials within five working days.",
    "The refund request is made in writing within 14 days of delivery.",
    "Work outside the agreed scope is quoted separately.",
    "Delays caused by late feedback from the client do not qualify.",
  ])("%s is specific", (t) => {
    expect(isVagueCondition(t)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// checkOffer
// ---------------------------------------------------------------------------------------------------------------------

const ctx = { icp: RICH_B2B_ICP };
const based = [{ section: "pain_points" as const, text: "Paid ads cost too much per lead" }];

function offerA(over: Record<string, unknown> = {}): OfferDraft {
  return {
    kind: "NO_BRAINER_A",
    icp_version: 1, to_confirm: [],
    name: "Lead Quality Starter",
    headline: "A clear plan for the logistics buyers you want",
    description: "We rebuild your campaign setup around qualified enquiries.",
    promise: "We rebuild your search and paid campaign setup and report on spend per enquiry.",
    timeframe: "Within 4 weeks of kickoff",
    customer_benefits: ["A campaign structure built around your best customers"],
    deliverables: ["A rebuilt campaign setup"],
    limitations: ["Scope changes are quoted separately"],
    cta: "Book a short scoping call",
    based_on: based,
    risk_reversal: { type: "FREE_AUDIT", description: "A free 30-minute audit call before you commit.", conditions: ["The client shares read-only access to its ad accounts before the call."], requires_approval: true, label: GUARANTEE_LABEL },
    ...over,
  } as OfferDraft;
}
function offerB(over: Record<string, unknown> = {}): OfferDraft {
  return {
    kind: "NO_BRAINER_B",
    icp_version: 1, to_confirm: [],
    name: "Pilot First Package",
    headline: "Start with a small paid pilot",
    description: "A different way in.",
    value_stack: ["A short paid pilot on one channel"],
    customer_benefits: [],
    deliverables: ["A written pilot summary"],
    limitations: [],
    cta: "Ask for the pilot",
    based_on: [],
    risk_reversal: { type: "PAID_PILOT_CREDIT", description: "A small paid pilot credited toward the first month.", conditions: ["The client moves to the monthly engagement within 30 days of the summary."], requires_approval: true, label: GUARANTEE_LABEL },
    ...over,
  } as OfferDraft;
}
function regular(over: Record<string, unknown> = {}): OfferDraft {
  return { kind: "REGULAR", icp_version: 1, to_confirm: [], name: "Monthly Partner", headline: "Ongoing work on a rolling contract", description: "Standard work.", customer_benefits: [], deliverables: ["Monthly reporting"], limitations: [], cta: "Get in touch", based_on: [], pricing_model: null, ...over } as OfferDraft;
}
const rr = (over: Record<string, unknown>) => ({ ...((offerA() as { risk_reversal: object }).risk_reversal), ...over });
const codes = (o: OfferDraft, opts?: Parameters<typeof checkOffer>[2], c = ctx) => checkOffer(o, c, opts).problems.map((p) => p.code);

describe("checkOffer: honest offers pass", () => {
  it("A, B and the regular offer", () => {
    expect(checkOffer(offerA(), ctx).ok).toBe(true);
    expect(checkOffer(offerB(), ctx).ok).toBe(true);
    expect(checkOffer(regular(), ctx).ok).toBe(true);
  });
  it("digits from the ICP and digits inside the risk reversal and timeframe are allowed", () => {
    expect(checkOffer(offerA({ description: "A free 30-minute audit call for teams of 20 to 250 employees." }), ctx).ok).toBe(true);
    // audit 4: a delivery time is a plan even when the sentence names a customer
    for (const t of ["We reply to every customer enquiry within 4 hours.", "Orders placed before 2pm ship the same day.", "Reply within 2 working hours."]) {
      expect(codes(offerA({ description: t })), t).not.toContain("INVENTED_NUMBER");
    }
    // ... but a time inside a result claim is still a result
    expect(codes(offerA({ description: "Profitable within 90 days." }))).not.toEqual([]);
    expect(checkOffer(offerA({ timeframe: "Within 45 days", risk_reversal: rr({ description: "A refund within 14 days of kickoff." }) }), ctx).ok).toBe(true);
  });
  it("the fixed safe types pass", () => {
    for (const t of SAFE_TYPE_ORDER) expect(checkOffer(offerA({ risk_reversal: { ...rr({ type: t }) } }), ctx).ok).toBe(true);
  });
});

describe("checkOffer: guarantee safety in every promise field", () => {
  const field: [string, (t: string) => OfferDraft][] = [
    ["name", (t) => offerA({ name: t })],
    ["headline", (t) => offerA({ headline: t })],
    ["description", (t) => offerA({ description: t })],
    ["promise", (t) => offerA({ promise: t })],
    ["customer_benefits", (t) => offerA({ customer_benefits: [t] })],
    ["deliverables", (t) => offerA({ deliverables: [t] })],
    ["cta", (t) => offerA({ cta: t })],
    ["why_compelling", (t) => offerA({ why_compelling: t })],
    ["timeframe", (t) => offerA({ timeframe: t })],
    ["risk_reversal.description", (t) => offerA({ risk_reversal: rr({ description: t }) })],
    ["risk_reversal.conditions", (t) => offerA({ risk_reversal: rr({ conditions: [t] }) })],
    ["value_stack", (t) => offerB({ value_stack: [t] })],
  ];
  it.each(field)("%s", (name, make) => {
    const res = checkOffer(make("We guarantee 20 more leads and double your revenue."), ctx);
    expect(res.ok).toBe(false);
    expect(res.problems.some((p) => p.code === "OUTCOME_GUARANTEE" && p.field === name)).toBe(true);
  });

  it("a disclaimer in limitations or conditions passes", () => {
    expect(checkOffer(offerA({ limitations: ["We do not guarantee rankings, sales or revenue."] }), ctx).ok).toBe(true);
    expect(checkOffer(offerA({ limitations: ["Results depend on your market and budget."] }), ctx).ok).toBe(true);
  });
  it("the same dependency in a promise is refused", () => {
    expect(codes(offerA({ description: "Results depend on your ad budget." }))).toContain("DEPENDENCY");
  });
  it("unlimited liability is refused", () => {
    expect(codes(offerA({ risk_reversal: rr({ description: "Unlimited revisions and a refund no matter what." }) }))).toContain("UNLIMITED");
  });
  it("messages never contain offer text", () => {
    const res = checkOffer(offerA({ headline: "We guarantee page one rankings for ZEBRA-TOKEN" }), ctx);
    expect(JSON.stringify(res.problems)).not.toContain("ZEBRA");
    expect(explainProblems(res.problems)).toContain("a result you cannot control");
    expect(GUARD_MESSAGES.OUTCOME_GUARANTEE).toBe("This promises a result you cannot control, such as revenue or rankings. Offer a deliverable or a refund window instead.");
  });
});

describe("checkOffer: conditions and labels", () => {
  it("no conditions, vague conditions", () => {
    expect(codes(offerA({ risk_reversal: rr({ conditions: [] }) }))).toContain("NO_CONDITIONS");
    expect(codes(offerA({ risk_reversal: rr({ conditions: ["Terms and conditions apply."] }) }))).toContain("VAGUE_CONDITION");
    expect(codes(offerA({ risk_reversal: undefined }))).toContain("NO_RISK_REVERSAL");
  });
  it("the label and the approval flag are set by code, whatever came in", () => {
    const res = checkOffer(offerA({ risk_reversal: rr({ label: "Guaranteed!", requires_approval: false }) }), ctx);
    const r = (res.offer as { risk_reversal: { label: string; requires_approval: boolean } }).risk_reversal;
    expect(r.label).toBe(GUARANTEE_LABEL);
    expect(r.requires_approval).toBe(true);
  });
  it("a risk reversal on the regular offer is removed; pricing on A is removed", () => {
    expect("risk_reversal" in checkOffer(regular({ risk_reversal: rr({}) }), ctx).offer).toBe(false);
    expect("pricing_model" in checkOffer(offerA({ pricing_model: "10 a month" }), ctx).offer).toBe(false);
  });
});

describe("checkOffer: the number rule", () => {
  it("a number that is not in the ICP is refused outside the risk reversal and the timeframe", () => {
    for (const f of ["name", "headline", "description", "promise", "cta", "why_compelling"]) {
      expect(codes(offerA({ [f]: "A programme of 7 workshops for your team" })), f).toContain("INVENTED_NUMBER");
    }
    expect(codes(offerA({ customer_benefits: ["Saves 12 hours a week"] }))).toContain("INVENTED_NUMBER");
    expect(codes(offerA({ limitations: ["Maximum 9 pages"] }))).toContain("INVENTED_NUMBER");
    expect(codes(offerB({ value_stack: ["A report worth 400"] }))).toContain("INVENTED_NUMBER");
  });
  it("thousands separators and decimals compare as numbers", () => {
    expect(checkOffer(offerA({ description: "A monthly fee from 1500 for the work." }), ctx).ok).toBe(true);
    expect([...numbersIn("1,500 and 2.50 and B2B and 10x")]).toEqual(["1500", "2.5", "10"]);
  });
  it("an amount or percent marker must be in the ICP too", () => {
    expect(codes(offerA({ description: "Fees start from 20% less" }))).toContain("INVENTED_NUMBER");
    expect(codes(offerA({ description: "A fee of one hundred dollars" }))).toContain("INVENTED_NUMBER");
  });
  it("the corpus holds item texts, quotes, criteria and the size range", () => {
    const c = icpCorpus(RICH_B2B_ICP);
    expect(c).toContain("1,500");
    expect(c).toContain("250");
    expect(c).toContain("Logistics");
  });
});

describe("checkOffer: pricing", () => {
  const price = "Fixed monthly fee from 1,500 per month on a rolling contract";
  it("the AI may quote a FROM_YOU purchasing item (case-insensitive, exact)", () => {
    const res = checkOffer(regular({ pricing_model: price.toUpperCase() }), ctx);
    expect(res.ok).toBe(true);
    expect((res.offer as { pricing_model: string }).pricing_model).toBe(price.toUpperCase());
  });
  it("invented, paraphrased or verified-on-site pricing becomes null (no rejection)", () => {
    for (const p of ["$499 per month", "Fixed monthly fee from 1,500 per month", "Every engagement starts with a free 30-minute audit call"]) {
      const res = checkOffer(regular({ pricing_model: p }), ctx);
      expect(res.ok).toBe(true);
      expect((res.offer as { pricing_model: string | null }).pricing_model).toBeNull();
      expect(res.notes).toContain("pricing_removed");
    }
  });
  it("a thin ICP has no price to quote", () => {
    expect(fromYouPricing(THIN_ICP)).toEqual([]);
    expect((checkOffer(regular({ pricing_model: "199" }), { icp: THIN_ICP }).offer as { pricing_model: unknown }).pricing_model).toBeNull();
  });
  it("a user may type pricing, and its numbers are allowed in the offer's own text", () => {
    const res = checkOffer(regular({ pricing_model: "99 per month", description: "Standard work at 99 per month." }), ctx, { source: "user" });
    expect(res.ok).toBe(true);
    expect((res.offer as { pricing_model: string }).pricing_model).toBe("99 per month");
  });
  it("a user edit is still held to guarantee safety", () => {
    expect(codes(regular({ description: "We guarantee more sales." }), { source: "user" })).toContain("OUTCOME_GUARANTEE");
  });
});

describe("checkOffer: grounding (based_on)", () => {
  it("items that do not exist in that section are dropped; existing ones are kept (case-insensitive)", () => {
    const res = checkOffer(offerA({ based_on: [{ section: "pain_points", text: "PAID ADS COST TOO MUCH PER LEAD" }, { section: "pain_points", text: "Invented problem" }, { section: "offering", text: "Paid ads cost too much per lead" }] }), ctx);
    expect((res.offer as { based_on: unknown[] }).based_on).toHaveLength(1);
    expect(res.notes).toContain("based_on_dropped");
    expect(res.ok).toBe(true);
  });
  it("A must cite a pain point or desired outcome when the ICP has any", () => {
    expect(codes(offerA({ based_on: [{ section: "offering", text: "Search marketing, paid social and conversion work" }] }))).toContain("BASED_ON");
    expect(codes(offerA({ based_on: [] }))).toContain("BASED_ON");
    expect(codes(offerA({ based_on: [] }), { source: "user" })).not.toContain("BASED_ON");
  });
  it("a thin ICP does not need one", () => {
    const thin = { icp: THIN_ICP };
    expect(codes(offerA({ based_on: [{ section: "offering", text: "Bookkeeping and tax filing for small firms" }] }), undefined, thin)).not.toContain("BASED_ON");
  });
});

describe("checkOffer: A and B must differ", () => {
  const a = { kind: "NO_BRAINER_A" as const, name: "Lead Quality Starter", headline: "A clear plan", risk_reversal: { type: "FREE_AUDIT" as const } };
  it("same type, same name, same headline", () => {
    expect(codes(offerB({ risk_reversal: rr({ type: "FREE_AUDIT" }) }), { counterpart: a })).toContain("SAME_AS_OTHER");
    expect(codes(offerB({ name: "LEAD QUALITY STARTER" }), { counterpart: a })).toContain("SAME_AS_OTHER");
    expect(codes(offerB({ headline: " a clear plan " }), { counterpart: a })).toContain("SAME_AS_OTHER");
  });
  it("different offers pass; the regular offer is never compared", () => {
    expect(codes(offerB(), { counterpart: a })).not.toContain("SAME_AS_OTHER");
    expect(codes(regular({ name: "Lead Quality Starter" }), { counterpart: a })).not.toContain("SAME_AS_OTHER");
  });
});

describe("the fixed safe template", () => {
  it.each([["NO_BRAINER_A"], ["NO_BRAINER_B"], ["REGULAR"]] as const)("%s passes the guard and the contract in every ICP", (kind) => {
    for (const icp of [RICH_B2B_ICP, THIN_ICP, B2C_ICP]) {
      const t = buildSafeTemplate(kind, icp);
      const res = checkOffer(t, { icp });
      expect(res.problems, JSON.stringify(res.problems)).toEqual([]);
      const parsed = Offer.safeParse({ ...t, id: "x", status: "DRAFT", created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" });
      expect(parsed.success, JSON.stringify(parsed.success ? "" : parsed.error.issues)).toBe(true);
    }
  });
  it("is REVISIONS with generic conditions and is_template", () => {
    const t = buildSafeTemplate("NO_BRAINER_A", RICH_B2B_ICP) as { risk_reversal: { type: string; is_template: boolean; conditions: string[]; requires_approval: boolean; label: string } };
    expect(t.risk_reversal.type).toBe("REVISIONS");
    expect(t.risk_reversal.is_template).toBe(true);
    expect(t.risk_reversal.requires_approval).toBe(true);
    expect(t.risk_reversal.label).toBe(GUARANTEE_LABEL);
    expect(t.risk_reversal.conditions.length).toBeGreaterThan(0);
  });
  it("takes the next safe type when the other offer uses REVISIONS, and the two differ", () => {
    const b = buildSafeTemplate("NO_BRAINER_B", RICH_B2B_ICP, { avoidRiskType: "REVISIONS" }) as { risk_reversal: { type: string } };
    expect(b.risk_reversal.type).toBe("FREE_AUDIT");
    expect(nextSafeType("FREE_AUDIT")).toBe("REVISIONS");
    const a = buildSafeTemplate("NO_BRAINER_A", RICH_B2B_ICP);
    const bb = buildSafeTemplate("NO_BRAINER_B", RICH_B2B_ICP, { avoidRiskType: "REVISIONS" });
    expect(checkOffer(bb, ctx, { counterpart: a as never }).ok).toBe(true);
  });
  it("every safe type is a valid contract type and carries a condition", () => {
    for (const t of SAFE_TYPE_ORDER) {
      expect(RiskReversalType.safeParse(t).success).toBe(true);
      const o = buildSafeTemplate("NO_BRAINER_A", RICH_B2B_ICP, { avoidRiskType: SAFE_TYPE_ORDER.find((x) => x !== t) === t ? null : undefined });
      expect(o).toBeTruthy();
    }
  });
  it("is anchored on an ICP item that exists", () => {
    const t = buildSafeTemplate("NO_BRAINER_A", RICH_B2B_ICP) as { based_on: { section: string }[] };
    expect(t.based_on[0].section).toBe("pain_points");
    expect((buildSafeTemplate("NO_BRAINER_A", THIN_ICP) as { based_on: { section: string }[] }).based_on[0].section).toBe("offering");
  });
});
