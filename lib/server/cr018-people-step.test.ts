/**
 * CR-018 phase F2 (WS-BE-1), THE PEOPLE STEP of the Autopilot tick (lib/server/autopilot-people-step.ts). Offline: the fake store, the real queue service, a hand-made step environment (the tick builds
 * the same shape for each step), no database, no network.
 *
 * Proved here: the step does nothing while its switch `find_contacts` is off, while the companion is off, paused or stopped, and while the ICP has no usable decision role; it queues ONE search per
 * researched company that has no contact, as the system (no person recorded), through the same queue a person uses; it takes every search from the day's allowance (`search_daily`, atomic) and stops when
 * the allowance is used up or `more()` says stop; it never queues for a company in Germany, with no country, suppressed, an existing client, a duplicate or on hold, nor for one that has a contact or a
 * draft already; a company with a live search, a search that finished in the last 30 days, or one that failed or needed a person in the last day is not searched again and does not use up a place; the
 * audit row holds the company id only; a failure is counted and logged as an error kind only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIND_RETRY_DAYS } from "@/lib/contracts";
import type { AutopilotCountKey, AutopilotStepEnv } from "./autopilot-step-env";
import { autopilotAuditStore, autopilotContext, runAsAutopilot } from "./actor";
import { FIND_FAILED_COOLDOWN_HOURS, runPeopleStep } from "./autopilot-people-step";
import { queueTask } from "./linkedin-queue-service";
import type { FakeStore } from "./fake-store";
import { ADMIN, DAY, HOUR, ORG, as, auditText, auditsOf, enableCompanion, newWorld, resetWorld, seedCompany, seedContact, seedDraft, seedTask, type World } from "../../tests/support/cr016";
import { autopilotOn, seedIcp } from "../../tests/support/cr018";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
const DAY_KEY = "2026-12-15";

beforeEach(async () => {
  w = newWorld();
  store = w.store;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
  await seedIcp(store);
  await enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false });
  await autopilotOn(store, { find_contacts: true });
});
afterEach(() => {
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
});

const logged = () => consoleSpies.flatMap((s) => s.mock.calls).map((c) => String(c[0]));
const searches = () => store.linkedinTasks.filter((t) => t.kind === "FIND_CONTACTS");

interface Run {
  counts: Partial<Record<AutopilotCountKey, number>>;
  failures: number;
  more: ReturnType<typeof vi.fn>;
  takes: string[];
}

/** One pass of the step, as the tick runs it: as the system, with the decorated store, the settings read now, the atomic take and the counts. */
async function pass(o: { more?: () => boolean; day?: string; at?: Date } = {}): Promise<Run> {
  const run: Run = { counts: {}, failures: 0, more: vi.fn(async () => (o.more ? o.more() : true)), takes: [] };
  const settings = (await store.getAutopilotSettings(ORG))!;
  const env: AutopilotStepEnv = {
    store: autopilotAuditStore(store),
    ctx: autopilotContext({ id: ORG, name: "Org A" }),
    settings: () => settings,
    at: o.at ?? w.now(),
    day: o.day ?? DAY_KEY,
    more: run.more as () => Promise<boolean>,
    take: async (metric, limit) => {
      run.takes.push(metric);
      return store.takeAutopilot(ORG, o.day ?? DAY_KEY, metric, limit);
    },
    count: (key, n = 1) => {
      run.counts[key] = (run.counts[key] ?? 0) + n;
    },
    failed: () => {
      run.failures += 1;
    },
  };
  await runAsAutopilot(() => runPeopleStep(env));
  return run;
}

const researched = (name: string) => seedCompany(store, ORG, name, "RESEARCHED");
const setLimit = (n: number) => enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false, limits: { search_daily: n } });

// ---------------------------------------------------------------------------------------------------------------------
describe("the gates", () => {
  it("does nothing while `find_contacts` is off (the default), and takes nothing from the day's allowance", async () => {
    await autopilotOn(store, { find_contacts: false });
    await researched("Marigold Dental");
    const run = await pass();
    expect(searches()).toHaveLength(0);
    expect(run.takes).toEqual([]);
    expect(run.counts).toEqual({});
  });

  it.each([
    ["the companion is off", () => enableCompanion(store, { enabled: false })],
    ["the companion is paused", async () => {
      as(store, ADMIN);
      await store.setLinkedinPause(ORG, { reason: "MANUAL" }, ADMIN, w.now().toISOString());
    }],
    ["the kill switch is set", async () => {
      await store.setLinkedinKillSwitch(ORG, true, ADMIN, w.now().toISOString());
    }],
  ] as const)("does nothing while %s, and uses no place of the day", async (_name, stop) => {
    await researched("Marigold Dental");
    await stop();
    const run = await pass();
    expect(searches()).toHaveLength(0);
    expect(run.takes).toEqual([]);
  });

  it("does nothing while the ICP has no usable decision role (the claim would cancel every search, and each would use a place of the day)", async () => {
    store.icps.length = 0;
    await seedIcp(store, []);
    await researched("Marigold Dental");
    const run = await pass();
    expect(searches()).toHaveLength(0);
    expect(run.takes).toEqual([]);
  });

  it("does nothing when `search_daily` is 0 (switched off) or the day's allowance is used up", async () => {
    await researched("Marigold Dental");
    await setLimit(0);
    expect((await pass()).takes).toEqual([]);
    await setLimit(1);
    expect(await store.takeAutopilot(ORG, DAY_KEY, "searches_queued", 5)).toBe(true); // one place used already today
    expect((await pass()).takes).toEqual([]);
    expect(searches()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("what it queues", () => {
  it("queues ONE search for each researched company that has no contact, as the system, and counts and audits it with the company id only", async () => {
    const a = await researched("Marigold Dental");
    const b = await researched("Primrose Dental");
    const run = await pass();
    expect(searches().map((t) => t.company_id).sort()).toEqual([a, b].sort());
    for (const t of searches()) expect(t).toMatchObject({ state: "QUEUED", queued_by: null, contact_id: null, kind: "FIND_CONTACTS", draft_id: null });
    expect(run.counts).toEqual({ searches_queued: 2 });
    expect(run.takes).toEqual(["searches_queued", "searches_queued"]);
    expect((await store.readAutopilotDay(ORG, DAY_KEY)).searches_queued).toBe(2);
    const rows = auditsOf(store, "AUTOPILOT_SEARCH_QUEUED");
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => (r.details as { company_id: string }).company_id).sort()).toEqual([a, b].sort());
    for (const r of rows) {
      expect(r.actor).toBeNull();
      expect(Object.keys(r.details as object).sort()).toEqual(["actor_kind", "company_id"]);
      expect(r.details).toMatchObject({ actor_kind: "autopilot" });
    }
    expect(auditText(store)).not.toMatch(/Marigold|Primrose/); // the company's name is not in an audit row either
    expect(run.failures).toBe(0);
  });

  it("a second pass queues nothing new while the searches are live (no second search per company, no place used)", async () => {
    await researched("Marigold Dental");
    await pass();
    const again = await pass();
    expect(searches()).toHaveLength(1);
    expect(again.takes).toEqual([]);
    expect(again.counts).toEqual({});
  });

  it("is capped by `search_daily` per day: the allowance is spent one search at a time and the next day goes on", async () => {
    await setLimit(2);
    for (const name of ["One Dental", "Two Dental", "Three Dental", "Four Dental"]) await researched(name);
    const first = await pass();
    expect(first.counts).toEqual({ searches_queued: 2 });
    expect(searches()).toHaveLength(2);
    // a refused place ends the pass at once (the third take is refused, and nothing is queued)
    expect(first.takes).toEqual(["searches_queued", "searches_queued", "searches_queued"]);
    const same = await pass();
    expect(same.takes).toEqual([]); // the allowance is known to be used up: no further take
    expect(searches()).toHaveLength(2);
    // the companion took those two; the next day two more go
    for (const t of searches()) Object.assign(t, { state: "COMPLETED", finished_at: w.now().toISOString(), result_code: "FOUND" });
    w.advance(DAY);
    const nextDay = await pass({ day: "2026-12-16" });
    expect(nextDay.counts).toEqual({ searches_queued: 2 });
    expect(searches()).toHaveLength(4);
  });

  it("stops as soon as `more()` says stop (the time budget, a pause, a lost lease), before the next company", async () => {
    for (const name of ["One Dental", "Two Dental", "Three Dental"]) await researched(name);
    let calls = 0;
    const run = await pass({ more: () => (calls += 1) <= 1 });
    expect(searches()).toHaveLength(1);
    expect(run.more).toHaveBeenCalledTimes(2);
    expect(run.counts).toEqual({ searches_queued: 1 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("who is never searched for", () => {
  it("a company in Germany, with no country, suppressed, an existing client, a duplicate, on hold, or not researched yet", async () => {
    const de = await researched("Berlin Dental");
    store.companies.find((c) => c.id === de)!.country = "DE";
    const blank = await researched("Nowhere Dental");
    store.companies.find((c) => c.id === blank)!.country = "  ";
    for (const status of ["SUPPRESSED", "BLOCKED_EXISTING_CLIENT", "DUPLICATE", "ON_HOLD", "IMPORTED", "RESEARCHING"] as const) await seedCompany(store, ORG, `Status ${status}`, status);
    const run = await pass();
    expect(searches()).toHaveLength(0);
    expect(run.takes).toEqual([]);
  });

  it("the queue itself refuses them too (a second line): a person's list has them, the system's call is refused for Germany, no country and a blocked company", async () => {
    const de = await researched("Berlin Dental");
    store.companies.find((c) => c.id === de)!.country = "DE";
    const system = autopilotContext({ id: ORG, name: "Org A" });
    await expect(queueTask(system, { kind: "FIND_CONTACTS", company_id: de })).rejects.toMatchObject({ status: 409 });
    const suppressed = await seedCompany(store, ORG, "Suppressed Dental", "SUPPRESSED");
    await expect(queueTask(system, { kind: "FIND_CONTACTS", company_id: suppressed })).rejects.toMatchObject({ status: 409 });
    expect(searches()).toHaveLength(0);
  });

  it("a company that has a saved contact or a draft already", async () => {
    const withContact = await researched("Contacted Dental");
    seedContact(store, ORG, withContact, { slug: "someone-known-123" });
    const withDraft = await researched("Drafted Dental");
    seedDraft(store, ORG, withDraft, { state: "DRAFT_READY" });
    const run = await pass();
    expect(searches()).toHaveLength(0);
    expect(run.takes).toEqual([]);
  });

  it(`a company searched lately: a live search, a finished one within ${FIND_RETRY_DAYS} days (found or not), a failed one within ${FIND_FAILED_COOLDOWN_HOURS} hours; none of them uses up a place`, async () => {
    await setLimit(1);
    const live = await researched("Live Dental");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "QUEUED", company_id: live, contact_id: null, queued_by: null });
    const claimed = await researched("Claimed Dental");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "CLAIMED", company_id: claimed, contact_id: null, queued_by: null, device_id: store.id("de01de01"), lease_expires_at: new Date(w.now().getTime() + HOUR).toISOString() });
    const done = await researched("Done Dental");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "COMPLETED", company_id: done, contact_id: null, queued_by: null, finished_at: new Date(w.now().getTime() - (FIND_RETRY_DAYS - 1) * DAY).toISOString(), result_code: "NONE_FOUND" });
    const failed = await researched("Failed Dental");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "FAILED", company_id: failed, contact_id: null, queued_by: null, finished_at: new Date(w.now().getTime() - (FIND_FAILED_COOLDOWN_HOURS - 1) * HOUR).toISOString(), result_code: "TIMEOUT" });
    const person = await researched("Person Dental");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "NEEDS_PERSON", company_id: person, contact_id: null, queued_by: null, finished_at: new Date(w.now().getTime() - HOUR).toISOString(), needs_person_code: "CHALLENGE_SHOWN" });
    const free = await researched("Free Dental");
    const run = await pass();
    // the one place of the day went to the one company that could be searched
    expect(searches().filter((t) => t.state === "QUEUED" && t.queued_by === null).map((t) => t.company_id)).toContain(free);
    expect(run.takes).toEqual(["searches_queued"]);
    expect(run.counts).toEqual({ searches_queued: 1 });
  });

  it(`a company is searched again after ${FIND_RETRY_DAYS} days, after ${FIND_FAILED_COOLDOWN_HOURS} hours for a failed search, and a cancelled search never holds it back`, async () => {
    const old = await researched("Old Dental");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "COMPLETED", company_id: old, contact_id: null, queued_by: null, finished_at: new Date(w.now().getTime() - (FIND_RETRY_DAYS + 1) * DAY).toISOString(), result_code: "NONE_FOUND" });
    const failed = await researched("Failed Dental");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "FAILED", company_id: failed, contact_id: null, queued_by: null, finished_at: new Date(w.now().getTime() - (FIND_FAILED_COOLDOWN_HOURS + 1) * HOUR).toISOString(), result_code: "TIMEOUT" });
    const cancelled = await researched("Cancelled Dental");
    seedTask(store, ORG, { kind: "FIND_CONTACTS", state: "CANCELLED", company_id: cancelled, contact_id: null, queued_by: null, finished_at: new Date(w.now().getTime() - HOUR).toISOString(), result_code: "QUEUE_EXPIRED" });
    const run = await pass();
    expect(run.counts).toEqual({ searches_queued: 3 });
    expect(searches().filter((t) => t.state === "QUEUED").map((t) => t.company_id).sort()).toEqual([old, failed, cancelled].sort());
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("failures and privacy", () => {
  it("an unexpected error is counted as a failure, ends the pass and is logged with the error kind only; a plain refusal is skipped quietly", async () => {
    await researched("Marigold Dental");
    await researched("Primrose Dental");
    const spy = vi.spyOn(store, "insertTask").mockRejectedValueOnce(new RangeError("words that must not be logged: Marigold Dental https://www.linkedin.com/in/someone-secret-1"));
    const run = await pass();
    expect(run.failures).toBe(1);
    expect(run.counts).toEqual({});
    expect(spy).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual(["Autopilot: the people step could not queue a search (RangeError)."]);
    expect(logged().join(" ")).not.toMatch(/Marigold|linkedin|secret/);
    spy.mockRestore();
    // the next pass goes on; a company that became blocked between listing and queueing is a plain refusal and the next one is tried
    consoleSpies.forEach((s) => s.mockClear());
    const again = await pass();
    expect(again.failures).toBe(0);
    expect(again.counts).toEqual({ searches_queued: 2 });
    expect(logged()).toEqual([]);
  });

  it("no audit row, task row or log line holds a company's name, a contact's name or a link", async () => {
    await researched("Zephyr Dental Group");
    await pass();
    const everything = JSON.stringify([store.audits, store.linkedinTasks]) + logged().join(" ");
    for (const secret of ["Zephyr", "linkedin.com", "http"]) expect(everything, secret).not.toContain(secret);
  });
});
