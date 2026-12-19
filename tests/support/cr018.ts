/**
 * CR-018 phase F1 test kit (WS-BE): the world the Autopilot API tests stand in. Offline: the fake store, the real routes and the real tick called directly, no database, no network, no LinkedIn.
 * It builds on the CR-016 kit (tests/support/cr016.ts: the clock, the organizations, the companion) and adds what the Autopilot needs: the three AI doubles (offers, the writer, the readers),
 * a company that is already researched, the Autopilot switched on, and the LinkedIn companion ready. It lives under tests/ so it counts as test code for the safety scan.
 */
import { expect } from "vitest";
import { POST as postOffersGenerate } from "@/app/api/offers/generate/route";
import { POST as postSelect } from "@/app/api/offers/select/route";
import { isFollowUpJob } from "@/lib/ai/followup";
import {
  GenerateOffersResponse,
  PERSONA_CRITERIA,
  type AutopilotSettingsInput,
  type DraftProposal,
  type Finding,
  type FollowUpJobInput,
} from "@/lib/contracts";
import type { CompanyStatus } from "@/lib/contracts";
import { setDraftAi, type DraftAi } from "@/lib/server/draft-ai";
import type { FakeStore } from "@/lib/server/fake-store";
import { setOffersAi, type OffersAi } from "@/lib/server/offers-ai";
import { standInCheckOffer, standInMockGenerate, standInVerify } from "@/lib/server/offers-testkit";
import { setPersonaAi, type PersonaAi } from "@/lib/server/persona-ai";
import { parsePersonaAnswer } from "@/lib/server/persona-seam";
import type { NewCompany } from "@/lib/server/store";
import { ADMIN, ORG, as, enableCompanion, pairDevice, seedContact, type Companion } from "./cr016";
import type { StoredContact } from "@/lib/server/linkedin-store";

export { ADMIN, ORG };

// ---------------------------------------------------------------------------------------------------------------------
// The readers (the scorer double). Every reader gives all four questions the same rating, so the numbers are easy to read: all 5 is 100, all 4 is 75, all 3 is 50, all 2 is 25.
// ---------------------------------------------------------------------------------------------------------------------

const ROLES = ["Practice Manager", "Clinic Owner", "Finance Director", "Head of Operations", "Lead Hygienist"];
const reader = (role: string, rating: number) => ({
  role,
  role_from: "ICP" as const,
  priority: "Keeping the clinics full and the books tidy",
  concern: "A message that could be sent to anyone",
  ratings: PERSONA_CRITERIA.map((criterion) => ({ criterion, rating })),
  comment: "Specific and easy to answer.",
});
export const answerWith = (ratings: number[]): unknown => ({ personas: ROLES.map((r, i) => reader(r, ratings[i] ?? ratings[0]!)) });
/** Scores 100, 100, 75, 75, 100: overall 90, lowest 75: HIGH. */
export const strong = (): unknown => answerWith([5, 5, 4, 4, 5]);
/** Overall 65, lowest 50: MEDIUM. */
export const medium = (): unknown => answerWith([4, 4, 3, 3, 4]);
/** Overall 20: LOW. */
export const weak = (): unknown => answerWith([2, 2, 2, 1, 2]);

// ---------------------------------------------------------------------------------------------------------------------
// The AI doubles
// ---------------------------------------------------------------------------------------------------------------------

export interface Doubles {
  /** What the writer was asked (first messages and follow-ups, in order). */
  writerCalls: { followUp: boolean; companyName: string }[];
  personaCalls: number;
  /** The next reader answers; an empty list answers `strong`. */
  personaAnswers: (() => unknown)[];
  /** The reader double itself, to put it back after a test took the readers away (`setPersonaAi(null)`). */
  readers: PersonaAi;
}

const offersAi: OffersAi = { async generate(input) { return { offers: standInMockGenerate(input).offers, warnings: [] }; }, verify: standInVerify, check: (offer, icp) => standInCheckOffer(offer, icp) };

/** A first message built from the facts the job offers, so it works for any seeded company. */
function firstMessage(job: { facts: { id: string; snippet: string }[] }): DraftProposal {
  const expansion = job.facts.find((f) => f.snippet.includes("newest clinic"))?.id ?? job.facts[0]!.id;
  const hiring = job.facts.find((f) => f.snippet.includes("open positions"))?.id ?? job.facts[0]!.id;
  return {
    subject: "Your new Leeds clinic",
    segments: [
      { type: "statement", text: "Your newest clinic opened in Leeds in October.", fact_ids: [expansion] },
      { type: "statement", text: "You have 6 open positions across your clinics.", fact_ids: [hiring] },
      { type: "question", text: "Would it help to fill those roles faster?", fact_ids: [] },
    ],
  };
}

/** The honest follow-up: one question about the earlier note, one fact (quoted), the offer in its own words. */
function followUpNote(job: FollowUpJobInput): DraftProposal {
  const hiring = job.facts.find((f) => f.snippet.includes("open positions"))?.id ?? job.facts[0]!.id;
  return {
    subject: "A short follow-up to my earlier note",
    segments: [
      { type: "question", text: "Could you take a quick look at my earlier note?", fact_ids: [] },
      { type: "statement", text: "Your website says: We currently have 6 open positions across our clinics.", fact_ids: [hiring] },
      { type: "sender_statement", text: "See what we would do before you commit.", fact_ids: [] },
      { type: "sender_statement", text: "Book a short call.", fact_ids: [] },
    ],
  };
}

/** Installs the three AI doubles. Call `removeDoubles` in afterEach. */
export function installDoubles(): Doubles {
  const d: Doubles = { writerCalls: [], personaCalls: 0, personaAnswers: [], readers: { async score() { throw new Error("not installed yet"); } } };
  const writer: DraftAi = {
    async generate(job) {
      if (isFollowUpJob(job)) {
        d.writerCalls.push({ followUp: true, companyName: job.company.name });
        return followUpNote(job as FollowUpJobInput);
      }
      d.writerCalls.push({ followUp: false, companyName: job.company.name });
      return firstMessage(job);
    },
  };
  const readers: PersonaAi = {
    async score() {
      d.personaCalls += 1;
      return parsePersonaAnswer((d.personaAnswers.shift() ?? strong)());
    },
  };
  d.readers = readers;
  setOffersAi(offersAi);
  setDraftAi(writer);
  setPersonaAi(readers);
  return d;
}

export function removeDoubles(): void {
  setOffersAi(null);
  setDraftAi(null);
  setPersonaAi(null);
}

// ---------------------------------------------------------------------------------------------------------------------
// The organization's ICP, offer and researched companies
// ---------------------------------------------------------------------------------------------------------------------

export const criteria = { industries: ["Dental clinics"], countries: ["GB"], signals: [], exclusions: [], freshness_months: 12, niche: "Dental clinics", employees_min: 10, employees_max: 200 };
const profile = {
  offering: [{ text: "Bookkeeping for small clinics", label: "FROM_YOU" as const }],
  customer_type: { value: "B2B" as const, label: "FROM_YOU" as const },
  pain_points: [{ text: "Late month-end accounts", label: "FROM_YOU" as const }],
  desired_outcomes: [{ text: "Accounts ready by the 5th", label: "FROM_YOU" as const }],
  buying_triggers: [],
  decision_roles: [{ text: "Practice manager", label: "FROM_YOU" as const }, { text: "Clinic owner", label: "FROM_YOU" as const }],
  objections: [{ text: "We already have an accountant", label: "FROM_YOU" as const }],
  purchasing: [{ text: "From 300 per month", label: "FROM_YOU" as const }],
};

/**
 * CR-018 F2: a complete ICP straight in the store, with these decision roles (the people search takes its job titles from them) and no offer. `roles` empty gives an ICP with no usable role.
 */
export async function seedIcp(store: FakeStore, roles: string[] = ["Practice manager", "Clinic owner"]): Promise<void> {
  const icp = await store.insertIcpVersion(ORG, 1, criteria, ADMIN, { source: "manual", evidence: [], profile: { ...profile, decision_roles: roles.map((text) => ({ text, label: "FROM_YOU" as const })) }, complete: true });
  if (!icp.ok) throw new Error("seed failed");
}

/** A complete ICP with one selected offer, made through the real routes (as the Admin). */
export async function seedIcpAndOffer(store: FakeStore): Promise<void> {
  const icp = await store.insertIcpVersion(ORG, 1, criteria, ADMIN, { source: "manual", evidence: [], profile, complete: true });
  if (!icp.ok) throw new Error("seed failed");
  as(store, ADMIN);
  const gen = GenerateOffersResponse.parse(await (await postOffersGenerate(new Request("http://x/api/x", { method: "POST", body: JSON.stringify({}) }))).json());
  const res = await postSelect(new Request("http://x/api/x", { method: "POST", body: JSON.stringify({ offer_id: gen.offers[1]!.id, confirm: true }) }));
  expect(res.status).toBe(200);
}

const finding = (store: FakeStore, over: Partial<Finding> & { claim: string }): Finding => ({ id: store.id("0f0f0f0f"), label: "VERIFIED_SOURCE", ...over });

/** A company with a finished research run and the standard findings (two citable facts, a guess, a supplied value and a stale one). Straight in the store. */
export async function seedResearched(store: FakeStore, o: { name?: string; country?: string; status?: CompanyStatus; domain?: string; org?: string } = {}): Promise<{ id: string; name: string }> {
  const org = o.org ?? ORG;
  const id = store.id("0a0a0a0a");
  const name = o.name ?? `Marigold Dental ${id.slice(-4)}`;
  const company: NewCompany = {
    id,
    name,
    domain: o.domain ?? `marigold-${id.slice(-4)}.example`,
    companyNumber: null,
    country: o.country ?? "GB",
    employees: null,
    sourceOfRecord: "test",
    collectedOn: "2026-11-01",
    status: o.status ?? "RESEARCHED",
    holdReason: null,
    possibleDuplicateOf: null,
    notes: null,
    contact: null,
    placedBy: ADMIN,
  };
  await store.insertCompanies(org, [company]);
  const runId = store.id("0b1b1b1b");
  store.runs.push({ org_id: org, id: runId, company_id: id, status: "RESEARCHED", message: "", pages_fetched: 3, attempts: 1, cancel_requested: false, partial: false, started_at: "2026-12-09T10:00:00.000Z", ended_at: "2026-12-09T10:05:00.000Z", created_at: "2026-12-09T10:00:00.000Z" });
  const list = [
    finding(store, { claim: `${name} has 6 open positions`, field: "hiring", snippet: "We currently have 6 open positions across our clinics.", source_url: "https://marigold.example/careers", retrieved_at: "2026-12-09T10:00:00.000Z", published_on: "2026-11-20" }),
    finding(store, { claim: `${name} opened a new clinic in Leeds`, field: "expansion", snippet: "In October we opened our newest clinic in Leeds, our fourth site.", source_url: "https://marigold.example/news", retrieved_at: "2026-12-09T10:00:00.000Z", published_on: "2026-10-15" }),
    finding(store, { claim: `${name} is probably planning to open more clinics`, field: "expansion_plan", label: "AI_HYPOTHESIS" }),
    finding(store, { claim: `${name} operates dental clinics`, field: "industry", snippet: "We operate dental clinics in the UK.", source_url: "https://marigold.example/about", retrieved_at: "2026-12-09T10:00:00.000Z" }),
  ];
  for (const f of list) store.findings.push({ ...f, resolution: null, org_id: org, company_id: id, run_id: runId });
  return { id, name };
}

/** A saved contact for the company (connected unless `state` says otherwise). */
export const contactFor = (store: FakeStore, companyId: string, state: StoredContact["connection_state"] = "CONNECTED", name = "Quentin Zephyrwood"): StoredContact => {
  const contact = seedContact(store, ORG, companyId, { state, name, slug: `q-${companyId.slice(-4)}` });
  const version = Math.max(1, ...store.icps.filter((row) => row.org_id === ORG).map((row) => row.version));
  void store.saveOutreachQualification(ORG, version, {
    profile_url: contact.profile_url,
    result: {
      company_id: companyId, contact_id: contact.id, contact_name: name, company_name: "Test company",
      company_score: .95, combined_score: .93, history: "found", linkedin_evidence: "post_details",
      posts: [{ url: "https://www.linkedin.com/posts/example_test-activity-7508167489999048704", day: "2026-12-01", topics: ["product updates"] }],
      evidence_checks: {
        icp_match: true,
        service_need: { offering: "Dental supplies", source: "linkedin", source_url: "https://www.linkedin.com/posts/example_test-activity-7508167489999048704" },
      },
      checked_at: "2026-12-15T00:00:00.000Z", expires_at: "2027-01-15T00:00:00.000Z",
    },
  });
  return contact;
};

// ---------------------------------------------------------------------------------------------------------------------
// Autopilot and the companion
// ---------------------------------------------------------------------------------------------------------------------

/** The Autopilot's settings straight in the store, switched on (the routes' phrase rule is proved on its own). */
export async function autopilotOn(store: FakeStore, patch: Partial<Omit<AutopilotSettingsInput, "confirmation">> = {}, at = "2026-12-15T09:00:00.000Z"): Promise<void> {
  await store.saveAutopilotSettings(ORG, { enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5, ...patch }, ADMIN, at);
}

/** LinkedIn switched on with a window that is open all day, and one paired computer. Returns the companion. */
export async function companionReady(store: FakeStore): Promise<Companion> {
  await enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false });
  return pairDevice(store);
}
