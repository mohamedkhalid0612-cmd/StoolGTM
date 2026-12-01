/**
 * Mock offers routes (CR-007, M4d), following lib/contracts/offers.ts: GET /api/offers, POST /api/offers/generate, PUT /api/offers/:id,
 * POST /api/offers/select, GET /api/offers/selected. The real rules (guarantee safety, number rule, grounding) live in lib/ai and lib/server
 * (WS-AI, WS-BE); this mock only imitates their SHAPE so the page can be built and shown: label and approval flag are always set by the
 * "server", pricing is only ever a From you purchasing item, and an unsafe edit is refused with a plain reason.
 */
import { delay, http, HttpResponse } from "msw";
import { isIcpComplete, missingBeforeProgress, type IcpItem, type IcpVersion } from "@/lib/contracts/icp";
import {
  EditOfferInput,
  GUARANTEE_LABEL,
  GenerateOffersInput,
  OFFER_KINDS,
  SelectOfferInput,
  type Offer,
  type OfferBasis,
  type OfferKind,
} from "@/lib/contracts/offers";
import { analyse, fixtureFor } from "./icp";
import { saveMockDb, type MockDb } from "./state";

type Fail = (status: number, code: never, message: string, fields?: Record<string, string>) => Response;

const UNSAFE = /\b(revenue|sales|income|profit|roi|leads?|bookings?|rankings?|page one|#1|double|unlimited|no matter what|whatever it takes)\b|\b\d+x\b/i;
export const UNSAFE_REASON = "This promises a result you cannot control, such as revenue or rankings. Offer a deliverable or a refund window instead.";

const currentVersion = (db: MockDb): IcpVersion | null => [...db.icpVersions].sort((a, b) => b.version - a.version).find(isIcpComplete) ?? null;
const hasProblems = (v: IcpVersion) => (v.profile?.pain_points.length ?? 0) + (v.profile?.desired_outcomes.length ?? 0) > 0;

function basis(section: OfferBasis["section"], items: IcpItem[] | undefined): OfferBasis[] {
  return (items ?? []).slice(0, 1).map((i) => ({ section, text: i.text }));
}

/** Three fixture offers built from the ICP's own items (never invented numbers; pricing only from a From you purchasing item). */
export function buildOffers(icp: IcpVersion, run: number, now = new Date().toISOString(), kinds: readonly OfferKind[] = OFFER_KINDS): Offer[] {
  const p = icp.profile;
  const v = run % 2;
  const pain = p?.pain_points[0]?.text ?? "the customer's main problem";
  const outcome = p?.desired_outcomes[0]?.text ?? "the result they want";
  const what = p?.offering[0]?.text ?? "your service";
  const who = icp.criteria.industries[0] ?? "your customers";
  const price = p?.purchasing.find((i) => i.label === "FROM_YOU")?.text ?? null;
  const common = (kind: OfferKind) => ({ id: `offer_${icp.version}_${kind}_${run}`, icp_version: icp.version, status: "DRAFT" as const, created_at: now, updated_at: now });
  const basedOn = [...basis("pain_points", p?.pain_points), ...basis("desired_outcomes", p?.desired_outcomes), ...basis("offering", p?.offering)];
  const all: Record<OfferKind, Offer> = {
    NO_BRAINER_A: {
      kind: "NO_BRAINER_A",
      ...common("NO_BRAINER_A"),
      name: v ? "Fix the problem first" : "Start with the problem",
      headline: v ? `Fix "${pain}" with ${what.toLowerCase()}` : `${what}, built around "${pain}"`,
      description: `A focused first project for ${who.toLowerCase()} companies that want ${outcome.toLowerCase()}.`,
      promise: `We deliver the agreed ${what.toLowerCase()} so you can work towards ${outcome.toLowerCase()}.`,
      timeframe: "Within four weeks of the kick-off (to confirm)",
      customer_benefits: [`Addresses ${pain.toLowerCase()}`, "One clear owner on our side", "A plan you approve before work starts"],
      deliverables: [what, "A written brief you approve", "A hand-over session"],
      limitations: ["Works best when you can give feedback within two working days", "Does not cover work outside the agreed brief"],
      to_confirm: ["Add your price", "Add the delivery dates"],
      cta: "Book a 30-minute call to agree the brief.",
      why_compelling: "It starts from the problem your customers already have, and you approve the brief before anything is built.",
      based_on: basedOn,
      risk_reversal: {
        type: "REVISIONS",
        description: "We revise the work until it matches the agreed brief, within 30 days of delivery.",
        conditions: ["You approve the written brief before work starts", "Feedback is given within five working days of each delivery"],
        requires_approval: true,
        label: GUARANTEE_LABEL,
      },
    },
    NO_BRAINER_B: {
      kind: "NO_BRAINER_B",
      ...common("NO_BRAINER_B"),
      name: v ? "Paid pilot, credited" : "Free audit first",
      headline: v ? "A small paid pilot, credited to the full price" : `Start with a free review of your ${what.toLowerCase()}`,
      description: "A low-commitment way to begin: you see our work before committing to the full engagement.",
      value_stack: [v ? "Paid pilot of one agreed deliverable" : "Free review of where you are today", "Written recommendations", "Clear scope for the full engagement"],
      customer_benefits: ["Low commitment to start", "See how we work before you decide"],
      deliverables: ["Review or pilot as agreed", "A short report"],
      limitations: ["Only one pilot or audit per customer"],
      to_confirm: ["Add your price", "Add the delivery dates"],
      cta: "Ask for your free review.",
      based_on: [...basis("offering", p?.offering), ...basis("objections", p?.objections)],
      risk_reversal: {
        type: v ? "PAID_PILOT_CREDIT" : "FREE_AUDIT",
        description: v ? "The pilot fee is credited toward the full price if you continue within 30 days." : "The audit is free and carries no obligation to continue.",
        conditions: ["Applies to the first engagement only", "You share the access we need within five working days"],
        requires_approval: true,
        label: GUARANTEE_LABEL,
      },
    },
    REGULAR: {
      kind: "REGULAR",
      ...common("REGULAR"),
      name: "Standard engagement",
      headline: `${what} on a steady, agreed plan`,
      description: `The standard way to work with us: an agreed scope, regular check-ins and clear hand-overs for ${who.toLowerCase()} companies.`,
      customer_benefits: ["Predictable scope and schedule", "Regular progress updates"],
      deliverables: [what, "Monthly progress review"],
      limitations: ["Scope changes are agreed in writing"],
      to_confirm: ["Add your price", "Add the delivery dates"],
      cta: "Request a proposal.",
      why_compelling: "A realistic, sustainable offer without special conditions.",
      based_on: basis("offering", p?.offering),
      pricing_model: price,
    },
  };
  return kinds.map((k) => all[k]);
}

/** Seeds a complete rich ICP for the Offers page. `m4d-offers` also saves the three offers; `m4d-stale` saves them for an older version and adds a newer one. */
export function seedM4d(db: MockDb, seed: string): void {
  const f = fixtureFor("brightpath.example");
  const make = (n: number): IcpVersion => ({ id: `icp_${n}`, version: n, criteria: seed === "m4d-noniche" ? f.criteria : seed === "m4d-nosize" ? { ...f.criteria, niche: "Logistics", employees_min: undefined, employees_max: undefined } : { ...f.criteria, niche: "Logistics" }, source: "website", evidence: f.evidence, complete: true, profile: f.profile, analysis: analyse(f), created_by: db.user.email, created_at: "2026-11-24T09:00:00.000Z" });
  db.icpVersions = [make(1)];
  if (seed === "m4d-offers" || seed === "m4d-stale") db.offers = buildOffers(db.icpVersions[0], 0);
  if (seed === "m4d-stale") db.icpVersions.push(make(2));
}

export function offersHandlers(db: MockDb, guard: (adminOnly: boolean) => Response | null, fail: Fail) {
  const latestOffers = () => {
    const cur = currentVersion(db);
    const versions = [...new Set(db.offers.map((o) => o.icp_version))].sort((a, b) => b - a);
    const useVersion = cur && versions.includes(cur.version) ? cur.version : (versions[0] ?? null);
    const offers = db.offers.filter((o) => o.icp_version === useVersion);
    return { cur, useVersion, offers };
  };

  return [
    http.get("*/api/offers", () => {
      const denied = guard(false);
      if (denied) return denied;
      const { cur, useVersion, offers } = latestOffers();
      return HttpResponse.json({
        current_icp_version: cur?.version ?? null,
        icp_version: useVersion,
        offers,
        selected_offer_id: useVersion === null ? null : (db.offerSelections[useVersion]?.[0] ?? null),
        selected_offer_ids: useVersion === null ? [] : (db.offerSelections[useVersion] ?? []),
        stale: useVersion !== null && cur !== null && useVersion !== cur.version,
      });
    }),
    http.post("*/api/offers/generate", async ({ request }) => {
      const denied = guard(true);
      if (denied) return denied;
      const parsed = GenerateOffersInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED" as never, "Check the request.");
      const cur = currentVersion(db);
      if (!cur) return fail(409, "CONFLICT" as never, "Finish your ICP first: it needs a customer industry and a country.");
      if (missingBeforeProgress(cur.criteria)) return fail(409, "CONFLICT" as never, missingBeforeProgress(cur.criteria)!);
      if (process.env.NODE_ENV !== "test") await delay(900);
      db.offerRuns += 1;
      const kinds = parsed.data.kinds && parsed.data.kinds.length > 0 ? parsed.data.kinds : OFFER_KINDS;
      const fresh = buildOffers(cur, db.offerRuns, undefined, kinds);
      const have = db.offers.filter((o) => o.icp_version === cur.version);
      const keep = kinds.length === 3 ? [] : have.filter((o) => !kinds.includes(o.kind));
      db.offers = db.offers.filter((o) => o.icp_version !== cur.version).concat(keep, fresh);
      // A selection only stays valid while the offer it names still exists.
      const sel = (db.offerSelections[cur.version] ?? []).filter((id) => db.offers.some((o) => o.id === id));
      if (sel.length === 0) delete db.offerSelections[cur.version];
      else db.offerSelections[cur.version] = sel;
      saveMockDb();
      const offers = db.offers.filter((o) => o.icp_version === cur.version);
      const warnings = hasProblems(cur) ? [] : ["Your ICP has no stated customer problems, so these offers are built from what you sell. Add problems to your ICP for sharper offers."];
      return HttpResponse.json({ icp_version: cur.version, offers, warnings }, { status: 201 });
    }),
    http.put("*/api/offers/:id", async ({ request, params }) => {
      const denied = guard(true);
      if (denied) return denied;
      const offer = db.offers.find((o) => o.id === params.id);
      if (!offer) return fail(404, "NOT_FOUND" as never, "We could not find that.");
      const parsed = EditOfferInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const i of parsed.error.issues) fields[i.path.join(".") || "form"] ??= i.message;
        return fail(400, "VALIDATION_FAILED" as never, "Check the highlighted fields.", fields);
      }
      const { risk_reversal, ...rest } = parsed.data;
      const texts = Object.entries({ ...rest, ...(risk_reversal ?? {}) }).flatMap(([k, val]) => (k === "type" ? [] : Array.isArray(val) ? val.map((x) => [k, String(x)] as const) : typeof val === "string" ? [[k, val] as const] : []));
      const bad = texts.find(([, t]) => UNSAFE.test(t));
      if (bad) return fail(400, "VALIDATION_FAILED" as never, UNSAFE_REASON, { [risk_reversal && bad[0] in risk_reversal ? `risk_reversal.${bad[0]}` : bad[0]]: UNSAFE_REASON });
      const next = { ...offer, ...rest, status: "EDITED" as const, updated_at: new Date().toISOString() } as Offer;
      if (next.kind !== "REGULAR" && risk_reversal) next.risk_reversal = { ...next.risk_reversal, ...risk_reversal, requires_approval: true, label: GUARANTEE_LABEL };
      db.offers = db.offers.map((o) => (o.id === offer.id ? next : o));
      saveMockDb();
      return HttpResponse.json(next);
    }),
    http.post("*/api/offers/select", async ({ request }) => {
      const denied = guard(true);
      if (denied) return denied;
      const parsed = SelectOfferInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED" as never, "Confirm your choice first.");
      const ids = [...new Set(parsed.data.offer_ids ?? (parsed.data.offer_id ? [parsed.data.offer_id] : []))];
      const chosen = ids.map((id) => db.offers.find((o) => o.id === id));
      const cur = currentVersion(db);
      if (chosen.some((o) => !o)) return fail(404, "NOT_FOUND" as never, "We could not find that.");
      if (!cur || chosen.some((o) => o!.icp_version !== cur.version)) return fail(409, "CONFLICT" as never, "These offers were made for an earlier version of your ICP. Make offers for the current ICP first.");
      db.offerSelections[cur.version] = ids;
      saveMockDb();
      return HttpResponse.json({ selected_offer_id: ids[0], selected_offer_ids: ids, icp_version: cur.version });
    }),
    http.get("*/api/offers/selected", () => {
      const denied = guard(false);
      if (denied) return denied;
      const cur = currentVersion(db);
      const offer = cur ? db.offers.find((o) => o.id === db.offerSelections[cur.version]?.[0]) : undefined;
      if (cur && missingBeforeProgress(cur.criteria)) return fail(409, "CONFLICT" as never, missingBeforeProgress(cur.criteria)!);
      if (!cur || !offer || !cur.profile || !cur.analysis) return fail(409, "CONFLICT" as never, "Choose an offer first");
      return HttpResponse.json({ icp_version: cur.version, offer, criteria: cur.criteria, qualification: cur.analysis.qualification, profile: cur.profile });
    }),
  ];
}
