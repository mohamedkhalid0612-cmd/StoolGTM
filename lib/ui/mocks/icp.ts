/**
 * Mock ICP routes for the deeper ICP (CR-007, M4c): GET /api/icp (current and draft), POST /api/icp (save or edit, old body still works),
 * POST /api/icp/generate (whole ICP, or only the requested sections). VERIFIED-ONLY: fixture items carry quotes; user text is From you.
 * Pick the fixture by website address: a name containing "thin" gives an incomplete draft, "b2c" a consumer business, anything else a rich B2B site.
 * The analysis (confidence, missing, qualification, validation) follows the kickoff formulas; the real one lives in lib/domain (WS-BE).
 */
import { delay, http, HttpResponse } from "msw";
import {
  GenerateIcpInput,
  IcpInput,
  IcpSection,
  SaveIcpInput,
  isIcpComplete,
  type BusinessInfo,
  type IcpAnalysis,
  type IcpEvidence,
  type IcpItem,
  type IcpProfile,
  type IcpVersion,
} from "@/lib/contracts/icp";
import { SECTION_ORDER, sectionsFor, splitLines } from "@/lib/ui/icp-sections";
import { saveMockDb, type MockDb } from "./state";

type Criteria = IcpVersion["criteria"];
interface Fresh {
  criteria: Criteria;
  profile: IcpProfile;
  evidence: IcpEvidence[];
}

const SITE = "https://brightpath.example";
const v = (text: string, snippet: string, path = "/"): IcpItem => ({ text, label: "VERIFIED_ON_SITE", snippet, source_url: `${SITE}${path}` });
const emptyProfile = (): IcpProfile => ({ offering: [], customer_type: null, pain_points: [], desired_outcomes: [], buying_triggers: [], decision_roles: [], objections: [], purchasing: [] });
const ev = (field: IcpEvidence["field"], value: string, snippet: string, path: string, extra: Partial<IcpEvidence> = {}): IcpEvidence => ({ field, basis: "stated", value, snippet, source_url: `${SITE}${path}`, ...extra });

/** The three fixtures the acceptance suites also use: a rich B2B site, a thin site (a draft), and a consumer site. */
export function fixtureFor(website: string | undefined): Fresh {
  const w = (website ?? "").toLowerCase();
  if (w.includes("thin")) {
    return {
      criteria: { industries: [], countries: [], signals: [], exclusions: [], freshness_months: 12 },
      profile: { ...emptyProfile(), offering: [v("Websites and online advertising", "We build websites and run online advertising.", "/services")] },
      evidence: [],
    };
  }
  if (w.includes("b2c")) {
    return {
      criteria: { industries: ["Home fitness"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12 },
      profile: {
        ...emptyProfile(),
        offering: [v("Online personal training plans", "Personal training plans delivered to your phone.", "/plans")],
        customer_type: { value: "B2C", label: "VERIFIED_ON_SITE", snippet: "Made for people who want to get fit at home.", source_url: `${SITE}/` },
        pain_points: [v("No time to get to a gym", "No time for the gym? Train at home in 20 minutes.", "/")],
        desired_outcomes: [v("Get fit at home", "Made for people who want to get fit at home.", "/")],
      },
      evidence: [ev("industries", "Home fitness", "Made for people who want to get fit at home.", "/", { mentions: 3, pages: 2, candidates: 1 }), ev("countries", "GB", "Delivered across the UK.", "/delivery", { mentions: 2, pages: 1, candidates: 1 })],
    };
  }
  const snippetIndustry = "We help growing logistics and retail companies win more customers online.";
  return {
    criteria: { industries: ["Logistics", "Retail", "Freight firms"], countries: ["GB", "IE"], employees_min: 20, employees_max: 250, signals: ["expansion"], exclusions: ["Gambling", "Tobacco"], freshness_months: 12 },
    profile: {
      offering: [v("Website design and build", "We design and build fast websites.", "/services"), v("Search and online advertising", "We run search and online advertising for our clients.", "/services")],
      customer_type: { value: "B2B", label: "VERIFIED_ON_SITE", snippet: "We work with businesses, not consumers.", source_url: `${SITE}/about` },
      pain_points: [v("Too few enquiries from the website", "Most of our clients come to us because the website brings in too few enquiries.", "/")],
      desired_outcomes: [v("More qualified customers online", snippetIndustry)],
      buying_triggers: [v("A new warehouse or depot opening", "Opening a new depot? We launch the local site in two weeks.", "/clients")],
      decision_roles: [v("Operations director", "We usually work with the operations director or the owner.", "/about")],
      objections: [],
      purchasing: [v("Fixed monthly fee, three-month start", "Our plans have a fixed monthly fee and a three-month start.", "/pricing")],
    },
    evidence: [
      ev("industries", "Logistics", snippetIndustry, "/", { mentions: 5, pages: 3, candidates: 4 }),
      ev("industries", "Retail", snippetIndustry, "/", { mentions: 3, pages: 2, candidates: 4 }),
      ev("industries", "Freight firms", "Our clients include regional freight firms and online retailers.", "/clients", { mentions: 2, pages: 1, candidates: 4 }),
      ev("countries", "GB", "serving companies across the UK and Ireland", "/about", { mentions: 4, pages: 3, candidates: 2 }),
      ev("countries", "IE", "serving companies across the UK and Ireland", "/about", { mentions: 2, pages: 2, candidates: 2 }),
      ev("employees", "20 to 250", "small and mid-sized businesses with 20 to 250 employees", "/services"),
      ev("signals", "expansion", snippetIndustry, "/"),
      ev("exclusions", "Gambling", "We do not work with gambling or tobacco companies.", "/clients"),
      ev("exclusions", "Tobacco", "We do not work with gambling or tobacco companies.", "/clients"),
    ],
  };
}

/** Each non-empty line of a field becomes one From you item for its section (WS-BE owns the real mapping table). */
export function applyBusinessInfo(f: Fresh, info: BusinessInfo | undefined): Fresh {
  if (!info) return f;
  const out: Fresh = { criteria: { ...f.criteria }, profile: { ...f.profile }, evidence: [...f.evidence] };
  const mine = (t: string): IcpItem => ({ text: t.slice(0, 300), label: "FROM_YOU" });
  const add = (list: IcpItem[], raw: string | undefined, max: number) => {
    const have = new Set(list.map((i) => i.text.toLowerCase()));
    const extra = splitLines(raw ?? "").filter((t) => !have.has(t.toLowerCase())).map(mine);
    return [...list, ...extra].slice(0, max);
  };
  out.profile.offering = add(out.profile.offering, [info.offering, info.value_proposition, info.differentiator].filter(Boolean).join("\n"), 10);
  out.profile.pain_points = add(out.profile.pain_points, info.customer_problems, 6);
  const customers = splitLines(info.best_customers ?? "").filter((t) => !out.criteria.industries.some((x) => x.toLowerCase() === t.toLowerCase()));
  out.criteria.industries = [...out.criteria.industries, ...customers].slice(0, 20);
  return out;
}

const QUESTIONS: Record<IcpSection, string> = {
  offering: "What do you sell? Name your main products or services.",
  customer_type: "Do you sell to businesses, to consumers, or both?",
  industries: "Which industries are your customers in?",
  countries: "Which countries are your customers in?",
  employees: "How many employees do your customer companies usually have?",
  signals: "Do you look for expansion or hiring signals?",
  exclusions: "Is there any kind of company you do not serve?",
  pain_points: "What problems do your customers have before they buy?",
  desired_outcomes: "What result do your customers want?",
  buying_triggers: "What event makes a customer start looking for you?",
  decision_roles: "Which job roles decide to buy? Roles only, not names.",
  objections: "What reasons do customers give for hesitating?",
  purchasing: "How do customers buy: steps, timing, who holds the budget?",
};
const CRITICAL: IcpSection[] = ["industries", "countries", "offering"];

function counts(version: Pick<IcpVersion, "criteria" | "profile" | "evidence">) {
  const c = version.criteria;
  const p = version.profile ?? emptyProfile();
  const stated = (field: IcpEvidence["field"], value?: string) => version.evidence.some((e) => e.field === field && e.basis === "stated" && !!e.snippet && (value === undefined || e.value === undefined || e.value.toLowerCase() === value.toLowerCase()));
  const items: Record<IcpSection, { verified: number; mine: number }> = {} as never;
  const tally = (labels: boolean[]) => ({ verified: labels.filter(Boolean).length, mine: labels.filter((x) => !x).length });
  items.industries = tally(c.industries.map((x) => stated("industries", x)));
  items.countries = tally(c.countries.map((x) => stated("countries", x)));
  items.exclusions = tally(c.exclusions.map((x) => stated("exclusions", x)));
  items.signals = tally(c.signals.map((x) => stated("signals", x)));
  items.employees = c.employees_min !== undefined ? tally([stated("employees")]) : { verified: 0, mine: 0 };
  items.customer_type = p.customer_type ? tally([p.customer_type.label === "VERIFIED_ON_SITE"]) : { verified: 0, mine: 0 };
  for (const s of ["offering", "pain_points", "desired_outcomes", "buying_triggers", "decision_roles", "objections", "purchasing"] as const) items[s] = tally(p[s].map((i) => i.label === "VERIFIED_ON_SITE"));
  return items;
}

/** The kickoff formula, with its inputs: score = round(100 * (0.5 * filledCritical/3 + 0.3 * filledOther/10 + 0.2 * verifiedShare)). */
export function analyse(version: Pick<IcpVersion, "criteria" | "profile" | "evidence">): IcpAnalysis {
  const c = version.criteria;
  const t = counts(version);
  const applicable = sectionsFor({ ...version, id: "x", version: 1, source: "manual", created_by: null, created_at: "2026-01-01T00:00:00.000Z" });
  const filled = (s: IcpSection) => t[s].verified + t[s].mine > 0;
  const filledCritical = CRITICAL.filter(filled).length;
  const filledOther = SECTION_ORDER.filter((s) => !CRITICAL.includes(s) && filled(s)).length;
  const itemsVerified = SECTION_ORDER.reduce((n, s) => n + t[s].verified, 0);
  const itemsMine = SECTION_ORDER.reduce((n, s) => n + t[s].mine, 0);
  const share = itemsVerified + itemsMine === 0 ? 0 : itemsVerified / (itemsVerified + itemsMine);
  const score = Math.round(100 * (0.5 * (filledCritical / 3) + 0.3 * (filledOther / 10) + 0.2 * share));
  const level = score >= 75 ? "HIGH" : score >= 45 ? "MEDIUM" : "LOW";
  const verifiedSections = SECTION_ORDER.filter((s) => t[s].verified > 0 && t[s].mine === 0).length;
  const fromYouSections = SECTION_ORDER.filter((s) => t[s].mine > 0).length;
  const missing = applicable
    .filter((s) => !filled(s))
    .map((s) => ({ section: s, critical: CRITICAL.includes(s), question: QUESTIONS[s] }));

  const qualification: IcpAnalysis["qualification"] = [];
  if (c.industries.length) qualification.push({ kind: "must_have", from: "industries", criterion: "C1_industry", text: `Industry matches one of: ${c.industries.join(", ")}.` });
  if (c.countries.length) qualification.push({ kind: "must_have", from: "countries", criterion: "COUNTRY", text: `Country is one of: ${c.countries.join(", ")}.` });
  if (c.employees_min !== undefined) qualification.push({ kind: "good_to_have", from: "employees", criterion: "C2_size", text: `Between ${c.employees_min} and ${c.employees_max} employees.` });
  if (c.signals.includes("expansion")) qualification.push({ kind: "good_to_have", from: "signals", criterion: "C3_expansion", text: "Shows signs of expansion on its own website." });
  if (c.signals.includes("hiring")) qualification.push({ kind: "good_to_have", from: "signals", criterion: "C4_hiring", text: "Has open roles on its own website." });
  for (const x of c.exclusions) qualification.push({ kind: "disqualifying", from: "exclusions", criterion: "EXCLUSION", text: `Is a ${x.toLowerCase()} company.` });

  const ids = new Set(missing.map((m) => m.section));
  const validation: IcpAnalysis["validation"] = [];
  if (ids.size > 0) validation.push({ id: "customer_interviews", text: "Talk to three to five of your best customers and ask what problem made them buy. Add what you learn here." });
  if (ids.has("pain_points") || ids.has("buying_triggers")) validation.push({ id: "sales_call_review", text: "Listen to your last five sales calls and write down the reasons people gave for buying or for waiting." });
  if (ids.has("employees") || ids.has("industries")) validation.push({ id: "crm_review", text: "Look at your customer list and count which industries and company sizes appear most often." });
  if (itemsMine > itemsVerified) validation.push({ id: "won_deals", text: "Review your last ten won deals and check that each one fits this profile." });
  validation.push({ id: "survey", text: "Send a short survey to your customers: why did they choose you, and what almost stopped them?" });

  return {
    qualification,
    missing,
    validation: validation.slice(0, 12),
    confidence: {
      level,
      score,
      explanation: `${filledCritical} of 3 key sections are filled, ${filledOther} of 10 other sections are filled, and ${Math.round(share * 100)}% of the items are verified on your website.`,
      inputs: {
        sections_total: applicable.length,
        sections_verified: verifiedSections,
        sections_from_you: fromYouSections,
        sections_missing: missing.length,
        items_verified: itemsVerified,
        items_from_you: itemsMine,
      },
    },
  };
}

/** Server-side labelling on save: an item whose text is unchanged keeps its label and quote; a new or changed item becomes From you. */
function relabel(next: IcpProfile, base: IcpProfile | undefined): IcpProfile {
  const out: IcpProfile = { ...emptyProfile(), ...next };
  for (const s of ["offering", "pain_points", "desired_outcomes", "buying_triggers", "decision_roles", "objections", "purchasing"] as const) {
    const old = new Map((base?.[s] ?? []).map((i) => [i.text.toLowerCase(), i]));
    out[s] = next[s].map((i) => {
      const kept = old.get(i.text.toLowerCase());
      return kept ? kept : { text: i.text, label: "FROM_YOU" };
    });
  }
  const t = next.customer_type;
  out.customer_type = t ? (base?.customer_type?.value === t.value ? base.customer_type : { value: t.value, label: "FROM_YOU" }) : null;
  return out;
}

export function icpHandlers(db: MockDb, guard: (adminOnly: boolean) => Response | null, fail: (status: number, code: never, message: string, fields?: Record<string, string>) => Response, fieldsFrom: (issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>) => Record<string, string>) {
  const push = (f: Fresh, source: IcpVersion["source"]): IcpVersion => {
    const complete = f.criteria.industries.length > 0 && f.criteria.countries.length > 0;
    const n = db.icpVersions.reduce((m, x) => Math.max(m, x.version), 0) + 1;
    const version: IcpVersion = { id: `icp_${n}`, version: n, criteria: f.criteria, source, evidence: f.evidence, complete, profile: f.profile, analysis: analyse(f), created_by: db.user.email, created_at: new Date().toISOString() };
    db.icpVersions.push(version);
    saveMockDb();
    return version;
  };
  const byNumber = (n?: number) => db.icpVersions.find((x) => x.version === n);

  return [
    http.get("*/api/icp", () => {
      const denied = guard(false);
      if (denied) return denied;
      const versions = [...db.icpVersions].sort((a, b) => b.version - a.version);
      const current = versions.find(isIcpComplete) ?? null;
      const newest = versions[0];
      const draft = newest && !isIcpComplete(newest) ? newest : null;
      return HttpResponse.json({ current, draft, versions });
    }),
    http.post("*/api/icp/generate", async ({ request }) => {
      const denied = guard(true);
      if (denied) return denied;
      const parsed = GenerateIcpInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED" as never, "Check the highlighted fields.", fieldsFrom(parsed.error.issues));
      const { website_url, business_info, sections, base_version } = parsed.data;
      if (process.env.NODE_ENV !== "test") await delay(900);
      let fresh = applyBusinessInfo(fixtureFor(website_url ?? "brightpath.example"), business_info);
      const base = byNumber(base_version);
      if (sections && sections.length > 0 && base) {
        // Only the requested sections come from the fresh reading; everything else, including From you edits, is copied from the base version.
        const merged: Fresh = { criteria: { ...base.criteria }, profile: { ...emptyProfile(), ...(base.profile ?? {}) }, evidence: [...base.evidence] };
        const keepEvidence = (field: IcpEvidence["field"]) => {
          merged.evidence = merged.evidence.filter((e) => e.field !== field).concat(fresh.evidence.filter((e) => e.field === field));
        };
        for (const s of sections) {
          if (s === "industries") {
            merged.criteria.industries = fresh.criteria.industries;
            keepEvidence("industries");
          } else if (s === "countries") {
            merged.criteria.countries = fresh.criteria.countries;
            keepEvidence("countries");
          } else if (s === "exclusions") {
            merged.criteria.exclusions = fresh.criteria.exclusions;
            keepEvidence("exclusions");
          } else if (s === "signals") {
            merged.criteria.signals = fresh.criteria.signals;
            keepEvidence("signals");
          } else if (s === "employees") {
            delete merged.criteria.employees_min;
            delete merged.criteria.employees_max;
            if (fresh.criteria.employees_min !== undefined) {
              merged.criteria.employees_min = fresh.criteria.employees_min;
              merged.criteria.employees_max = fresh.criteria.employees_max;
            }
            keepEvidence("employees");
          } else if (s === "customer_type") merged.profile.customer_type = fresh.profile.customer_type;
          else (merged.profile as Record<string, unknown>)[s] = fresh.profile[s];
        }
        fresh = merged;
      }
      const icp = push(fresh, "website");
      return HttpResponse.json({ icp, pages_read: 4, warnings: icp.complete ? [] : ["Your website did not say which customers or countries you serve. Answer the questions below to finish your ICP."] }, { status: 201 });
    }),
    http.post("*/api/icp", async ({ request }) => {
      const denied = guard(true);
      if (denied) return denied;
      const body = await request.json().catch(() => undefined);
      const isNew = typeof body === "object" && body !== null && "criteria" in body;
      if (!isNew) {
        // The old body (an IcpInput) still works.
        const old = IcpInput.safeParse(body);
        if (!old.success) return fail(400, "VALIDATION_FAILED" as never, "Check the highlighted fields.", fieldsFrom(old.error.issues));
        return HttpResponse.json(push({ criteria: old.data, profile: emptyProfile(), evidence: [] }, "manual"), { status: 201 });
      }
      const parsed = SaveIcpInput.safeParse(body);
      if (!parsed.success) return fail(400, "VALIDATION_FAILED" as never, "Check the highlighted fields.", fieldsFrom(parsed.error.issues));
      const base = byNumber(parsed.data.base_version);
      // Criteria values keep their quote only while their text is unchanged; a changed or new value has no evidence entry, so it is From you.
      const kept = (base?.evidence ?? []).filter((e) => {
        const c = parsed.data.criteria;
        if (e.field === "employees") return base?.criteria.employees_min === c.employees_min && base?.criteria.employees_max === c.employees_max;
        const list = e.field === "industries" ? c.industries : e.field === "countries" ? c.countries : e.field === "signals" ? c.signals : c.exclusions;
        return (list as string[]).some((x) => x.toLowerCase() === (e.value ?? "").toLowerCase());
      });
      const profile = relabel(parsed.data.profile ?? emptyProfile(), base?.profile);
      return HttpResponse.json(push({ criteria: parsed.data.criteria, profile, evidence: kept }, "manual"), { status: 201 });
    }),
  ];
}
