/**
 * CR-018 phase F1, THE TICK (kickoff project-docs/cr018-kickoff.md; contract lib/contracts/autopilot.ts). Offline: the fake store, the real routes and the real tick called directly, the three AI
 * doubles of tests/support/cr018.ts, no database, no network, no LinkedIn. A spy on `fetch` proves nothing else is called.
 *
 * Proved here: the whole loop with no person (a researched company with a contact ends as a queued companion task, every row with no user id and every audit row marked as the system); a weak
 * draft is rewritten twice and then HELD, never queued; Germany, a blocked company, a missing or unusable contact, a stopped companion and the month's limit each hold a draft and never
 * release it; the daily numbers hold under ticks that run at the same moment (the lease and the atomic take); an Autopilot that is off or paused does nothing; a connection request goes first
 * and the message waits; ONE follow-up after the days, none after an outcome; the discovery steps follow the human path's switches; and no audit row, log line or answer holds a draft's
 * text, a contact's name or a link.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AUTOPILOT_AUDIT_ACTIONS,
  AUTOPILOT_REPLY_CHECK_READY,
  AutopilotDaySummary,
  AutopilotHeldList,
  AutopilotStatus,
  AutopilotTickResult,
  CompanyDrafts,
  DiscoveryState,
  DraftView,
  TaskList,
} from "@/lib/contracts";
import { GET as getHeld } from "@/app/api/autopilot/held/route";
import { GET as getStatus } from "@/app/api/autopilot/status/route";
import { GET as getSummary } from "@/app/api/autopilot/summary/route";
import { POST as postControl } from "@/app/api/autopilot/control/route";
import { PUT as putSettings } from "@/app/api/autopilot/settings/route";
import { GET as getCompanyDrafts } from "@/app/api/companies/[id]/drafts/route";
import { GET as getDraft } from "@/app/api/drafts/[id]/route";
import { GET as getDiscovery } from "@/app/api/discovery/route";
import { CandidateCard } from "@/components/discovery/CandidateCard";
import { POST as postApprove } from "@/app/api/drafts/[id]/approve/route";
import { POST as postGenerate } from "@/app/api/drafts/generate/route";
import { POST as postRevoke } from "@/app/api/drafts/[id]/revoke/route";
import { PUT as putOutcome } from "@/app/api/outreach/[id]/outcome/route";
import { POST as postFollowUp } from "@/app/api/drafts/follow-up/route";
import type { DiscoveredCandidate } from "@/lib/domain/discovery";
import type { DraftRow } from "@/lib/domain/draft-facts";
import {
  ADMIN,
  ADMIN_B,
  CONTACT_NAME,
  DAY,
  ORG,
  ORG_B,
  REVIEWER,
  RESEARCHER,
  api,
  as,
  enableCompanion,
  idp,
  newWorld,
  request,
  resetWorld,
  seedDraft,
  seedTask,
  type World,
} from "../../tests/support/cr016";
import { autopilotOn, companionReady, contactFor, installDoubles, medium, removeDoubles, seedIcpAndOffer, seedResearched, weak, type Doubles } from "../../tests/support/cr018";
import { AUTOPILOT_MONTHLY_DRAFTS } from "@/lib/domain/draft-gate";
import { autopilotContext } from "./actor";
import { HELD_RECHECK_PER_PASS, TICK_BUDGET_MS, resetAutopilotTickMemory, runAutopilotTick, setReplyCheckReady, setTickBudget, TICK_LEASE_MS } from "./autopilot-tick-service";
import { resetClaimTickMemory, setAutopilotTick } from "./autopilot-runner";
import { readAllPages } from "./autopilot-core";
import { loadOrgFacts } from "./autopilot-gate";
import { listDraftsWaiting, listReleasedByAutopilot, releaseDraftByAutopilot } from "./draft-autopilot";
import { AUTOPILOT_QUEUE_REFUSED_MESSAGE, queueTask } from "./linkedin-queue-service";
import { DiscoveryError, setDiscoveryOverride, type DiscoveryOutcome } from "./discovery-seam";
import type { FakeStore } from "./fake-store";
import { setPersonaAi } from "./persona-ai";
import { idlePersonaScoring, setPersonaClock } from "./persona-service";
import { setRunDispatcher } from "./run-dispatch";

let w: World;
let store: FakeStore;
let d: Doubles;
let fetchSpy: ReturnType<typeof vi.spyOn>;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(async () => {
  w = newWorld();
  store = w.store;
  d = installDoubles();
  setPersonaClock(() => w.now()); // the same clock as the rows: a scoring that is still running is not taken for a lost one
  let drafted = 0;
  store.draftClock = () => new Date(w.now().getTime() + (drafted += 1) * 1000).toISOString(); // a draft is saved "now" on the world's clock, one second apart
  resetAutopilotTickMemory();
  resetClaimTickMemory();
  setAutopilotTick(async () => ({ organizations: 0, discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, held: 0, queued: 0, follow_ups_requested: 0, searches_queued: 0, contacts_found: 0, reply_checks_queued: 0, answers_written: 0, handed_over: 0, meetings_booked: 0 })); // the companion's claim starts nothing here
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("the Autopilot must not call any other system");
  });
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  await seedIcpAndOffer(store);
});
afterEach(async () => {
  await idlePersonaScoring(50);
  for (const [url] of fetchSpy.mock.calls) expect(url).toBe("http://127.0.0.1:8766/qualify");
  consoleSpies.forEach((s) => s.mockRestore());
  fetchSpy.mockRestore();
  vi.unstubAllEnvs();
  resetWorld();
  removeDoubles();
  setPersonaClock(null);
  setAutopilotTick(null);
  setReplyCheckReady(null);
  setTickBudget(null);
  setDiscoveryOverride(null);
  setRunDispatcher(null);
});

// ---------------------------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------------------------

const TOTAL_KEYS = ["discovery_runs", "companies_started", "drafts_written", "released", "held", "queued", "follow_ups_requested", "searches_queued", "contacts_found", "reply_checks_queued", "answers_written", "handed_over", "meetings_booked"] as const;
type Total = Record<(typeof TOTAL_KEYS)[number], number>;
const zero = (): Total => ({ discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, held: 0, queued: 0, follow_ups_requested: 0, searches_queued: 0, contacts_found: 0, reply_checks_queued: 0, answers_written: 0, handed_over: 0, meetings_booked: 0 });

/** One tick, then the automatic reader scoring it started is allowed to finish. */
async function tick(): Promise<AutopilotTickResult> {
  const result = AutopilotTickResult.parse(await runAutopilotTick());
  await idlePersonaScoring();
  return result;
}
/** `n` ticks in a row; the counts added up. */
async function ticks(n: number): Promise<Total & { organizations: number }> {
  const sum = { ...zero(), organizations: 0 };
  for (let i = 0; i < n; i += 1) {
    const r = await tick();
    sum.organizations += r.organizations;
    for (const k of TOTAL_KEYS) sum[k] += r[k] ?? 0; // the F2 to F4 numbers are optional in the contract (absent means 0)
  }
  return sum;
}

const draftsOf = (companyId: string) => store.drafts.filter((x) => x.company_id === companyId).sort((a, b) => a.version - b.version);
const tasks = () => store.linkedinTasks;
const audits = (action: string) => store.audits.filter((a) => a.action === action);
const decisionOf = (draftId: string) => store.autopilotDecisions.find((x) => x.draft_id === draftId);
const day = (at = "2026-12-15") => store.readAutopilotDay(ORG, at);

/** The Researcher writes a first message by hand (a person's draft). */
async function personDraft(companyId: string): Promise<string> {
  as(store, RESEARCHER);
  const res = await postGenerate(request("POST", { company_id: companyId }));
  expect(res.status).toBe(201);
  const v = DraftView.parse(await res.json());
  await idlePersonaScoring();
  return v.id;
}

/** A draft the SYSTEM asked for: written and scored like a person's, then made the system's own (no `requested_by`), which is how the Autopilot's drafts are stored. */
async function systemDraft(companyId: string): Promise<string> {
  const id = await personDraft(companyId);
  store.drafts.find((x) => x.id === id)!.requested_by = null;
  return id;
}

/** A researched company that has a connected contact. */
async function readyCompany(o: { name?: string; country?: string; state?: Parameters<typeof contactFor>[2] } = {}) {
  const c = await seedResearched(store, { name: o.name, country: o.country });
  const k = contactFor(store, c.id, o.state ?? "CONNECTED");
  return { ...c, contact: k };
}

const heldList = async (as_: string = REVIEWER) => {
  as(store, as_);
  const res = await getHeld(request("GET", undefined, "http://x/api/autopilot/held"));
  expect(res.status).toBe(200);
  return AutopilotHeldList.parse(await res.json());
};
const statusNow = async () => {
  as(store, ADMIN);
  const res = await getStatus();
  expect(res.status).toBe(200);
  return AutopilotStatus.parse(await res.json());
};

/** The text a draft holds, and what a contact is called: none of it may appear in an audit row, a log line or an answer. */
const PRIVATE = [CONTACT_NAME, "Zephyrwood", "linkedin.com/in/", "Leeds", "open positions", "Your new Leeds clinic", "earlier note"];
const noPrivateData = (extra: unknown[] = []) => {
  const text = JSON.stringify(store.audits) + JSON.stringify(extra) + JSON.stringify(consoleSpies.flatMap((s) => s.mock.calls));
  for (const p of PRIVATE) expect(text, `"${p}" must not be in an audit row, a log line or an answer`).not.toContain(p);
};

// =====================================================================================================================
describe("the loop with no person: researched, written, scored, released, queued", () => {
  it("skips a company outside the active ICP and searches the next small company for senior management", async () => {
    const unverified = await seedResearched(store, { name: "Different Industry" });
    const industry = store.findings.find((finding) => finding.company_id === unverified.id && finding.field === "industry")!;
    industry.claim = "The company operates a car repair business.";
    industry.snippet = "We repair cars.";
    const target = await seedResearched(store, { name: "North Dental" });
    store.companies.find((c) => c.id === target.id)!.employees = 18;
    await autopilotOn(store, { find_contacts: true });
    const companion = await companionReady(store);
    await ticks(2);

    const claim = await companion.claimed();
    expect(claim.task).toMatchObject({ kind: "FIND_CONTACTS", company_name: target.name });
    expect(claim.task?.title_keywords?.slice(0, 3)).toEqual(["founder", "ceo", "managing director"]);
    expect(tasks().some((task) => task.company_id === unverified.id)).toBe(false);
    const answer = await companion.result(claim.task!.task_id, { outcome: "DONE", code: "FOUND", candidates: [
      { name: "Former Leader", headline: "Former CEO at North Dental", profile_url: "https://www.linkedin.com/in/former-leader" },
      { name: "Current Manager", headline: "Practice manager at North Dental", profile_url: "https://www.linkedin.com/in/current-manager" },
      { name: "Current Founder", headline: "Founder at North Dental Ltd", profile_url: "https://www.linkedin.com/in/current-founder" },
    ] });
    expect(answer.status).toBe(200);
    expect((await store.listContacts(ORG, target.id)).map((contact) => contact.name)).toEqual(["Current Founder"]);
  });

  it("a researched company with a connected contact ends as one queued companion task; nothing carries a user id; every audit row is marked as the system", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    const before = store.audits.length;

    const sum = await ticks(3);

    expect(sum).toMatchObject({ drafts_written: 1, released: 1, queued: 1, held: 0 });
    const [draft] = draftsOf(c.id);
    expect(draftsOf(c.id)).toHaveLength(1);
    expect(draft).toMatchObject({ state: "APPROVED", approved_via: "autopilot", approved_by: null, requested_by: null, consent_confirmed_by: null });
    expect(draft!.approved_at).not.toBeNull();
    expect(tasks()).toHaveLength(1);
    expect(tasks()[0]).toMatchObject({ kind: "MESSAGE", state: "QUEUED", queued_by: null, draft_id: draft!.id, contact_id: c.contact.id });
    expect(decisionOf(draft!.id)).toMatchObject({ decision: "RELEASED", band: "HIGH", draft_kind: "FIRST", reasons: [] });

    // the day's numbers, counted by the atomic take
    expect(await day()).toMatchObject({ drafts_written: 1, released: 1, queued: 1, held: 0 });
    expect(store.usage.get(`${ORG}|2026-12-01|drafts`)).toBe(1); // the month's draft count

    // every audit row written since the first tick has no actor and says the system did it
    const rows = store.audits.slice(before);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.actor, `${r.action} has no person`).toBeNull();
      expect((r.details as { actor_kind?: string } | undefined)?.actor_kind, `${r.action} is marked`).toBe("autopilot");
    }
    for (const action of ["DRAFT_REQUESTED", "DRAFT_VALID", "DRAFT_APPROVED", "AUTOPILOT_DRAFT_RELEASED", "LINKEDIN_TASK_QUEUED", "AUTOPILOT_TICK"]) {
      expect(audits(action).length, action).toBeGreaterThan(0);
    }
    expect(audits("DRAFT_APPROVED")[0]!.details).toMatchObject({ approved_via: "autopilot", self_approved: false, consent_confirmed: false });
    expect(audits("AUTOPILOT_DRAFT_RELEASED")[0]!.details).toMatchObject({ company_id: c.id, version: 1, kind: "FIRST", band: "HIGH", overall: 90 });
    expect(Object.keys(audits("AUTOPILOT_TICK")[0]!.details as object).sort()).toEqual([...TOTAL_KEYS, "failures", "actor_kind"].sort());
    expect(audits("AUTOPILOT_DRAFT_RELEASED").every((r) => (AUTOPILOT_AUDIT_ACTIONS as readonly string[]).includes(r.action))).toBe(true);

    // the views: a person sees "autopilot", never a user id; the queue screen sees a task with no person
    as(store, REVIEWER);
    const view = DraftView.parse(await (await getDraft(request("GET"), idp(draft!.id))).json());
    expect(view.approved_via).toBe("autopilot");
    expect(JSON.stringify(view)).not.toMatch(/approved_by|"u[0-9a-f-]{8}/);
    const history = CompanyDrafts.parse(await (await getCompanyDrafts(request("GET"), idp(c.id))).json());
    expect(history.drafts[0]!.approved_via).toBe("autopilot");
    const list = TaskList.parse(await (await api.tasks("all")).json());
    expect(list.items[0]!.queued_by).toBeNull();

    noPrivateData();
  });

  it("the system's number of drafts and the readers it asked are small and bounded: one writer call and one reader call set for one company", async () => {
    await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    await ticks(3);
    expect(d.writerCalls).toHaveLength(1);
    expect(d.personaCalls).toBeGreaterThanOrEqual(1);
    expect(d.personaCalls).toBeLessThanOrEqual(2);
  });

  it("a company that is researched but has no saved contact is counted as waiting (F2 finds contacts) and nothing is written for it", async () => {
    const c = await seedResearched(store);
    await autopilotOn(store);
    await companionReady(store);
    const sum = await ticks(2);
    expect(sum.drafts_written).toBe(0);
    expect(draftsOf(c.id)).toHaveLength(0);
    expect((await statusNow()).waiting_for_contact).toBe(1);
    contactFor(store, c.id);
    expect((await statusNow()).waiting_for_contact).toBe(0);
    expect((await ticks(3)).drafts_written).toBe(1);
  });

  it("a draft that waits for its reader score is left waiting: nothing is held, nothing is recorded, nothing is shown until it has waited 30 minutes", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    setPersonaAi(null); // no reader AI is set up: the draft is written, but no score arrives
    await ticks(3);
    const [draft] = draftsOf(c.id);
    expect(draft!.state).toBe("DRAFT_READY");
    expect(store.autopilotDecisions).toHaveLength(0);
    expect(audits("AUTOPILOT_DRAFT_HELD")).toHaveLength(0);
    expect((await heldList()).total).toBe(0);
    expect(tasks()).toHaveLength(0);
    // 30 minutes later it is shown as held, and it is released when the score arrives
    w.advance(31 * 60 * 1000);
    expect((await ticks(1)).held).toBe(1);
    expect(decisionOf(draft!.id)).toMatchObject({ decision: "HELD", reasons: ["SCORE_NOT_READY"] });
    expect((await heldList()).total).toBe(1);
    setPersonaAi(d.readers);
    expect((await ticks(2)).released).toBe(1);
    expect(store.drafts.find((x) => x.id === draft!.id)).toMatchObject({ state: "APPROVED", approved_via: "autopilot" });
    expect((await heldList()).total).toBe(0); // a released draft is no longer held
  });
});

// =====================================================================================================================
describe("the gate holds, and a held draft is never queued", () => {
  it("continues rewrites past two attempts but respects the daily writing limit", async () => {
    const c = await readyCompany({ name: "Weakly Dental" });
    await autopilotOn(store, { companies_per_day: 4 });
    await companionReady(store);
    d.personaAnswers.push(weak, weak, weak, weak);

    const sum = await ticks(9);
    const chain = draftsOf(c.id);
    expect(chain.map((x) => x.version)).toEqual([1, 2, 3, 4]);
    expect(sum).toMatchObject({ drafts_written: 4, released: 0, queued: 0 });
    expect(decisionOf(chain[3]!.id)).toMatchObject({ decision: "HELD", reasons: ["BAND_TOO_LOW"], band: "LOW" });
    expect(tasks()).toHaveLength(0);

    w.advance(24 * 60 * 60 * 1000);
    expect(await ticks(5)).toMatchObject({ drafts_written: 1, released: 1, queued: 1 });
    expect(draftsOf(c.id)[4]).toMatchObject({ version: 5, state: "APPROVED", approved_via: "autopilot" });
  });

  it("a Medium draft is written again once when the bar is High, and the better version is released", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    d.personaAnswers.push(medium); // the first version is Medium; the next scoring answers strong
    const sum = await ticks(5);
    const chain = draftsOf(c.id);
    expect(chain.map((x) => x.version)).toEqual([1, 2]);
    expect(chain[1]).toMatchObject({ state: "APPROVED", approved_via: "autopilot" });
    expect(sum).toMatchObject({ drafts_written: 2, released: 1, queued: 1, held: 0 });
  });

  it("only the High revision is released under a legacy Medium setting", async () => {
    const c = await readyCompany();
    await autopilotOn(store, { min_band: "MEDIUM" });
    await companionReady(store);
    d.personaAnswers.push(medium);
    const sum = await ticks(5);
    const chain = draftsOf(c.id);
    expect(chain.map((x) => x.state)).toEqual(["EDITED", "APPROVED"]);
    expect(decisionOf(chain[1]!.id)).toMatchObject({ decision: "RELEASED", band: "HIGH" });
    expect(sum.queued).toBe(1);
  });

  it("a system draft for a company with no contact is held with NO_CONTACT; Germany is held with CONSENT_NEEDED and never approved by the system, even called directly; a suppressed company is COMPANY_NOT_ALLOWED", async () => {
    const noContact = await seedResearched(store, { name: "No Contact Ltd" });
    const german = await seedResearched(store, { name: "Berliner Zahn", country: "DE" });
    contactFor(store, german.id);
    const blocked = await seedResearched(store, { name: "Blocked Dental" });
    contactFor(store, blocked.id);
    const dNo = await systemDraft(noContact.id);
    const dDe = await systemDraft(german.id);
    const dBlocked = await systemDraft(blocked.id);
    store.companies.find((x) => x.id === blocked.id)!.status = "SUPPRESSED";
    await autopilotOn(store);
    await companionReady(store);

    const sum = await ticks(3);

    expect(sum).toMatchObject({ released: 0, queued: 0, held: 3 });
    expect(decisionOf(dNo)).toMatchObject({ decision: "HELD", reasons: ["NO_CONTACT"] });
    expect(decisionOf(dDe)).toMatchObject({ decision: "HELD", reasons: ["CONSENT_NEEDED"] });
    expect(decisionOf(dBlocked)).toMatchObject({ decision: "HELD", reasons: ["COMPANY_NOT_ALLOWED"] });
    for (const id of [dNo, dDe, dBlocked]) expect(store.drafts.find((x) => x.id === id)!.state).toBe("DRAFT_READY");
    expect(audits("DRAFT_APPROVED")).toHaveLength(0);
    expect(tasks()).toHaveLength(0);

    // the shared approval step refuses Germany for the system even when the gate is bypassed
    const ctx = autopilotContext({ id: ORG, name: "Org A" });
    const { getDeps } = await import("./deps");
    expect(await releaseDraftByAutopilot(ctx, (await getDeps()).store, dDe)).toBeNull();
    expect(store.drafts.find((x) => x.id === dDe)!.state).toBe("DRAFT_READY");
    expect(store.drafts.find((x) => x.id === dDe)!.approved_via ?? null).toBeNull();

    const held = await heldList();
    expect(held.total).toBe(3);
    expect(held.items.map((i) => i.reasons).sort()).toEqual([["COMPANY_NOT_ALLOWED"], ["CONSENT_NEEDED"], ["NO_CONTACT"]]);
    expect(await ticks(2)).toMatchObject({ held: 0 }); // the same reasons are not recorded again
    expect(audits("AUTOPILOT_DRAFT_HELD")).toHaveLength(3);
  });

  it("a company in Germany with a contact is never written for by the system; a company that is not RESEARCHED is not touched", async () => {
    const german = await seedResearched(store, { country: "DE" });
    contactFor(store, german.id);
    const suppressed = await seedResearched(store, { status: "SUPPRESSED" });
    contactFor(store, suppressed.id);
    const unknown = await seedResearched(store, { country: "" });
    contactFor(store, unknown.id);
    await autopilotOn(store);
    await companionReady(store);
    expect((await ticks(3)).drafts_written).toBe(0);
    expect(d.writerCalls).toHaveLength(0);
    expect(store.drafts).toHaveLength(0);
  });

  it("a connected contact is needed only for the message; a declined contact and a recent request hold the draft with CONTACT_NOT_ALLOWED", async () => {
    const declined = await seedResearched(store, { name: "Declined Dental" });
    contactFor(store, declined.id, "NOT_ACCEPTED");
    const recent = await seedResearched(store, { name: "Recent Dental" });
    const k = contactFor(store, recent.id, "NOT_CONNECTED");
    k.last_request_at = new Date(w.now().getTime() - 10 * DAY).toISOString();
    await autopilotOn(store, { companies_per_day: 5 });
    await companionReady(store);
    await ticks(3);
    const held = await heldList();
    expect(held.items.map((i) => i.reasons)).toEqual([["CONTACT_NOT_ALLOWED"]]);
    expect(tasks()).toHaveLength(0);
  });

  it.each([
    ["the kill switch", "KILL", "CLEAR_KILL", "LINKEDIN_KILL_SWITCH"],
    ["a pause", "PAUSE", "RESUME", "LINKEDIN_PAUSED"],
  ])("%s holds the draft with COMPANION_NOT_READY and queues nothing; when the companion is ready again the draft is released and queued", async (_name, stop, start, blockedBy) => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    as(store, ADMIN);
    await api.control(stop);
    expect((await statusNow()).blocked_by).toEqual([blockedBy]);
    await ticks(3);
    const draft = draftsOf(c.id)[0]!;
    expect(decisionOf(draft.id)).toMatchObject({ decision: "HELD", reasons: ["COMPANION_NOT_READY"] });
    expect(draft.state).toBe("DRAFT_READY");
    expect(tasks()).toHaveLength(0);
    expect(audits("DRAFT_APPROVED")).toHaveLength(0);
    as(store, ADMIN);
    await api.control(start);
    await ticks(2);
    expect(draftsOf(c.id)[0]).toMatchObject({ state: "APPROVED", approved_via: "autopilot" });
    expect(decisionOf(draft.id)).toMatchObject({ decision: "RELEASED", reasons: [] });
    expect(tasks()).toHaveLength(1);
    expect((await heldList()).total).toBe(0);
  });

  it("switched off or unpaired: no device means COMPANION_NOT_READY too", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    // LinkedIn is switched off (the default) and no computer is paired
    await ticks(3);
    expect(decisionOf(draftsOf(c.id)[0]!.id)).toMatchObject({ decision: "HELD", reasons: ["COMPANION_NOT_READY"] });
    expect((await statusNow()).blocked_by).toEqual(["LINKEDIN_OFF", "NO_DEVICE"]);
    expect((await statusNow()).state).toBe("BLOCKED");
    expect(tasks()).toHaveLength(0);
  });

  it("a draft the system released is queued only while the companion is ready, and only once", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    as(store, ADMIN);
    await api.control("PAUSE"); // the gate holds the draft while the companion is paused
    await ticks(2);
    const draft = draftsOf(c.id)[0]!;
    expect(draft.state).toBe("DRAFT_READY");
    // released directly while the companion is ready (the function decides for itself), then the companion is paused again, so that the queue step is the only thing left
    as(store, ADMIN);
    await api.control("RESUME");
    const { getDeps } = await import("./deps");
    expect(await releaseDraftByAutopilot(autopilotContext({ id: ORG, name: "Org A" }), (await getDeps()).store, draft.id)).not.toBeNull();
    as(store, ADMIN);
    await api.control("PAUSE");
    await ticks(2);
    expect(tasks()).toHaveLength(0); // paused: not queued
    as(store, ADMIN);
    await api.control("RESUME");
    expect((await ticks(1)).queued).toBe(1);
    expect((await ticks(3)).queued).toBe(0); // one task, whatever happens next
    expect(tasks()).toHaveLength(1);
    // a task a person cancelled is the person's decision: the system does not queue the draft again
    as(store, REVIEWER);
    expect((await api.cancel(tasks()[0]!.id)).status).toBe(200);
    expect((await ticks(3)).queued).toBe(0);
    expect(tasks()).toHaveLength(1);
  });

  it("a connection request goes first, and the message waits for it", async () => {
    const c = await readyCompany({ state: "NOT_CONNECTED" });
    await autopilotOn(store);
    await companionReady(store);
    const sum = await ticks(3);
    expect(sum).toMatchObject({ released: 1, queued: 2 });
    const connect = tasks().find((t) => t.kind === "CONNECT")!;
    const message = tasks().find((t) => t.kind === "MESSAGE")!;
    expect(connect).toMatchObject({ state: "QUEUED", queued_by: null, draft_id: null, contact_id: c.contact.id });
    expect(message).toMatchObject({ state: "WAITING_FOR_CONNECTION", queued_by: null, contact_id: c.contact.id });
    expect(store.linkedinContacts.find((k) => k.id === c.contact.id)!.connection_state).toBe("REQUEST_QUEUED");
    expect((await ticks(2)).queued).toBe(0);
  });
});

// =====================================================================================================================
describe("off and paused do nothing; the numbers hold", () => {
  it("an organization that never switched Autopilot on, or switched it off, is not touched", async () => {
    await readyCompany();
    await companionReady(store);
    const rows = store.audits.length;
    expect((await tick()).organizations).toBe(0);
    expect(store.drafts).toHaveLength(0);
    await autopilotOn(store);
    await store.saveAutopilotSettings(ORG, { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 }, ADMIN, w.now().toISOString());
    expect((await tick()).organizations).toBe(0);
    expect(store.drafts).toHaveLength(0);
    expect(store.audits.length).toBe(rows);
  });

  it("a paused Autopilot starts nothing and releases nothing; resuming brings it back", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    as(store, ADMIN);
    expect((await postControl(request("POST", { action: "PAUSE" }))).status).toBe(200);
    expect((await statusNow()).state).toBe("PAUSED");
    const rows = store.audits.length;
    expect((await tick()).organizations).toBe(0);
    expect(store.drafts).toHaveLength(0);
    expect(store.audits.length).toBe(rows);
    // and the system itself refuses to approve while paused, even when called directly
    expect(draftsOf(c.id)).toHaveLength(0);
    expect((await postControl(request("POST", { action: "RESUME" }))).status).toBe(200);
    expect((await ticks(3)).drafts_written).toBe(1);
  });

  it("the release function refuses when Autopilot is off or paused at that moment", async () => {
    const c = await readyCompany();
    const id = await systemDraft(c.id);
    await companionReady(store);
    const { getDeps } = await import("./deps");
    const ctx = autopilotContext({ id: ORG, name: "Org A" });
    const release = async () => releaseDraftByAutopilot(ctx, (await getDeps()).store, id);
    expect(await release()).toBeNull(); // never switched on
    await autopilotOn(store);
    await store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, w.now().toISOString());
    expect(await release()).toBeNull(); // paused
    await store.setAutopilotPause(ORG, null, ADMIN, w.now().toISOString());
    expect((await release())?.state).toBe("APPROVED");
  });

  it("the daily number holds under ticks that run at the same moment: one holds the lease, the rest do nothing, and the numbers add up", async () => {
    for (let i = 0; i < 5; i += 1) await readyCompany({ name: `Dental ${i}` });
    await autopilotOn(store, { companies_per_day: 2 });
    await companionReady(store);
    const results = await Promise.all([runAutopilotTick(), runAutopilotTick(), runAutopilotTick()]);
    await idlePersonaScoring();
    expect(results.reduce((n, r) => n + r.organizations, 0)).toBe(1);
    expect(results.reduce((n, r) => n + r.drafts_written, 0)).toBe(2);
    expect(store.drafts).toHaveLength(2);
    expect((await day()).drafts_written).toBe(2);
    expect((await ticks(3)).drafts_written).toBe(0); // the day's number is used up
    expect(store.drafts).toHaveLength(2);
    w.advance(DAY); // the next calendar day: two more
    expect((await ticks(3)).drafts_written).toBe(2);
    expect(store.drafts).toHaveLength(4);
    expect(store.usage.get(`${ORG}|2026-12-01|drafts`)).toBe(4);
  });

  it("the atomic take: ten asks at once for three places give exactly three; zero places give none and write nothing; each day and each number has its own count", async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => store.takeAutopilot(ORG, "2026-12-15", "drafts_written", 3)));
    expect(results.filter(Boolean)).toHaveLength(3);
    expect(await store.takeAutopilot(ORG, "2026-12-15", "released", 0)).toBe(false);
    expect((await day()).released).toBe(0);
    expect(await store.takeAutopilot(ORG, "2026-12-16", "drafts_written", 3)).toBe(true);
    expect(await store.takeAutopilot(ORG, "2026-12-15", "queued", 3)).toBe(true);
    expect((await day()).drafts_written).toBe(3);
  });

  it("the lease: a second claim fails while the first runs, works after it ran out, and works after a release", async () => {
    await autopilotOn(store);
    const at = w.now();
    const until = new Date(at.getTime() + TICK_LEASE_MS).toISOString();
    expect(await store.claimAutopilotTick(ORG, at.toISOString(), until, "owner-1")).toBe(true);
    expect(await store.claimAutopilotTick(ORG, at.toISOString(), until, "owner-2")).toBe(false);
    expect(await store.claimAutopilotTick(ORG, new Date(at.getTime() + TICK_LEASE_MS - 1).toISOString(), until, "owner-2")).toBe(false);
    expect(await store.claimAutopilotTick(ORG, new Date(at.getTime() + TICK_LEASE_MS).toISOString(), until, "owner-2")).toBe(true);
    await store.releaseAutopilotTick(ORG, at.toISOString(), "owner-2");
    expect(await store.claimAutopilotTick(ORG, at.toISOString(), until, "owner-3")).toBe(true);
    await store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, at.toISOString());
    await store.releaseAutopilotTick(ORG, at.toISOString(), "owner-3");
    expect(await store.claimAutopilotTick(ORG, at.toISOString(), until, "owner-4")).toBe(false); // paused: no lease
  });

  it("the month's limit applies when a draft is WRITTEN, not when one is released: at 200 drafts the system writes nothing new, a draft that already exists is released and queued, and a person is refused with CAP_REACHED (M6)", async () => {
    const waiting = await readyCompany({ name: "Waiting Dental" });
    const dWaiting = await systemDraft(waiting.id);
    const fresh = await readyCompany({ name: "Fresh Dental" });
    store.usage.set(`${ORG}|2026-12-01|drafts`, AUTOPILOT_MONTHLY_DRAFTS);
    await autopilotOn(store, { companies_per_day: 5 });
    await companionReady(store);
    const sum = await ticks(3);
    expect(sum.drafts_written).toBe(0);
    expect(draftsOf(fresh.id)).toHaveLength(0);
    expect(d.writerCalls).toHaveLength(1); // only the one the test wrote through the human path
    expect(decisionOf(dWaiting)).toMatchObject({ decision: "RELEASED", reasons: [] }); // never held because the month is full
    expect(store.drafts.find((x) => x.id === dWaiting)).toMatchObject({ state: "APPROVED", approved_via: "autopilot" });
    expect(tasks()).toHaveLength(1);
    // M6 (FR-CAP-2): a person's NEW draft is refused at the same limit with CAP_REACHED, and nothing is saved or counted
    as(store, RESEARCHER);
    const refused = await postGenerate(request("POST", { company_id: fresh.id }));
    expect(refused.status).toBe(409);
    expect((await refused.json()).error.code).toBe("CAP_REACHED");
    expect(draftsOf(fresh.id)).toHaveLength(0);
    expect(store.usage.get(`${ORG}|2026-12-01|drafts`)).toBe(AUTOPILOT_MONTHLY_DRAFTS);
    // one audit row for the day, however many refusals (the Autopilot's three ticks and the person's try)
    expect(store.audits.filter((a) => a.action === "CAP_REACHED" && a.details?.metric === "drafts")).toHaveLength(1);
  });

  it("the month's count is the same for every path: a person's draft counts too", async () => {
    const c = await seedResearched(store);
    await personDraft(c.id);
    expect(store.usage.get(`${ORG}|2026-12-01|drafts`)).toBe(1);
  });
});

// =====================================================================================================================
describe("follow-ups: one, after the days, never after an outcome (only when the reply check exists, the organization reads replies and the read was clean)", () => {
  beforeEach(() => setReplyCheckReady(true)); // the real switch is the contract's AUTOPILOT_REPLY_CHECK_READY (false until phase F3); the first test below proves the default
  /** The first message goes out through the real companion; returns the outreach row's id. The organization reads replies (CR-018 F3: no automatic follow-up without that). */
  async function delivered(): Promise<{ outreachId: string; companyId: string; contactId: string }> {
    const c = await readyCompany();
    await autopilotOn(store, { read_replies: true });
    const companion = await companionReady(store);
    await ticks(3);
    expect(tasks()).toHaveLength(1);
    expect((await companion.claimed()).task).toBeNull();
    const claimed = await companion.claimed(undefined, true);
    expect(claimed.task).toMatchObject({ kind: "MESSAGE", profile_check: { company_name: c.name } });
    const res = await companion.result(claimed.task!.task_id, { outcome: "DONE", code: "DELIVERED", text_hash: claimed.task!.text_hash });
    expect(res.status).toBe(200);
    expect(store.outreachMessages).toHaveLength(1);
    expect(store.outreachMessages[0]).toMatchObject({ source: "companion", outcome: null });
    return { outreachId: store.outreachMessages[0]!.id, companyId: c.id, contactId: c.contact.id };
  }
  const followUps = (companyId: string) => store.drafts.filter((x) => x.company_id === companyId && x.sequence === 2);
  /** The companion read the conversation just now and found nothing new (a clean read counts for 24 hours). */
  const cleanRead = (contactId: string, at: Date = w.now()) => {
    store.linkedinContacts.find((c) => c.id === contactId)!.reply_checked_at = at.toISOString();
  };

  it("without a clean recent read of the conversation NO follow-up is ever asked for, whatever else the data says: the days passed, no reply, no outcome", async () => {
    expect(AUTOPILOT_REPLY_CHECK_READY).toBe(true);
    setReplyCheckReady(null); // the real default
    const { companyId } = await delivered();
    for (const days of [5, 7, 30]) {
      w.advance(days * DAY);
      expect((await ticks(3)).follow_ups_requested).toBe(0);
    }
    expect(followUps(companyId)).toHaveLength(0);
    expect(d.writerCalls.filter((x) => x.followUp)).toHaveLength(0);
    expect((await day("2026-12-20")).follow_ups_requested).toBe(0);
    expect(audits("DRAFT_REQUESTED").some((a) => (a.details as { sequence?: number } | undefined)?.sequence === 2)).toBe(false);
  });

  it("nothing before the days have passed; then exactly one follow-up, released and queued to the same contact; never a second", async () => {
    const { companyId, contactId } = await delivered();
    w.advance(4 * DAY);
    cleanRead(contactId);
    expect((await ticks(3)).follow_ups_requested).toBe(0);
    w.advance(DAY); // 5 days after the first message
    cleanRead(contactId);
    const sum = await ticks(4);
    expect(sum.follow_ups_requested).toBe(1);
    expect(followUps(companyId)).toHaveLength(1);
    expect(followUps(companyId)[0]).toMatchObject({ state: "APPROVED", approved_via: "autopilot", approved_by: null, requested_by: null, parent_draft_id: draftsOf(companyId).find((x) => x.sequence === 1)!.id });
    const message = tasks().filter((t) => t.kind === "MESSAGE" && t.draft_id === followUps(companyId)[0]!.id);
    expect(message).toHaveLength(1);
    expect(message[0]).toMatchObject({ state: "QUEUED", queued_by: null, contact_id: contactId });
    expect(decisionOf(followUps(companyId)[0]!.id)).toMatchObject({ decision: "RELEASED", draft_kind: "FOLLOW_UP" });
    expect(d.writerCalls.filter((x) => x.followUp)).toHaveLength(1);
    expect((await day("2026-12-20")).follow_ups_requested).toBe(1);
    // a week later: still one
    w.advance(7 * DAY);
    expect((await ticks(3)).follow_ups_requested).toBe(0);
    expect(followUps(companyId)).toHaveLength(1);
    noPrivateData();
  });

  it("rewrites a Medium follow-up and queues only its High revision", async () => {
    const { companyId, contactId } = await delivered();
    w.advance(5 * DAY);
    cleanRead(contactId);
    d.personaAnswers.push(medium);

    await ticks(7);

    const chain = followUps(companyId).sort((a, b) => a.version - b.version);
    expect(chain.map((row) => row.state)).toEqual(["EDITED", "APPROVED"]);
    expect(decisionOf(chain[1]!.id)).toMatchObject({ decision: "RELEASED", band: "HIGH", draft_kind: "FOLLOW_UP" });
    expect(tasks().filter((task) => task.draft_id === chain[0]!.id)).toHaveLength(0);
    expect(tasks().filter((task) => task.draft_id === chain[1]!.id)).toHaveLength(1);
  });

  it("a reply, a meeting or any outcome ends it: no follow-up is asked for", async () => {
    const { outreachId, companyId, contactId } = await delivered();
    as(store, REVIEWER);
    expect((await putOutcome(request("PUT", { outcome: "REPLIED" }), idp(outreachId))).status).toBe(200);
    w.advance(6 * DAY);
    cleanRead(contactId);
    expect((await ticks(3)).follow_ups_requested).toBe(0);
    expect(followUps(companyId)).toHaveLength(0);
    expect(d.writerCalls.filter((x) => x.followUp)).toHaveLength(0);
  });

  it("a message a person recorded by hand is not followed up by the system", async () => {
    const { companyId, contactId } = await delivered();
    store.outreachMessages[0]!.source = "person";
    w.advance(6 * DAY);
    cleanRead(contactId);
    expect((await ticks(3)).follow_ups_requested).toBe(0);
    expect(followUps(companyId)).toHaveLength(0);
  });

  it("the follow-up setting counts the days: two days is enough when the organization says two", async () => {
    const { companyId, contactId } = await delivered();
    await autopilotOn(store, { follow_up_after_days: 2 });
    w.advance(2 * DAY);
    cleanRead(contactId);
    expect((await ticks(3)).follow_ups_requested).toBe(1);
    expect(followUps(companyId)).toHaveLength(1);
  });

  // ---- CR-018 F3: the reply reading decides whether the system may follow up ----
  it("with `read_replies` off there is no automatic follow-up, even with a clean read on record", async () => {
    const { companyId, contactId } = await delivered();
    await autopilotOn(store, { read_replies: false });
    w.advance(6 * DAY);
    cleanRead(contactId);
    expect((await ticks(3)).follow_ups_requested).toBe(0);
    expect(followUps(companyId)).toHaveLength(0);
    expect(d.writerCalls.filter((x) => x.followUp)).toHaveLength(0);
  });

  it("without a clean read nothing is asked for: no read yet, or a read that is older than 24 hours; a read within the day lets the one follow-up go", async () => {
    const { companyId, contactId } = await delivered();
    w.advance(6 * DAY);
    store.linkedinContacts.find((c) => c.id === contactId)!.reply_checked_at = null;
    expect((await ticks(2)).follow_ups_requested).toBe(0);
    cleanRead(contactId, new Date(w.now().getTime() - 25 * 3_600_000));
    expect((await ticks(2)).follow_ups_requested).toBe(0);
    expect(followUps(companyId)).toHaveLength(0);
    cleanRead(contactId, new Date(w.now().getTime() - 23 * 3_600_000));
    expect((await ticks(3)).follow_ups_requested).toBe(1);
    expect(followUps(companyId)).toHaveLength(1);
  });

  it.each([
    ["the contact wrote back (a stored reply), even though no outcome was recorded", (contactId: string, companyId: string) => store.replies.push({ id: store.id("reply"), org_id: ORG, company_id: companyId, contact_id: contactId, outreach_id: null, text: "hello", text_hash: "h1", received_at: w.now().toISOString(), expires_at: w.now().toISOString(), state: "CLASSIFIED", class: "NOT_NOW", class_source: "ai", hand_over: [], answer_draft_id: null, created_at: w.now().toISOString(), updated_at: w.now().toISOString() })],
    ["the contact asked to be left alone", (contactId: string) => void (store.linkedinContacts.find((c) => c.id === contactId)!.do_not_contact = true)],
    ["the conversation is closed", (contactId: string) => void (store.linkedinContacts.find((c) => c.id === contactId)!.thread_closed_at = w.now().toISOString())],
  ])("no follow-up when %s", async (_name, change) => {
    const { companyId, contactId } = await delivered();
    w.advance(6 * DAY);
    cleanRead(contactId);
    change(contactId, companyId);
    expect((await ticks(3)).follow_ups_requested).toBe(0);
    expect(followUps(companyId)).toHaveLength(0);
    expect(d.writerCalls.filter((x) => x.followUp)).toHaveLength(0);
  });

  it("a person's own request for a follow-up is refused too (409, before the AI is asked) when the contact asked to be left alone or wrote back; it works again when neither is true", async () => {
    const { outreachId, contactId, companyId } = await delivered();
    const ask = async () => {
      as(store, RESEARCHER);
      return postFollowUp(request("POST", { outreach_id: outreachId }));
    };
    const contact = store.linkedinContacts.find((c) => c.id === contactId)!;
    contact.do_not_contact = true;
    let res = await ask();
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toContain("asked to be left alone");
    contact.do_not_contact = false;
    contact.thread_closed_at = w.now().toISOString();
    expect((await ask()).status).toBe(409);
    contact.thread_closed_at = null;
    store.replies.push({ id: store.id("reply"), org_id: ORG, company_id: companyId, contact_id: contactId, outreach_id: null, text: "hello", text_hash: "h2", received_at: w.now().toISOString(), expires_at: w.now().toISOString(), state: "CLASSIFIED", class: "NOT_NOW", class_source: "ai", hand_over: [], answer_draft_id: null, created_at: w.now().toISOString(), updated_at: w.now().toISOString() });
    res = await ask();
    expect(res.status).toBe(409);
    expect(JSON.stringify(await res.json())).toContain("wrote back");
    expect(d.writerCalls.filter((x) => x.followUp)).toHaveLength(0);
    expect(followUps(companyId)).toHaveLength(0);
    store.replies.length = 0;
    expect((await ask()).status).toBe(201);
    expect(followUps(companyId)).toHaveLength(1);
  });
});

// =====================================================================================================================
describe("the person's own approval is unchanged, with Autopilot on or off", () => {
  it("a person's approval records the person and says person; revoking clears nothing it should keep; Autopilot on does not take the click away", async () => {
    const c = await readyCompany();
    const id = await personDraft(c.id);
    as(store, REVIEWER);
    const res = await postApprove(request("POST", {}), idp(id));
    expect(res.status).toBe(200);
    const view = DraftView.parse(await res.json());
    expect(view.approved_via).toBe("person");
    expect(store.drafts.find((x) => x.id === id)).toMatchObject({ state: "APPROVED", approved_by: REVIEWER });
    expect(store.drafts.find((x) => x.id === id)!.approved_via ?? null).toBeNull();
    const revoked = DraftView.parse(await (await postRevoke(request("POST"), idp(id))).json());
    expect(revoked.state).toBe("DRAFT_READY"); // a revoked approval returns the draft to the queue
    expect(revoked.approved_via).toBeNull();

    // with Autopilot on, a person can still approve (the system does not own the click)
    const other = await readyCompany({ name: "Second Dental" });
    const id2 = await personDraft(other.id);
    await autopilotOn(store);
    as(store, REVIEWER);
    expect((await postApprove(request("POST", {}), idp(id2))).status).toBe(200);
    expect(store.drafts.find((x) => x.id === id2)).toMatchObject({ state: "APPROVED", approved_by: REVIEWER });
  });

  it("a draft the system released and a person then took back is not released again by the system", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    await ticks(2);
    const draft = draftsOf(c.id)[0]!;
    expect(draft.approved_via).toBe("autopilot");
    // the tick queued it; cancel that, then the Reviewer revokes the approval
    as(store, REVIEWER);
    for (const t of tasks()) await api.cancel(t.id);
    const revoked = DraftView.parse(await (await postRevoke(request("POST"), idp(draft.id))).json());
    expect(revoked).toMatchObject({ state: "DRAFT_READY", approved_via: null }); // back in the queue, for a person
    expect((await ticks(3)).released).toBe(0);
    expect(store.drafts.find((x) => x.id === draft.id)!.state).toBe("DRAFT_READY");
    expect(store.drafts.find((x) => x.id === draft.id)!.approved_via ?? null).toBeNull();
    expect(tasks().filter((t) => t.state === "QUEUED")).toHaveLength(0);
  });
});

// =====================================================================================================================
describe("discovery, the confirmation and research follow the human path's switches", () => {
  const cand = (rank: number, domain: string, country: string | null = "GB"): DiscoveredCandidate => ({
    rank,
    name: `Company ${rank}`,
    domain,
    country,
    source_url: `https://${domain}/about`,
    quote: `${domain} is a dental clinic in London`,
    fit: [
      { criterion: "industry", value: "dental", matched: true, via: "snippet" },
      { criterion: "country", value: "GB", matched: true, via: "snippet" },
      { criterion: "niche", value: "dental clinics", matched: true, via: "homepage" },
    ],
    fit_score: 1,
    matched_count: 3,
    checked_count: 3,
  });
  const standard = (): DiscoveredCandidate[] => [cand(1, "bright-smile.example"), cand(2, "berlin-zahn.example", "DE"), cand(3, "northern-dental.example"), cand(4, "no-country.example", null), cand(5, "west-clinic.example")];
  const outcomeOf = (candidates: DiscoveredCandidate[]): DiscoveryOutcome => ({
    queries: [{ text: "Dental clinics companies in United Kingdom", industry: "Dental clinics", country: "GB" }],
    candidates,
    counts: { raw: 12, not_a_company: 0, own_domain: 0, excluded: 0, no_quote: 0, duplicates_in_run: 0, shortlisted: candidates.length },
  });
  let searches = 0;
  let dispatched: string[] = [];
  const dispatchSpy = { dispatch: async (j: { runId: string }) => void dispatched.push(j.runId) };
  const withModel = (score: (state: string) => number | null) => {
    fetchSpy.mockImplementation(async (_url: string, init: RequestInit) => {
      const { states } = JSON.parse(String(init.body)) as { states: string[] };
      return Response.json({ model: "LYA-GTM-v1", scores: states.map(score) });
    });
  };
  const withProvider = (candidates: () => DiscoveredCandidate[] = standard) => {
    searches = 0;
    dispatched = [];
    setRunDispatcher(dispatchSpy);
    withModel(() => 0.97);
    setDiscoveryOverride({
      search: { search: async () => [] },
      run: async () => (searches++, outcomeOf(candidates())),
      pageReader: {
        read: async () => ({ text: "We need outsourced bookkeeping because late month-end accounts make it difficult for the clinic to reconcile payments and report spending." }),
      },
    });
  };

  it("with no search provider set up the tick skips discovery quietly: no run, no allowance used, no warning", async () => {
    await autopilotOn(store);
    setDiscoveryOverride(null);
    vi.stubEnv("DISCOVERY_PROVIDER", "");
    vi.stubEnv("DISCOVERY_ALLOW_REAL", "");
    const r = await tick();
    expect(r.discovery_runs).toBe(0);
    expect((await day()).discovery_runs).toBe(0);
    expect(audits("DISCOVERY_RUN_STARTED")).toHaveLength(0);
    expect(consoleSpies.flatMap((s) => s.mock.calls)).toEqual([]);
  });

  it("with no offer selected for the current ICP the system chooses one itself, then searches (owner decision 2026-12-20)", async () => {
    store.selections = [];
    await autopilotOn(store);
    withProvider();
    const r = await tick();
    expect(store.selections).toHaveLength(1); // the step selected an offer as the system
    expect(r.discovery_runs).toBe(1);
    expect(searches).toBe(1);
    expect(consoleSpies.flatMap((s) => s.mock.calls)).toEqual([]);
  });

  it("starts one search, confirms the kept companies in shortlist order up to the day's number (never Germany, never an unknown country), and starts their research", async () => {
    await autopilotOn(store, { companies_per_day: 2 });
    withProvider();
    const r = await tick();
    expect(r).toMatchObject({ discovery_runs: 1, companies_started: 2 });
    expect(searches).toBe(1);
    expect(dispatched).toHaveLength(2);
    const run = (await store.getLatestDiscoveryRun(ORG))!;
    expect(run.status).toBe("CONFIRMED");
    const cands = await store.listCandidates(ORG, run.id);
    expect(cands.filter((c) => c.gate_result !== null).map((c) => c.rank)).toEqual([1, 3]); // 2 is Germany, 4 has no country
    expect(cands.filter((c) => c.research_started).map((c) => c.rank)).toEqual([1, 3]);
    expect(cands.find((c) => c.rank === 2)!.gate_result).toBeNull();
    expect(cands.find((c) => c.rank === 4)!.gate_result).toBeNull();
    expect(store.companies.filter((c) => c.status === "QUEUED")).toHaveLength(2);
    expect(await day()).toMatchObject({ discovery_runs: 1, companies_started: 2 });
    expect(audits("DISCOVERY_RUN_STARTED")[0]!.actor).toBeNull();
    expect(audits("DISCOVERY_RUN_STARTED")[0]!.details).toMatchObject({ actor_kind: "autopilot" });
    expect(audits("RESEARCH_STARTED")).toHaveLength(2);

    // the same day: the numbers are used up, and no new search is started while the shortlist still has a company the system may confirm
    expect((await tick())).toMatchObject({ discovery_runs: 0, companies_started: 0 });
    expect(searches).toBe(1);
    // the next day: the last one it may confirm
    w.advance(DAY);
    expect((await tick())).toMatchObject({ companies_started: 1 });
    expect(dispatched).toHaveLength(3);
    // nothing left that it may confirm: the next pass starts a new search (the day's allowance is one)
    expect((await tick()).discovery_runs).toBe(1);
    expect(searches).toBe(2);
    expect((await tick()).discovery_runs).toBe(0);
    noPrivateData();
  });

  it("scores the entire shortlist, qualifies leads at 90% or higher and shows scores in Discover", async () => {
    await autopilotOn(store);
    withProvider();
    withModel((state) => {
      if (!state.includes("[E2|")) return state.includes("west-clinic.example") ? 0.99 : 0.50;
      if (state.includes("bright-smile.example")) return 0.90;
      if (state.includes("northern-dental.example")) return 0.90001;
      if (state.includes("west-clinic.example")) return null;
      return 0.98;
    });

    expect(await tick()).toMatchObject({ companies_started: 2 });
    const run = (await store.getLatestDiscoveryRun(ORG))!;
    const first = await store.listCandidates(ORG, run.id);
    expect(first.map((c) => c.lya_qualification_score)).toEqual([0.50, 0.50, 0.50, 0.50, 0.99]);
    expect(first.map((c) => c.lya_evidence_comparison?.score ?? null)).toEqual([0.90, 0.98, 0.90001, 0.98, null]);
    expect(first.filter((c) => c.research_started).map((c) => c.rank)).toEqual([1, 3]);

    as(store, ADMIN);
    const response = await getDiscovery();
    expect(response.status).toBe(200);
    const { candidates } = DiscoveryState.parse(await response.json());
    const card = (rank: number) => renderToStaticMarkup(createElement(CandidateCard, {
      candidate: candidates.find((c) => c.rank === rank)!,
      canEdit: false,
      pending: false,
      showOutcome: true,
      onToggle: () => undefined,
    }));
    expect(card(1)).toContain('data-testid="lya-gtm-score-comparison"');
    expect(card(1)).toContain("50%</dd>");
    expect(card(1)).toContain("90%</dd>");
    expect(card(1)).toContain("Autopilot uses the website-evidence score and the 90% cutoff.");
    expect(card(3)).toContain("&gt;90%</dd>");
    expect(card(5)).toContain("Awaiting the website-evidence score for Autopilot.");

    fetchSpy.mockClear();
    withModel(() => 0.89);
    expect(await tick()).toMatchObject({ discovery_runs: 0, companies_started: 0 });
    const modelRequest = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const { states } = JSON.parse(String(modelRequest.body)) as { states: string[] };
    expect(states).toHaveLength(1);
    expect(states[0]).toContain("west-clinic.example");
    const below = (await store.listCandidates(ORG, run.id))[4];
    expect(below).toMatchObject({ lya_qualification_score: 0.99, lya_evidence_comparison: { score: 0.89 }, research_started: false });
    expect(dispatched).toHaveLength(2);
  });

  it("leaves research and its allowance untouched while LYA-GTM-v1 is unavailable", async () => {
    await autopilotOn(store);
    withProvider();
    fetchSpy.mockRejectedValue(new Error("offline"));
    expect(await tick()).toMatchObject({ discovery_runs: 1, companies_started: 0 });
    expect(dispatched).toHaveLength(0);
    const run = (await store.getLatestDiscoveryRun(ORG))!;
    expect(run.status).toBe("SHORTLISTED");
    expect((await store.listCandidates(ORG, run.id)).every((c) => c.lya_qualification_score == null)).toBe(true);
    withModel(() => 0.98);
    expect(await tick()).toMatchObject({ discovery_runs: 0, companies_started: 3 });
  });

  it("zero places a day means it never starts a search or confirms a company", async () => {
    await autopilotOn(store, { discovery_runs_per_day: 0, companies_per_day: 0 });
    withProvider();
    expect(await tick()).toMatchObject({ discovery_runs: 0, companies_started: 0 });
    expect(searches).toBe(0);
  });

  it("a company whose research could not be started is tried again by a later pass, with the same rules", async () => {
    await autopilotOn(store, { companies_per_day: 1 });
    withProvider(() => [cand(1, "bright-smile.example")]);
    let failures = 1;
    setRunDispatcher({
      dispatch: async (j) => {
        if (failures-- > 0) throw new Error("dispatch failed");
        dispatched.push(j.runId);
      },
    });
    // the confirmation could not dispatch the research (logged by the shared step, by kind only); the research step of the SAME pass starts it again with the same rules
    expect(await tick()).toMatchObject({ discovery_runs: 1, companies_started: 1 });
    expect(consoleSpies[3]!.mock.calls).toEqual([["Research dispatch failed:", "Error"]]);
    expect(dispatched).toHaveLength(1);
    const run = (await store.getLatestDiscoveryRun(ORG))!;
    expect((await store.listCandidates(ORG, run.id))[0]).toMatchObject({ gate_result: "ACCEPTED", research_started: true });
    expect(audits("RESEARCH_STARTED")).toHaveLength(2); // one per attempt: the first was undone by the shared start step when the hand-over failed
    expect((await tick()).companies_started).toBe(0);
    expect(dispatched).toHaveLength(1); // not started a second time
  });

  it("a provider that fails fails the run cleanly, counts the search against the day, and does not loop", async () => {
    await autopilotOn(store);
    setDiscoveryOverride({ search: { search: async () => [] }, run: async () => { throw new DiscoveryError("BAD_RESPONSE", "The search returned something we could not use."); } });
    expect((await tick()).discovery_runs).toBe(1);
    expect((await tick()).discovery_runs).toBe(0); // one a day
    expect((await store.getLatestDiscoveryRun(ORG))!.status).toBe("FAILED");
  });
});

// =====================================================================================================================
describe("status and the summary agree with what happened", () => {
  it("the numbers of today, the summary of a day, and the contract's shapes", async () => {
    await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    await ticks(3);
    const status = await statusNow();
    expect(status).toMatchObject({ state: "RUNNING", blocked_by: [], today: { drafts_written: 1, released: 1, queued: 1, held: 0, discovery_runs: 0, companies_started: 0, follow_ups_requested: 0 }, held_total: 0, waiting_for_contact: 0 });
    expect(status.last_tick_at).toBe(w.now().toISOString());
    as(store, RESEARCHER);
    const summary = AutopilotDaySummary.parse(await (await getSummary(request("GET", undefined, "http://x/api/autopilot/summary"))).json());
    expect(summary).toEqual({ day: "2026-12-15", numbers: status.today });
    const other = AutopilotDaySummary.parse(await (await getSummary(request("GET", undefined, "http://x/api/autopilot/summary?day=2026-12-14"))).json());
    expect(other.numbers.released).toBe(0);
  });

  it("the day is the calendar day in the LinkedIn time zone", async () => {
    await autopilotOn(store);
    await companionReady(store);
    await enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false, timezone: "Pacific/Auckland" });
    // 10:00 UTC on the 15th is 23:00 on the 15th in Auckland (summer time, UTC+13)
    expect((await statusNow()).today.released).toBe(0);
    await store.takeAutopilot(ORG, "2026-12-15", "released", 5);
    expect((await statusNow()).today.released).toBe(1);
    w.advance(2 * 60 * 60 * 1000); // 12:00 UTC is 01:00 on the 16th in Auckland
    expect((await statusNow()).today.released).toBe(0);
    await store.takeAutopilot(ORG, "2026-12-16", "released", 5);
    expect((await statusNow()).today.released).toBe(1);
  });
});

describe("what the held list and the answers never hold", () => {
  it("the tick's own answer is counts only, and a failing step is counted and logged as a fixed warning with the error kind only", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    // the writer breaks: the step fails, the others still run, and the warning never carries the error's own words
    const { setDraftAi } = await import("./draft-ai");
    setDraftAi({ async generate() { throw new Error("secret words from the AI box: Zephyrwood"); } });
    const r = await tick();
    expect(Object.keys(r).sort()).toEqual(["organizations", ...TOTAL_KEYS].sort());
    expect(r.drafts_written).toBe(0);
    const warnings = consoleSpies.flatMap((s) => s.mock.calls).map((x) => String(x[0]));
    expect(warnings.some((m) => /Autopilot: the draft step failed \(Error\)\./.test(m))).toBe(true);
    expect(JSON.stringify(consoleSpies.flatMap((s) => s.mock.calls))).not.toContain("secret words");
    expect(audits("AUTOPILOT_TICK")[0]!.details).toMatchObject({ failures: 1 });
    expect(draftsOf(c.id)).toHaveLength(0);
    noPrivateData();
  });

  it("nothing in an audit row is a user id of a person for the system's own acts, and the AUTOPILOT actions are only the contract's", async () => {
    await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    await ticks(3);
    const names = new Set(store.audits.map((a) => a.action).filter((a) => a.startsWith("AUTOPILOT_")));
    for (const n of names) expect(AUTOPILOT_AUDIT_ACTIONS as readonly string[]).toContain(n);
    for (const a of audits("AUTOPILOT_DRAFT_RELEASED")) expect(a.actor).toBeNull();
  });
});

// =====================================================================================================================
// The review fixes (CR-018 F1, round 2)
// =====================================================================================================================
const iso = (t: Date | number): string => new Date(t).toISOString();
const systemCtx = () => autopilotContext({ id: ORG, name: "Org A" });
const liveTasks = () => tasks().filter((t) => t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION");
const pauseAutopilot = () => postControl(request("POST", { action: "PAUSE" }));
const resumeAutopilot = () => postControl(request("POST", { action: "RESUME" }));
const OFF = { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 5, follow_up_after_days: 5 } as const;

describe("the release decides again for itself, and refuses with no write when anything still stops it", () => {
  /** The function as a caller could misuse it: any extra argument is passed on (there is no parameter for one). */
  const release = async (id: string, ...extra: unknown[]): Promise<DraftRow | null> => {
    const { getDeps } = await import("./deps");
    return (releaseDraftByAutopilot as unknown as (...a: unknown[]) => Promise<DraftRow | null>)(systemCtx(), (await getDeps()).store, id, ...extra);
  };
  /** Refused: null, the draft untouched, no audit row, no decision, no number counted, no task. */
  async function expectRefused(id: string, ...extra: unknown[]): Promise<void> {
    const dayKey = (await loadOrgFacts(store, ORG, w.now())).day;
    const before = { audits: store.audits.length, decisions: store.autopilotDecisions.length, numbers: await store.readAutopilotDay(ORG, dayKey), tasks: tasks().length };
    expect(await release(id, ...extra)).toBeNull();
    expect(store.audits.length).toBe(before.audits);
    expect(store.autopilotDecisions.length).toBe(before.decisions);
    expect(await store.readAutopilotDay(ORG, dayKey)).toEqual(before.numbers);
    expect(tasks().length).toBe(before.tasks);
    const row = store.drafts.find((x) => x.id === id)!;
    expect(row).toMatchObject({ state: "DRAFT_READY", approved_by: null, approved_at: null });
    expect(row.approved_via ?? null).toBeNull();
  }
  const on = async () => {
    await autopilotOn(store);
    await companionReady(store);
  };

  it("takes only the draft and the organization: no parameter for a verdict, a band or a score", () => {
    expect(releaseDraftByAutopilot.length).toBe(3);
  });

  it("a draft that passes everything is released, and the audit row's kind, band and score come from what the function read itself", async () => {
    const c = await readyCompany();
    const id = await systemDraft(c.id);
    await on();
    const before = store.audits.length;
    const row = await release(id, { kind: "FOLLOW_UP", band: "LOW", overall: 1 }); // facts a caller invents are not read at all
    expect(row).toMatchObject({ state: "APPROVED", approved_via: "autopilot", approved_by: null, requested_by: null });
    const rows = store.audits.slice(before);
    expect(rows.filter((r) => r.action === "AUTOPILOT_DRAFT_RELEASED")).toHaveLength(1);
    expect(rows.filter((r) => r.action === "DRAFT_APPROVED")).toHaveLength(1);
    expect(audits("AUTOPILOT_DRAFT_RELEASED")[0]!.details).toEqual({ company_id: c.id, version: 1, kind: "FIRST", band: "HIGH", overall: 90, actor_kind: "autopilot" });
    expect(decisionOf(id)).toMatchObject({ decision: "RELEASED", band: "HIGH", overall: 90, draft_kind: "FIRST" });
    expect((await store.readAutopilotDay(ORG, (await loadOrgFacts(store, ORG, w.now())).day)).released).toBe(1);
    expect(await release(id)).toBeNull(); // once: it is approved now
    expect(store.audits.length).toBe(before + rows.length);
  });

  it("BAND_TOO_LOW: refused, even when the caller says the band is High", async () => {
    d.personaAnswers.push(weak);
    const c = await readyCompany();
    const id = await systemDraft(c.id);
    await on();
    await expectRefused(id);
    await expectRefused(id, { kind: "FIRST", band: "HIGH", overall: 99 });
  });

  it("NO_CONTACT: refused", async () => {
    const c = await seedResearched(store);
    const id = await systemDraft(c.id);
    await on();
    await expectRefused(id, { kind: "FIRST", band: "HIGH", overall: 90 });
  });

  it("LIMIT_REACHED (today's releases are used up): refused", async () => {
    const c = await readyCompany();
    const id = await systemDraft(c.id);
    await on();
    const facts = await loadOrgFacts(store, ORG, w.now());
    const cap = facts.li.limits.message_daily;
    for (let i = 0; i < cap; i += 1) expect(await store.takeAutopilot(ORG, facts.day, "released", cap)).toBe(true);
    await expectRefused(id);
  });

  it("a company in Germany: refused (CONSENT_NEEDED)", async () => {
    const c = await seedResearched(store, { country: "DE" });
    contactFor(store, c.id);
    const id = await systemDraft(c.id);
    await on();
    await expectRefused(id, { kind: "FIRST", band: "HIGH", overall: 90 });
  });

  it("a stale score (the newest scoring of this version failed, an older answer is not the one that counts): refused (SCORE_NOT_READY)", async () => {
    const c = await readyCompany();
    const id = await systemDraft(c.id);
    const ready = store.personaScores.find((x) => x.draft_id === id)!;
    expect(ready.state).toBe("READY");
    store.personaScores.push({ ...ready, id: store.id("5c5c5c5c"), attempt: ready.attempt + 1, state: "FAILED", result: null, failure: "The readers did not answer.", scored_at: null, created_at: iso(w.now().getTime() + 1000) });
    await on();
    await expectRefused(id);
  });

  it("research that was flagged for instruction-like text, or finished after the draft was written: refused (RESEARCH_NEEDS_LOOK)", async () => {
    const c = await readyCompany();
    const id = await systemDraft(c.id);
    await on();
    const run = store.runs.find((x) => x.company_id === c.id)!;
    store.injectionRuns.add(run.id);
    await expectRefused(id);
    store.injectionRuns.delete(run.id);
    run.ended_at = iso(w.now().getTime() + 60_000);
    await expectRefused(id);
  });

  it("a stopped companion: refused (COMPANION_NOT_READY)", async () => {
    const c = await readyCompany();
    const id = await systemDraft(c.id);
    await autopilotOn(store); // LinkedIn is off and nothing is paired
    await expectRefused(id);
  });

  it("a draft a person asked for or edited is refused, even when everything else passes", async () => {
    const c = await readyCompany();
    const id = await personDraft(c.id); // requested_by is the Researcher
    await on();
    await expectRefused(id);
  });

  it("the system's context is the only one that may act: a person's context is refused outright", async () => {
    const c = await readyCompany();
    const id = await systemDraft(c.id);
    await on();
    const { getDeps } = await import("./deps");
    const person = { org: { id: ORG, name: "Org A" }, user: { id: REVIEWER, roles: ["reviewer"] } } as unknown as Parameters<typeof releaseDraftByAutopilot>[0];
    await expect(releaseDraftByAutopilot(person, (await getDeps()).store, id)).rejects.toThrow();
    expect(store.drafts.find((x) => x.id === id)!.state).toBe("DRAFT_READY");
  });
});

// =====================================================================================================================
describe("the system works only on drafts it wrote itself", () => {
  it("a draft a person requested is never looked at by the gate: no decision, no release, no hold, nothing queued, the held list stays empty", async () => {
    const c = await readyCompany();
    const id = await personDraft(c.id);
    await autopilotOn(store);
    await companionReady(store);
    const sum = await ticks(4);
    expect(sum).toMatchObject({ drafts_written: 0, released: 0, held: 0, queued: 0 });
    expect(store.drafts.find((x) => x.id === id)).toMatchObject({ state: "DRAFT_READY", approved_via: null });
    expect(store.autopilotDecisions).toHaveLength(0);
    expect(d.writerCalls).toHaveLength(1); // only the person's own request: the system writes no second first message for a company that has one
    expect((await heldList()).total).toBe(0);
    expect(tasks()).toHaveLength(0);
  });

  it("the waiting list and the queue list are narrowed in the store (the SQL does it before the limit): only requested_by null, and only approved_via autopilot", async () => {
    const a = await readyCompany({ name: "Person Dental" });
    const b = await readyCompany({ name: "System Dental" });
    const person = await personDraft(a.id);
    const system = await systemDraft(b.id);
    expect((await store.listDraftsInState(ORG, "DRAFT_READY", 10)).map((x) => x.id).sort()).toEqual([person, system].sort());
    expect((await store.listDraftsInState(ORG, "DRAFT_READY", 10, { systemOnly: true })).map((x) => x.id)).toEqual([system]);
    expect(await store.listDraftsInState(ORG, "DRAFT_READY", 10, { systemOnly: true, offset: 1 })).toEqual([]);
    // approved: one by a person, one by the system, and one that a person asked for that the system somehow approved (it must not be queued)
    as(store, REVIEWER);
    expect((await postApprove(request("POST", {}), idp(person))).status).toBe(200);
    await autopilotOn(store);
    await companionReady(store);
    const { getDeps } = await import("./deps");
    expect(await releaseDraftByAutopilot(systemCtx(), (await getDeps()).store, system)).not.toBeNull();
    const odd = seedDraft(store, ORG, a.id, { state: "APPROVED", version: 2 });
    odd.approved_via = "autopilot"; // asked for by a person (requested_by stays), "approved" by the system
    expect((await listReleasedByAutopilot(store, ORG, 10)).map((x) => x.id)).toEqual([system]);
    expect((await store.listDraftsInState(ORG, "APPROVED", 10, { approvedVia: "autopilot" })).map((x) => x.id).sort()).toEqual([odd.id, system].sort());
  });

  it("the store code filters in SQL, before the limit and the page: the selection and the paging are on the query, not on what came back", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/server/draft-store.ts", "utf8");
    expect(src).toContain('if (only?.systemOnly) q = q.is("requested_by", null);');
    expect(src).toContain('if (only?.approvedVia) q = q.eq("approved_via", only.approvedVia);');
    expect(src).toMatch(/\.order\("created_at", \{ ascending: true \}\)\.order\("id", \{ ascending: true \}\)\.range\(from, from \+ limit - 1\)/);
    const li = readFileSync("lib/server/linkedin-store.ts", "utf8");
    expect(li).toContain('q = userId === null ? q.is("queued_by", null) : q.eq("queued_by", userId);');
  });
});

// =====================================================================================================================
describe("switching Autopilot off or pausing it takes back what the system queued, and a resume queues it again", () => {
  /** Two released drafts (one connected contact, one that needs a connection request: three live tasks), and three tasks that must NEVER be touched. */
  async function queuedWorld() {
    const alpha = await readyCompany({ name: "Alpha Dental" });
    const beta = await readyCompany({ name: "Beta Dental", state: "NOT_CONNECTED" });
    await autopilotOn(store, { companies_per_day: 5 });
    await companionReady(store);
    await ticks(4);
    expect(liveTasks()).toHaveLength(3);
    expect(liveTasks().every((t) => t.queued_by === null)).toBe(true);

    // a person's own queued task, a system task a device already holds, and the server's own connection check: none of them is the sweep's
    const mine = await seedResearched(store, { name: "Mine Dental", status: "IMPORTED" });
    const mineContact = contactFor(store, mine.id);
    const mineDraft = seedDraft(store, ORG, mine.id, { state: "APPROVED" });
    const person = seedTask(store, ORG, { kind: "MESSAGE", state: "QUEUED", company_id: mine.id, contact_id: mineContact.id, draft: mineDraft, queued_by: REVIEWER });
    const held = await seedResearched(store, { name: "Held Dental", status: "IMPORTED" });
    const heldContact = contactFor(store, held.id);
    const heldDraft = seedDraft(store, ORG, held.id, { state: "APPROVED" });
    const claimed = seedTask(store, ORG, { kind: "MESSAGE", state: "CLAIMED", company_id: held.id, contact_id: heldContact.id, draft: heldDraft, queued_by: null, device_id: "dddddddd-0000-4000-8000-000000000001", claimed_at: iso(w.now()), lease_expires_at: iso(w.now().getTime() + 10 * 60_000) });
    const check = seedTask(store, ORG, { kind: "CHECK_CONNECTION", state: "QUEUED", company_id: held.id, contact_id: heldContact.id, queued_by: null });
    return { alpha, beta, person, claimed, check };
  }
  const stateOf = (id: string) => tasks().find((t) => t.id === id)!.state;

  it("a pause cancels every unclaimed CONNECT and MESSAGE the system queued (code AUTOPILOT_STOPPED) and nothing else; ONE audit row with the count; a second pause finds nothing", async () => {
    const { beta, person, claimed, check } = await queuedWorld();
    const cancelRows = audits("LINKEDIN_TASK_CANCELLED").length;
    as(store, ADMIN);
    expect((await pauseAutopilot()).status).toBe(200);

    const stopped = tasks().filter((t) => t.result_code === "AUTOPILOT_STOPPED");
    expect(stopped).toHaveLength(3);
    expect(stopped.map((t) => t.kind).sort()).toEqual(["CONNECT", "MESSAGE", "MESSAGE"]);
    expect(stopped.every((t) => t.state === "CANCELLED" && t.queued_by === null)).toBe(true);
    expect(stateOf(person.id)).toBe("QUEUED"); // a person's own task
    expect(stateOf(claimed.id)).toBe("CLAIMED"); // a device holds it: it is finished
    expect(stateOf(check.id)).toBe("QUEUED"); // the server's own check
    expect(store.linkedinContacts.find((k) => k.id === beta.contact.id)!.connection_state).toBe("NOT_CONNECTED"); // the cancelled request is not pending any more
    expect(audits("AUTOPILOT_PAUSED")).toHaveLength(1);
    expect(audits("AUTOPILOT_PAUSED")[0]!.details).toEqual({ reason: "MANUAL", tasks_cancelled: 3 });
    expect(audits("LINKEDIN_TASK_CANCELLED").length).toBe(cancelRows); // the sweep writes the one summary row, not one per task

    as(store, ADMIN);
    expect((await pauseAutopilot()).status).toBe(200); // again: nothing to take back, nothing audited
    expect(audits("AUTOPILOT_PAUSED")).toHaveLength(1);
    noPrivateData();
  });

  it("switching Autopilot off does the same, with the count in the settings row; the person's task and the claimed one stay", async () => {
    const { person, claimed, check } = await queuedWorld();
    as(store, ADMIN);
    const res = await putSettings(request("PUT", OFF));
    expect(res.status).toBe(200);
    expect(tasks().filter((t) => t.result_code === "AUTOPILOT_STOPPED")).toHaveLength(3);
    expect(liveTasks().map((t) => t.id).sort()).toEqual([person.id, check.id].sort());
    expect(stateOf(claimed.id)).toBe("CLAIMED");
    expect(audits("AUTOPILOT_SETTINGS_SAVED").at(-1)!.details).toMatchObject({ enabled: false, tasks_cancelled: 3 });
    // saving "off" again: nothing is left to take back
    as(store, ADMIN);
    expect((await putSettings(request("PUT", OFF))).status).toBe(200);
    expect(audits("AUTOPILOT_SETTINGS_SAVED").at(-1)!.details).toMatchObject({ enabled: false, tasks_cancelled: 0 });
    // and a save that leaves it ON never takes anything back
    expect(tasks().filter((t) => t.result_code === "AUTOPILOT_STOPPED")).toHaveLength(3);
  });

  it("after a resume the next tick queues the released drafts again (one live task each, the cancelled ones do not count); pausing again loses nothing twice; no duplicates", async () => {
    const { alpha, beta } = await queuedWorld();
    for (let round = 1; round <= 2; round += 1) {
      as(store, ADMIN);
      await pauseAutopilot();
      expect(tasks().filter((t) => t.result_code === "AUTOPILOT_STOPPED")).toHaveLength(3 * round);
      expect(liveTasks().filter((t) => t.queued_by === null && t.kind !== "CHECK_CONNECTION")).toHaveLength(0);
      expect((await ticks(2)).queued).toBe(0); // paused: nothing starts
      as(store, ADMIN);
      await resumeAutopilot();
      const sum = await ticks(3);
      expect(sum.queued).toBe(3); // the connection request and the two messages, once
      expect(liveTasks().filter((t) => t.queued_by === null && t.kind !== "CHECK_CONNECTION")).toHaveLength(3);
      expect((await ticks(3)).queued).toBe(0);
    }
    const messages = liveTasks().filter((t) => t.kind === "MESSAGE" && t.queued_by === null);
    expect(messages.map((t) => t.contact_id).sort()).toEqual([alpha.contact.id, beta.contact.id].sort());
    expect(audits("AUTOPILOT_PAUSED")).toHaveLength(2);
    expect(audits("AUTOPILOT_PAUSED").every((r) => (r.details as { tasks_cancelled?: number }).tasks_cancelled === 3)).toBe(true);
  });

  it("a task a person cancelled is the person's decision: a resume does not queue that draft again", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    await ticks(3);
    as(store, REVIEWER);
    expect((await api.cancel(tasks()[0]!.id)).status).toBe(200);
    as(store, ADMIN);
    await pauseAutopilot();
    as(store, ADMIN);
    await resumeAutopilot();
    expect((await ticks(3)).queued).toBe(0);
    expect(tasks()).toHaveLength(1);
    expect(tasks()[0]).toMatchObject({ state: "CANCELLED", result_code: "CANCELLED_BY_PERSON" });
    expect(draftsOf(c.id)[0]).toMatchObject({ state: "APPROVED", approved_via: "autopilot" });
  });
});

// =====================================================================================================================
describe("the pass stops itself when Autopilot is paused or switched off, and queueTask itself refuses for the system", () => {
  it("queueTask for the system's context is refused (409, a fixed sentence) while Autopilot is off or paused, works while it is on, and refuses a draft a person approved", async () => {
    const c = await readyCompany();
    d.personaAnswers.push(medium);
    const mineId = await systemDraft(c.id);
    const mine = store.drafts.find((row) => row.id === mineId)!;
    mine.state = "APPROVED";
    mine.approved_by = null;
    mine.approved_via = "autopilot";
    const other = await readyCompany({ name: "Other Dental" });
    const people = seedDraft(store, ORG, other.id, { state: "APPROVED" }); // a person's draft, a person's approval
    await companionReady(store);
    const ctx = systemCtx();
    const queue = (contactId: string, draftId: string) => queueTask(ctx, { kind: "MESSAGE", contact_id: contactId, draft_id: draftId, follow_up_days: null });
    await expect(queue(c.contact.id, mine.id)).rejects.toMatchObject({ code: "CONFLICT", message: AUTOPILOT_QUEUE_REFUSED_MESSAGE }); // never switched on
    await autopilotOn(store);
    await store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, iso(w.now()));
    await expect(queue(c.contact.id, mine.id)).rejects.toMatchObject({ code: "CONFLICT", message: AUTOPILOT_QUEUE_REFUSED_MESSAGE }); // paused
    expect(tasks()).toHaveLength(0);
    await store.setAutopilotPause(ORG, null, ADMIN, iso(w.now()));
    await expect(queue(other.contact.id, people.id)).rejects.toMatchObject({ code: "CONFLICT" }); // the system queues only what it released itself
    expect(tasks()).toHaveLength(0);
    await expect(queue(c.contact.id, mine.id)).rejects.toMatchObject({
      code: "CONFLICT", message: "Autopilot requires a High reader score for this draft version.",
    });
    const { requestPersonaScore } = await import("./persona-service");
    await requestPersonaScore(ctx, mine.id);
    const task = await queue(c.contact.id, mine.id);
    expect(task).toMatchObject({ kind: "MESSAGE", state: "QUEUED", queued_by: null });
  });

  it("requires verified history at the queue and rechecks the strict cutoff before a companion takes the invitation", async () => {
    const company = await readyCompany({ state: "NOT_CONNECTED" });
    await autopilotOn(store);
    const device = await companionReady(store);
    const version = (await store.latestIcp(ORG))!.version;
    const original = (await store.getOutreachQualification(ORG, company.contact.id, version))!;
    const queue = () => queueTask(systemCtx(), { kind: "CONNECT", contact_id: company.contact.id });
    await store.saveOutreachQualification(ORG, version, {
      ...original,
      result: { ...original.result, combined_score: .99, history: "none_verified", posts: [] },
    });
    await expect(queue()).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("above 90%") });
    expect(tasks()).toHaveLength(0);

    await store.saveOutreachQualification(ORG, version, {
      ...original,
      result: { ...original.result, linkedin_evidence: undefined },
    });
    await expect(queue()).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("above 90%") });

    for (const evidence_checks of [
      { ...original.result.evidence_checks!, icp_match: false },
      undefined,
    ]) {
      await store.saveOutreachQualification(ORG, version, {
        ...original,
        result: { ...original.result, combined_score: .99, evidence_checks },
      });
      await expect(queue()).rejects.toMatchObject({ code: "CONFLICT", message: expect.stringContaining("above 90%") });
    }

    // A stated need for our services is a signal, not a gate: without one the lead still qualifies on the other checks.
    await store.saveOutreachQualification(ORG, version, {
      ...original,
      result: { ...original.result, combined_score: .99, evidence_checks: { ...original.result.evidence_checks!, service_need: null } },
    });
    const { hasQualifiedOutreach } = await import("./outreach-qualification");
    expect(await hasQualifiedOutreach(store, ORG, company.contact, w.now())).toBe(true);

    await store.saveOutreachQualification(ORG, version, original);
    const task = await queue();
    await store.saveOutreachQualification(ORG, version, {
      ...original,
      result: { ...original.result, combined_score: .90 },
    });
    await device.claim(false, true);
    expect(tasks().find((row) => row.id === task.id)).toMatchObject({ state: "CANCELLED", result_code: "OUTREACH_NOT_QUALIFIED" });
  });

  it.each([
    ["pauses", (): Promise<unknown> => store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, iso(w.now()))],
    ["switches it off", (): Promise<unknown> => store.saveAutopilotSettings(ORG, OFF, ADMIN, iso(w.now()))],
  ])("an Admin who %s in the middle of the queue step: no further draft is even looked at, and what the pass queued is taken back before it ends", async (_name, stop) => {
    for (let i = 0; i < 3; i += 1) await readyCompany({ name: `Dental ${i}` });
    await autopilotOn(store, { companies_per_day: 5 });
    await companionReady(store);
    let looked = 0;
    const real = store.listTasksOfDraft;
    vi.spyOn(store, "listTasksOfDraft").mockImplementation(async (...a) => {
      looked += 1;
      if (looked === 2) await stop(); // between the first draft's task and the second draft
      return real(...a);
    });
    const sum = await tick();
    expect(sum.released).toBe(3);
    expect(looked).toBe(2); // the third draft was never looked at
    expect(sum.queued).toBe(1); // the second was refused by queueTask itself
    expect(tasks()).toHaveLength(1);
    expect(tasks()[0]).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" }); // taken back at the end of the pass
    expect(audits("AUTOPILOT_TICK")[0]!.details).toMatchObject({ queued: 1, tasks_cancelled: 1 });
    expect(audits("LINKEDIN_TASK_QUEUED")).toHaveLength(1);
    expect((await ticks(3)).queued).toBe(0); // off or paused: nothing more
  });

  it("an Admin who pauses while the draft step reads its list: the item guard before the first draft stops the pass", async () => {
    for (let i = 0; i < 2; i += 1) await readyCompany({ name: `Dental ${i}` });
    await autopilotOn(store, { companies_per_day: 5 });
    await companionReady(store);
    const real = store.listAutopilotWork;
    vi.spyOn(store, "listAutopilotWork").mockImplementation(async (...a) => {
      const work = await real(...a);
      await store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, iso(w.now()));
      return work;
    });
    const sum = await tick();
    expect(sum).toMatchObject({ drafts_written: 0, released: 0, queued: 0 });
    expect(store.drafts).toHaveLength(0);
  });
});

// =====================================================================================================================
describe("the lease belongs to the tick that took it, and a pass has a time budget", () => {
  it("a tick that does not hold the lease can neither release nor renew it; a lease that ran out and was taken over is not the old tick's any more; paused or off: no renewal", async () => {
    await autopilotOn(store);
    const at = w.now();
    const until = (ms: number) => iso(at.getTime() + ms);
    expect(await store.claimAutopilotTick(ORG, iso(at), until(TICK_LEASE_MS), "A")).toBe(true);
    await store.releaseAutopilotTick(ORG, iso(at), "B"); // not the owner: nothing changes
    expect(await store.claimAutopilotTick(ORG, iso(at), until(TICK_LEASE_MS), "C")).toBe(false);
    expect(await store.renewAutopilotTick(ORG, "B", until(2 * TICK_LEASE_MS))).toBe(false);
    expect(await store.renewAutopilotTick(ORG, "A", until(2 * TICK_LEASE_MS))).toBe(true);
    // A's lease runs out and B takes over: A is stale
    const later = until(3 * TICK_LEASE_MS);
    expect(await store.claimAutopilotTick(ORG, later, until(4 * TICK_LEASE_MS), "B")).toBe(true);
    expect(await store.renewAutopilotTick(ORG, "A", until(5 * TICK_LEASE_MS))).toBe(false);
    await store.releaseAutopilotTick(ORG, later, "A"); // does not free B's lease
    expect(await store.claimAutopilotTick(ORG, later, until(4 * TICK_LEASE_MS), "C")).toBe(false);
    expect(await store.renewAutopilotTick(ORG, "B", until(5 * TICK_LEASE_MS))).toBe(true);
    await store.releaseAutopilotTick(ORG, later, "B");
    expect(await store.claimAutopilotTick(ORG, later, until(4 * TICK_LEASE_MS), "C")).toBe(true);
    await store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, later);
    expect(await store.renewAutopilotTick(ORG, "C", until(5 * TICK_LEASE_MS))).toBe(false);
  });

  it("a pass claims with its own token, renews between steps with the same token, and releases with it", async () => {
    await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    const claim = vi.spyOn(store, "claimAutopilotTick");
    const renew = vi.spyOn(store, "renewAutopilotTick");
    const free = vi.spyOn(store, "releaseAutopilotTick");
    await tick();
    expect(claim).toHaveBeenCalledTimes(1);
    expect(renew.mock.calls.length).toBeGreaterThanOrEqual(6); // before each of the six steps
    const owner = claim.mock.calls[0]![3];
    expect(owner).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(renew.mock.calls.map((x) => x[1]))).toEqual(new Set([owner]));
    expect(free).toHaveBeenCalledTimes(1);
    expect(free.mock.calls[0]![2]).toBe(owner);
    expect((await store.getAutopilotSettings(ORG))!.tick_lease_owner ?? null).toBeNull(); // released
  });

  it("a pass whose lease is not its own any more stops at once: nothing is started, and it still tries to release", async () => {
    await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    vi.spyOn(store, "renewAutopilotTick").mockResolvedValue(false);
    const free = vi.spyOn(store, "releaseAutopilotTick");
    const sum = await tick();
    expect(sum).toMatchObject({ discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, queued: 0 });
    expect(store.drafts).toHaveLength(0);
    expect(free).toHaveBeenCalledTimes(1);
  });

  it("a pass starts no new item after its time budget (4 minutes); the item that started finishes; the lease is released and the next pass goes on", async () => {
    expect(TICK_BUDGET_MS).toBe(4 * 60_000);
    for (let i = 0; i < 3; i += 1) await readyCompany({ name: `Dental ${i}` });
    await autopilotOn(store, { companies_per_day: 5 });
    await companionReady(store);
    setTickBudget(TICK_BUDGET_MS, () => d.writerCalls.length * (TICK_BUDGET_MS + 1000)); // the first draft uses the whole budget
    const first = await tick();
    expect(first.drafts_written).toBe(1);
    expect(first.released).toBe(0); // no new step either
    expect(await store.claimAutopilotTick(ORG, iso(w.now()), iso(w.now().getTime() + TICK_LEASE_MS), "next")).toBe(true); // the lease was released
    await store.releaseAutopilotTick(ORG, iso(w.now()), "next");
    setTickBudget(null);
    const rest = await ticks(4);
    expect(rest.drafts_written).toBe(2);
    expect(store.drafts).toHaveLength(3);
  });

  it("the run's budget keeps it from starting the next organization", async () => {
    await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    await store.saveAutopilotSettings(ORG_B, { enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 }, ADMIN_B, iso(w.now()));
    let spent = false;
    setTickBudget(1000, () => (spent ? 10_000 : 0));
    const realClaim = store.claimAutopilotTick;
    vi.spyOn(store, "claimAutopilotTick").mockImplementation(async (...a) => {
      spent = true; // the first organization's tick uses the run's whole budget
      return realClaim(...a);
    });
    const r = await runAutopilotTick();
    expect(r.organizations).toBe(1);
    const lastTicks = [(await store.getAutopilotSettings(ORG))!.last_tick_at, (await store.getAutopilotSettings(ORG_B))!.last_tick_at];
    expect(lastTicks.filter((x) => x !== null)).toHaveLength(1); // the other one was not reached
  });
});

// =====================================================================================================================
describe("which organizations a run visits, and how a pile of waiting drafts is read", () => {
  const settingsB = { enabled: true, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 } as const;

  it("organizations are chosen by the oldest last tick first (never-ticked first), so none is starved beyond the first of a limited list", async () => {
    await autopilotOn(store);
    await store.saveAutopilotSettings(ORG_B, settingsB, ADMIN_B, iso(w.now()));
    const ids = async (limit: number) => (await store.listActiveAutopilotOrgs(limit)).map((o) => o.id);
    expect(await ids(10)).toEqual([ORG, ORG_B].sort());
    const first = (await ids(1))[0]!;
    const second = first === ORG ? ORG_B : ORG;
    const t = w.now();
    expect(await store.claimAutopilotTick(first, iso(t), iso(t.getTime() + TICK_LEASE_MS), "x")).toBe(true);
    await store.releaseAutopilotTick(first, iso(t), "x");
    expect(await ids(1)).toEqual([second]); // the one that never ticked is first
    expect(await store.claimAutopilotTick(second, iso(t.getTime() + 1000), iso(t.getTime() + 1000 + TICK_LEASE_MS), "y")).toBe(true);
    await store.releaseAutopilotTick(second, iso(t.getTime() + 1000), "y");
    expect(await ids(1)).toEqual([first]); // the oldest last tick is first
  });

  it("runAutopilotTick(orgId) asks the store for that organization directly and ticks only it", async () => {
    await autopilotOn(store);
    await store.saveAutopilotSettings(ORG_B, settingsB, ADMIN_B, iso(w.now()));
    const spy = vi.spyOn(store, "listActiveAutopilotOrgs");
    const r = await runAutopilotTick(ORG_B);
    expect(r.organizations).toBe(1);
    expect(spy).toHaveBeenCalledWith(expect.any(Number), ORG_B);
    expect((await store.getAutopilotSettings(ORG_B))!.last_tick_at).not.toBeNull();
    expect((await store.getAutopilotSettings(ORG))!.last_tick_at).toBeNull();
    expect((await runAutopilotTick("cccccccc-0000-4000-8000-0000000000ff")).organizations).toBe(0); // not an active organization: nothing
  });

  it("readAllPages reads page after page until a short page, never repeating or skipping, and stops at the cap", async () => {
    const all = Array.from({ length: 8 }, (_, i) => i);
    const calls: number[][] = [];
    const read = async (offset: number, limit: number) => {
      calls.push([offset, limit]);
      return all.slice(offset, offset + limit);
    };
    expect(await readAllPages(read, 3, 100)).toEqual(all);
    expect(calls).toEqual([[0, 3], [3, 3], [6, 3]]);
    calls.length = 0;
    expect(await readAllPages(read, 4, 100)).toEqual(all); // an exact multiple: one more look at an empty page
    expect(calls.at(-1)).toEqual([8, 4]);
    expect(await readAllPages(read, 3, 5)).toEqual([0, 1, 2, 3, 4]); // the cap
    expect(await readAllPages(async () => [], 3, 5)).toEqual([]);
  });

  it("the gate and the queue read PAST the first page: 250 waiting drafts are all read, in order, once each; the cap cuts only at the cap", async () => {
    const c = await seedResearched(store);
    const ids: string[] = [];
    for (let i = 0; i < 250; i += 1) {
      const row = seedDraft(store, ORG, c.id, { state: "DRAFT_READY", version: i + 1 });
      row.requested_by = null;
      ids.push(row.id);
    }
    const sorted = [...ids].sort();
    const read = (await listDraftsWaiting(store, ORG, 600)).map((x) => x.id);
    expect(read).toEqual(sorted);
    expect(new Set(read).size).toBe(250);
    expect((await listDraftsWaiting(store, ORG, 120)).map((x) => x.id)).toEqual(sorted.slice(0, 120));
    for (const id of ids.slice(0, 130)) {
      const row = store.drafts.find((x) => x.id === id)!;
      row.state = "APPROVED";
      row.approved_via = "autopilot";
    }
    expect(await listReleasedByAutopilot(store, ORG, 600)).toHaveLength(130);
    expect(await listDraftsWaiting(store, ORG, 600)).toHaveLength(120);
  });

  it("a long pile of held drafts is looked at in turns (at most HELD_RECHECK_PER_PASS a pass, the ones looked at longest ago first), and nothing is written again for a draft whose reasons did not change", async () => {
    setPersonaAi(null); // no scoring: the held drafts stay as they are
    const total = HELD_RECHECK_PER_PASS + 5;
    for (let i = 0; i < total; i += 1) {
      const c = await seedResearched(store, { name: `Held ${i}` });
      const row = seedDraft(store, ORG, c.id, { state: "DRAFT_READY" });
      row.requested_by = null;
      await store.saveAutopilotDecision(ORG, { draft_id: row.id, decision: "HELD", reasons: ["SCORE_NOT_READY", "NO_CONTACT"], band: null, overall: null, draft_kind: "FIRST", at: iso(w.now()) });
    }
    await autopilotOn(store);
    await companionReady(store);
    const looked = new Set<string>();
    vi.spyOn(store, "getDraftResearchSignals").mockImplementation(async (...a) => {
      for (const id of a[1]) looked.add(id);
      return new Map();
    });
    const auditsBefore = store.audits.length;
    await tick();
    expect(looked.size).toBe(HELD_RECHECK_PER_PASS);
    await tick();
    expect(looked.size).toBe(total); // the five left out come first the next pass
    expect(store.autopilotDecisions.filter((x) => x.decision === "HELD")).toHaveLength(total);
    expect(store.audits.slice(auditsBefore).filter((a) => a.action.startsWith("AUTOPILOT_DRAFT_"))).toHaveLength(0); // the same reasons: not audited again
  });
});

// =====================================================================================================================
describe("research that needs a person's look holds the draft (RESEARCH_NEEDS_LOOK)", () => {
  it("research flagged for instruction-like text holds a new draft until the flag is cleared, then it is released", async () => {
    const c = await readyCompany();
    const run = store.runs.find((x) => x.company_id === c.id)!;
    store.injectionRuns.add(run.id);
    await autopilotOn(store);
    await companionReady(store);
    await ticks(3);
    const draft = draftsOf(c.id)[0]!;
    expect(decisionOf(draft.id)).toMatchObject({ decision: "HELD", reasons: ["RESEARCH_NEEDS_LOOK"] });
    expect(draft.state).toBe("DRAFT_READY");
    expect(tasks()).toHaveLength(0);
    const held = await heldList();
    expect(held.items[0]).toMatchObject({ draft_id: draft.id, reasons: ["RESEARCH_NEEDS_LOOK"] });
    store.injectionRuns.delete(run.id);
    await ticks(2);
    expect(store.drafts.find((x) => x.id === draft.id)).toMatchObject({ state: "APPROVED", approved_via: "autopilot" });
    expect((await heldList()).total).toBe(0);
  });

  it("research finished AFTER the draft was written holds it, whatever else is fine", async () => {
    const c = await readyCompany();
    await autopilotOn(store);
    await companionReady(store);
    as(store, ADMIN);
    await api.control("PAUSE"); // the draft is written and held for the companion first
    await ticks(2);
    const draft = draftsOf(c.id)[0]!;
    expect(decisionOf(draft.id)).toMatchObject({ decision: "HELD", reasons: ["COMPANION_NOT_READY"] });
    store.runs.find((x) => x.company_id === c.id)!.ended_at = iso(w.now().getTime() + 60_000); // the research was done again
    as(store, ADMIN);
    await api.control("RESUME");
    await ticks(2);
    expect(decisionOf(draft.id)).toMatchObject({ decision: "HELD", reasons: ["RESEARCH_NEEDS_LOOK"] });
    expect(store.drafts.find((x) => x.id === draft.id)!.state).toBe("DRAFT_READY");
    expect(tasks()).toHaveLength(0);
  });
});
