/**
 * CR-018 phase F1, THE ROUTES AND HOW THE TICK RUNS (contract lib/contracts/autopilot.ts). Offline: the fake store, the real route handlers, no database, no network.
 *
 * Proved here: every role's access to settings, control, status, summary and the held list; the typed phrase that switches Autopilot on (and that nothing is saved without it, and that it
 * is never stored or audited); the pause and resume rules; the status states and what blocks the loop; paging and the plain refusals of the held list; the tick route's secret (not set up,
 * too short, wrong, missing, right; never echoed or logged); the companion's claim as a clock (once a minute for an organization, never for an organization that is off, never able to fail or
 * slow the claim); the in-process timer (only when asked, only once); and the instrumentation file that starts it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOPILOT_CONFIRMATION_PHRASE, AutopilotHeldList, AutopilotSettingsView, AutopilotStatus, AutopilotTickResult, ApiError as ApiErrorBody } from "@/lib/contracts";
import { POST as postControl } from "@/app/api/autopilot/control/route";
import { GET as getHeld } from "@/app/api/autopilot/held/route";
import { GET as getSettings, PUT as putSettings } from "@/app/api/autopilot/settings/route";
import { GET as getStatus } from "@/app/api/autopilot/status/route";
import { GET as getSummary } from "@/app/api/autopilot/summary/route";
import { POST as postTick } from "@/app/api/autopilot/tick/route";
import { register } from "../../instrumentation";
import { ADMIN, ADMIN_B, MINUTE, ORG, ORG_B, RESEARCHER, REVIEWER, as, newWorld, request, resetWorld, type World } from "../../tests/support/cr016";
import { autopilotOn, companionReady, contactFor, installDoubles, removeDoubles, seedIcpAndOffer, seedResearched } from "../../tests/support/cr018";
import {
  CLAIM_TICK_MIN_GAP_MS,
  TICK_NOT_CONFIGURED_MESSAGE,
  TICK_SECRET_MIN_LENGTH,
  TIMER_INTERVAL_MS,
  checkTickSecret,
  resetClaimTickMemory,
  setAutopilotTick,
  startAutopilotTimer,
  stopAutopilotTimer,
  timerWanted,
} from "./autopilot-runner";
import { TICK_FAILED_MESSAGE, resetAutopilotTickMemory } from "./autopilot-tick-service";
import type { FakeStore } from "./fake-store";
import { idlePersonaScoring } from "./persona-service";

let w: World;
let store: FakeStore;
let fetchSpy: ReturnType<typeof vi.spyOn>;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

const EMPTY_TICK: AutopilotTickResult = { organizations: 0, discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, held: 0, queued: 0, follow_ups_requested: 0, searches_queued: 0, contacts_found: 0, reply_checks_queued: 0, answers_written: 0, handed_over: 0, meetings_booked: 0 };
const SECRET = "tick-secret-0123456789-abcdef";

beforeEach(() => {
  w = newWorld();
  store = w.store;
  resetAutopilotTickMemory();
  resetClaimTickMemory();
  stopAutopilotTimer();
  fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
    throw new Error("the Autopilot must not call any other system");
  });
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(async () => {
  await idlePersonaScoring(50);
  expect(fetchSpy).not.toHaveBeenCalled();
  consoleSpies.forEach((s) => s.mockRestore());
  fetchSpy.mockRestore();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  stopAutopilotTimer();
  setAutopilotTick(null);
  resetWorld();
  removeDoubles();
});

const logged = (): string => JSON.stringify(consoleSpies.flatMap((s) => s.mock.calls));
const errorOf = async (res: Response): Promise<{ code: string; message: string }> => ApiErrorBody.parse(await res.json()).error;
const audits = (action: string) => store.audits.filter((a) => a.action === action);

const INPUT = { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 } as const;
const save = (body: unknown) => putSettings(request("PUT", body));
const control = (action: string) => postControl(request("POST", { action }));
const turnOn = (patch: Record<string, unknown> = {}) => save({ ...INPUT, enabled: true, confirmation: AUTOPILOT_CONFIRMATION_PHRASE, ...patch });
const status = async () => {
  const res = await getStatus();
  expect(res.status).toBe(200);
  return AutopilotStatus.parse(await res.json());
};

// =====================================================================================================================
describe("settings: who may read and write, and the typed phrase", () => {
  it("every signed-in role reads the defaults of an organization that never saved: off, not paused, High, the ceilings", async () => {
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      const res = await getSettings();
      expect(res.status).toBe(200);
      const view = AutopilotSettingsView.parse(await res.json());
      expect(view).toMatchObject({ enabled: false, min_band: "HIGH", paused: false, pause_reason: null, paused_at: null, updated_at: null, ceilings: { discovery_runs_per_day: 5, companies_per_day: 25 } });
    }
  });

  it("nobody signed in is refused with 401, and an organization never sees another's settings", async () => {
    as(store, null);
    expect((await getSettings()).status).toBe(401);
    expect((await save({ ...INPUT })).status).toBe(401);
    expect((await control("PAUSE")).status).toBe(401);
    expect((await getStatus()).status).toBe(401);
    expect((await getHeld(request("GET", undefined, "http://x/api/autopilot/held"))).status).toBe(401);
    // another organization's Admin turns it on; ours still reads off
    as(store, ADMIN_B);
    expect((await turnOn()).status).toBe(200);
    as(store, ADMIN);
    expect(AutopilotSettingsView.parse(await (await getSettings()).json()).enabled).toBe(false);
    expect(await store.getAutopilotSettings(ORG)).toBeNull();
    expect((await store.getAutopilotSettings(ORG_B))?.enabled).toBe(true);
  });

  it("a Researcher or a Reviewer cannot save settings or pause (403), and nothing is saved", async () => {
    for (const id of [RESEARCHER, REVIEWER]) {
      as(store, id);
      expect((await turnOn()).status).toBe(403);
      expect((await control("PAUSE")).status).toBe(403);
      expect((await control("RESUME")).status).toBe(403);
    }
    expect(await store.getAutopilotSettings(ORG)).toBeNull();
    expect(audits("AUTOPILOT_SETTINGS_SAVED")).toHaveLength(0);
  });

  it("switching on without the phrase, or with a wrong one, is 409 AUTOPILOT_CONFIRMATION_REQUIRED and nothing is saved", async () => {
    for (const confirmation of [undefined, "", "start autopilot", "START AUTOPILOT ", "yes"]) {
      const res = await save({ ...INPUT, enabled: true, ...(confirmation === undefined ? {} : { confirmation }) });
      expect(res.status).toBe(409);
      expect((await errorOf(res)).code).toBe("AUTOPILOT_CONFIRMATION_REQUIRED");
    }
    expect(await store.getAutopilotSettings(ORG)).toBeNull();
    expect(audits("AUTOPILOT_SETTINGS_SAVED")).toHaveLength(0);
  });

  it("with the phrase it switches on, and the answer and the audit row never hold the phrase; a number changed while on, and switching off, need no phrase", async () => {
    const res = await turnOn({ companies_per_day: 7 });
    expect(res.status).toBe(200);
    const view = AutopilotSettingsView.parse(await res.json());
    expect(view).toMatchObject({ enabled: true, companies_per_day: 7, paused: false });
    expect(view.updated_at).toBe(w.now().toISOString());
    expect(JSON.stringify(view)).not.toContain("confirmation");
    expect(JSON.stringify(store.autopilotSettings)).not.toContain(AUTOPILOT_CONFIRMATION_PHRASE);
    expect(audits("AUTOPILOT_SETTINGS_SAVED")[0]).toMatchObject({ actor: ADMIN, details: { enabled: true } });
    expect(JSON.stringify(store.audits)).not.toContain(AUTOPILOT_CONFIRMATION_PHRASE);

    // a number changes while on: no phrase
    expect((await save({ ...INPUT, enabled: true, companies_per_day: 9, min_band: "MEDIUM" })).status).toBe(200);
    expect(audits("AUTOPILOT_SETTINGS_SAVED")[1]!.details).toMatchObject({ changed: ["min_band", "companies_per_day"].sort((a, b) => ["enabled", "min_band", "discovery_runs_per_day", "companies_per_day", "follow_up_after_days"].indexOf(a) - ["enabled", "min_band", "discovery_runs_per_day", "companies_per_day", "follow_up_after_days"].indexOf(b)) });
    // off: no phrase; on again after being off needs it again
    expect((await save({ ...INPUT, enabled: false })).status).toBe(200);
    expect((await save({ ...INPUT, enabled: true })).status).toBe(409);
    expect((await turnOn()).status).toBe(200);
    expect(audits("AUTOPILOT_SETTINGS_SAVED")).toHaveLength(4);
  });

  it("every number is bounded by its ceiling (400 with the field), and unknown fields are refused", async () => {
    for (const patch of [{ discovery_runs_per_day: 6 }, { companies_per_day: 26 }, { follow_up_after_days: 0 }, { follow_up_after_days: 31 }, { companies_per_day: -1 }, { min_band: "LOW" }, { extra: 1 }]) {
      const res = await save({ ...INPUT, ...patch });
      expect(res.status, JSON.stringify(patch)).toBe(400);
      expect((await errorOf(res)).code).toBe("VALIDATION_FAILED");
    }
    expect((await save({ ...INPUT, discovery_runs_per_day: 0, companies_per_day: 0 })).status).toBe(200); // zero is allowed: it never starts one
    expect((await save({ ...INPUT, discovery_runs_per_day: 5, companies_per_day: 25, follow_up_after_days: 30 })).status).toBe(200);
  });

  it("the audit row of a save names the fields that changed and never a value", async () => {
    await turnOn();
    expect((audits("AUTOPILOT_SETTINGS_SAVED")[0]!.details as { changed: string[] }).changed).toEqual(["created"]);
    await save({ ...INPUT, enabled: true, follow_up_after_days: 9 });
    expect(audits("AUTOPILOT_SETTINGS_SAVED")[1]!.details).toEqual({ changed: ["follow_up_after_days"], enabled: true });
  });
});

// =====================================================================================================================
describe("control: pause and resume", () => {
  it("pause and resume are the Admin's, idempotent, audited once, and resume is refused while Autopilot is off", async () => {
    const off = await control("RESUME");
    expect(off.status).toBe(409);
    expect((await errorOf(off)).code).toBe("CONFLICT");
    // pausing while never set up saves a paused row and says so
    expect((await control("PAUSE")).status).toBe(200);
    expect(audits("AUTOPILOT_PAUSED")).toHaveLength(1);
    expect((await control("RESUME")).status).toBe(409); // still off
    expect((await turnOn()).status).toBe(200);
    expect(AutopilotSettingsView.parse(await (await getSettings()).json())).toMatchObject({ enabled: true, paused: true, pause_reason: "MANUAL" }); // the pause survives switching on
    const resumed = AutopilotSettingsView.parse(await (await control("RESUME")).json());
    expect(resumed).toMatchObject({ paused: false, pause_reason: null, paused_at: null });
    expect(audits("AUTOPILOT_RESUMED")).toHaveLength(1);
    expect((await control("RESUME")).status).toBe(200); // twice: nothing changes, nothing more is audited
    expect(audits("AUTOPILOT_RESUMED")).toHaveLength(1);
    const paused = AutopilotSettingsView.parse(await (await control("PAUSE")).json());
    expect(paused).toMatchObject({ paused: true, pause_reason: "MANUAL", paused_at: w.now().toISOString() });
    await control("PAUSE");
    expect(audits("AUTOPILOT_PAUSED")).toHaveLength(2);
    expect((await postControl(request("POST", { action: "KILL" }))).status).toBe(400);
    expect((await postControl(request("POST", {}))).status).toBe(400);
  });
});

// =====================================================================================================================
describe("status and summary", () => {
  it("OFF, PAUSED, BLOCKED and RUNNING, with what blocks the loop", async () => {
    expect(await status()).toMatchObject({ state: "OFF", held_total: 0, waiting_for_contact: 0, last_tick_at: null });
    await autopilotOn(store);
    // LinkedIn is switched off and no computer is paired
    expect(await status()).toMatchObject({ state: "BLOCKED", blocked_by: ["LINKEDIN_OFF", "NO_DEVICE"] });
    await companionReady(store);
    as(store, ADMIN);
    expect(await status()).toMatchObject({ state: "RUNNING", blocked_by: [] });
    await control("PAUSE");
    expect(await status()).toMatchObject({ state: "PAUSED" });
    await control("RESUME");
    const { api } = await import("../../tests/support/cr016");
    await api.control("KILL");
    expect(await status()).toMatchObject({ state: "BLOCKED", blocked_by: ["LINKEDIN_KILL_SWITCH"] });
    await api.control("CLEAR_KILL");
    await api.control("PAUSE");
    expect(await status()).toMatchObject({ state: "BLOCKED", blocked_by: ["LINKEDIN_PAUSED"] });
  });

  it("every role reads the status and the summary; the summary of a day that has no numbers is zeros; a wrong day is 400", async () => {
    await autopilotOn(store);
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      expect((await getStatus()).status).toBe(200);
      const res = await getSummary(request("GET", undefined, "http://x/api/autopilot/summary"));
      expect(res.status).toBe(200);
    }
    const none = await (await getSummary(request("GET", undefined, "http://x/api/autopilot/summary?day=2026-01-01"))).json();
    expect(none).toEqual({
      day: "2026-01-01",
      numbers: { discovery_runs: 0, companies_started: 0, drafts_written: 0, released: 0, held: 0, queued: 0, follow_ups_requested: 0, searches_queued: 0, contacts_found: 0, replies_read: 0, answers_written: 0, handed_over: 0, meetings_booked: 0 },
    });
    for (const day of ["tomorrow", "2026-13-40", "26-01-01", ""]) {
      expect((await getSummary(request("GET", undefined, `http://x/api/autopilot/summary?day=${day}`))).status, day).toBe(400);
    }
    expect(JSON.stringify(none)).not.toMatch(/org_id|user/);
  });

  it("the numbers and the held list belong to the signed-in organization only", async () => {
    await autopilotOn(store);
    await store.takeAutopilot(ORG, "2026-12-15", "released", 5);
    await store.takeAutopilot(ORG_B, "2026-12-15", "released", 5);
    await store.takeAutopilot(ORG_B, "2026-12-15", "released", 5);
    as(store, ADMIN);
    expect((await status()).today.released).toBe(1);
    as(store, ADMIN_B);
    expect((await status()).today.released).toBe(2);
  });
});

// =====================================================================================================================
describe("the held list", () => {
  const seedHeld = async (n: number): Promise<string[]> => {
    installDoubles();
    await seedIcpAndOffer(store);
    const ids: string[] = [];
    for (let i = 0; i < n; i += 1) {
      const c = await seedResearched(store, { name: `Held Dental ${i}` });
      const row = {
        id: store.id("0d0d0d0d"),
        org_id: ORG,
        company_id: c.id,
        version: 1,
        sequence: 1,
        parent_draft_id: null,
        subject: null,
        segments: [],
        validator_result: null,
        evidence: [],
        state: "DRAFT_READY",
        requested_by: null,
        approved_by: null,
        approved_at: null,
        approved_via: null,
        consent_confirmed_by: null,
        consent_confirmed_at: null,
        rejection_reason: null,
        rejected_by: null,
        rejected_at: null,
        revoked_at: null,
        exported_at: null,
        created_at: new Date(w.now().getTime() + i * 1000).toISOString(),
      } as never;
      store.drafts.push(row);
      ids.push((row as { id: string }).id);
      await store.saveAutopilotDecision(ORG, { draft_id: ids[i]!, decision: "HELD", reasons: ["NO_CONTACT"], band: null, overall: null, draft_kind: "FIRST", at: new Date(w.now().getTime() + i * 1000).toISOString() });
    }
    return ids;
  };
  const page = async (qs = "", as_: string = REVIEWER) => {
    as(store, as_);
    return getHeld(request("GET", undefined, `http://x/api/autopilot/held${qs}`));
  };

  it("a Researcher gets 403; a Reviewer and an Admin read it", async () => {
    await seedHeld(1);
    expect((await page("", RESEARCHER)).status).toBe(403);
    expect((await page("", REVIEWER)).status).toBe(200);
    expect((await page("", ADMIN)).status).toBe(200);
  });

  it("pages in order with a cursor, never repeating or skipping a draft, and says the total", async () => {
    const ids = await seedHeld(5);
    const first = AutopilotHeldList.parse(await (await page("?limit=2")).json());
    expect(first.total).toBe(5);
    expect(first.items).toHaveLength(2);
    expect(first.next_cursor).not.toBeNull();
    const second = AutopilotHeldList.parse(await (await page(`?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`)).json());
    const third = AutopilotHeldList.parse(await (await page(`?limit=2&cursor=${encodeURIComponent(second.next_cursor!)}`)).json());
    expect(third.items).toHaveLength(1);
    expect(third.next_cursor).toBeNull();
    const seen = [...first.items, ...second.items, ...third.items].map((i) => i.draft_id);
    expect(new Set(seen).size).toBe(5);
    expect([...seen].sort()).toEqual([...ids].sort());
    expect(JSON.stringify([first, second, third])).not.toMatch(/subject|segments|requested_by|approved_by|consent_confirmed_by|rejected_by/);
  });

  it("a made-up cursor or limit is 400; a draft another organization holds is never listed", async () => {
    await seedHeld(1);
    expect((await page("?cursor=%%%")).status).toBe(400);
    expect((await page("?cursor=bm9wZQ")).status).toBe(400);
    expect((await page("?limit=0")).status).toBe(400);
    expect((await page("?limit=51")).status).toBe(400);
    expect((await page("?limit=abc")).status).toBe(400);
    as(store, ADMIN_B);
    const other = AutopilotHeldList.parse(await (await getHeld(request("GET", undefined, "http://x/api/autopilot/held"))).json());
    expect(other).toEqual({ items: [], next_cursor: null, total: 0 });
  });

  it("a draft that is no longer waiting (a person approved or rejected it) drops off the list", async () => {
    const [id] = await seedHeld(2);
    store.drafts.find((x) => x.id === id)!.state = "REJECTED";
    expect(AutopilotHeldList.parse(await (await page()).json()).total).toBe(1);
  });
});

// =====================================================================================================================
describe("the tick route: only a scheduler with the secret", () => {
  const call = (authorization?: string) => postTick(request("POST", undefined, "http://x/api/autopilot/tick", authorization ? { authorization } : {}));

  it("no secret on the server: 503 AUTOPILOT_TICK_NOT_CONFIGURED, and nothing runs, even for a caller who sends a header", async () => {
    const spy = vi.fn(async () => EMPTY_TICK);
    setAutopilotTick(spy);
    vi.stubEnv("AUTOPILOT_TICK_SECRET", "");
    for (const header of [undefined, "Bearer anything-at-all-123456", "Bearer "]) {
      const res = await call(header);
      expect(res.status).toBe(503);
      expect(await errorOf(res)).toEqual({ code: "AUTOPILOT_TICK_NOT_CONFIGURED", message: TICK_NOT_CONFIGURED_MESSAGE });
    }
    expect(spy).not.toHaveBeenCalled();
    expect(store.audits).toHaveLength(0);
  });

  it("a secret shorter than the minimum counts as not set", async () => {
    vi.stubEnv("AUTOPILOT_TICK_SECRET", "x".repeat(TICK_SECRET_MIN_LENGTH - 1));
    expect((await call(`Bearer ${"x".repeat(TICK_SECRET_MIN_LENGTH - 1)}`)).status).toBe(503);
    vi.stubEnv("AUTOPILOT_TICK_SECRET", "x".repeat(TICK_SECRET_MIN_LENGTH));
    expect((await call(`Bearer ${"x".repeat(TICK_SECRET_MIN_LENGTH)}`)).status).toBe(200);
  });

  it("a missing, malformed or wrong header is 401 and never says why; a signed-in person's session does not help", async () => {
    vi.stubEnv("AUTOPILOT_TICK_SECRET", SECRET);
    as(store, ADMIN);
    for (const header of [undefined, "", SECRET, `Basic ${SECRET}`, `Bearer`, `Bearer ${SECRET}x`, `Bearer ${SECRET.slice(0, -1)}`, `Bearer  ${SECRET}`, `bearer ${SECRET}`, `Bearer ${SECRET} extra`]) {
      const res = await call(header);
      expect(res.status, String(header)).toBe(401);
      expect((await errorOf(res)).code).toBe("UNAUTHENTICATED");
    }
    expect(logged()).not.toContain(SECRET);
  });

  it("the right secret runs one pass and answers counts only; the secret is never in the body, the audit or a log line", async () => {
    vi.stubEnv("AUTOPILOT_TICK_SECRET", SECRET);
    await autopilotOn(store);
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(AutopilotTickResult.parse(body)).toMatchObject({ organizations: 1 });
    expect(Object.keys(body).sort()).toEqual(Object.keys(EMPTY_TICK).sort());
    expect(JSON.stringify(body) + JSON.stringify(store.audits) + logged()).not.toContain(SECRET);
    expect(audits("AUTOPILOT_TICK")).toHaveLength(0); // a pass that did nothing leaves no audit row
    // an organization that is off is not touched
    await store.saveAutopilotSettings(ORG, { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 }, ADMIN, w.now().toISOString());
    expect(AutopilotTickResult.parse(await (await call(`Bearer ${SECRET}`)).json()).organizations).toBe(0);
  });

  it("when the organizations cannot be listed the route answers 500 with one fixed sentence and no detail (never 200 with zeros); the log line has the error kind only", async () => {
    vi.stubEnv("AUTOPILOT_TICK_SECRET", SECRET);
    await autopilotOn(store);
    vi.spyOn(store, "listActiveAutopilotOrgs").mockRejectedValue(new Error("the database said Zephyrwood"));
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(500);
    expect(await errorOf(res)).toEqual({ code: "INTERNAL", message: TICK_FAILED_MESSAGE });
    expect(logged()).toContain("Autopilot: the tick could not list organizations (Error).");
    expect(logged()).not.toContain("Zephyrwood");
    expect(logged()).not.toContain(SECRET);
    expect(audits("AUTOPILOT_TICK")).toHaveLength(0);
  });

  it("checkTickSecret compares in constant time with hashes: the same outcome for any length of guess", () => {
    const env = { AUTOPILOT_TICK_SECRET: SECRET };
    expect(() => checkTickSecret(`Bearer ${SECRET}`, env)).not.toThrow();
    for (const guess of ["a", "a".repeat(200), SECRET.toUpperCase()]) expect(() => checkTickSecret(`Bearer ${guess}`, env)).toThrow(/This call is not allowed/);
    expect(() => checkTickSecret(null, env)).toThrow(/This call is not allowed/);
    expect(() => checkTickSecret(`Bearer ${SECRET}`, {})).toThrow(/not set up/);
  });
});

// =====================================================================================================================
describe("the companion's claim is a clock: once a minute for an organization, never able to fail or slow the claim", () => {
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  };

  it("a claim for an organization whose Autopilot is on starts one tick for that organization; at most one a minute; again after the minute", async () => {
    await autopilotOn(store);
    const companion = await companionReady(store);
    const spy = vi.fn(async () => EMPTY_TICK);
    setAutopilotTick(spy);
    expect((await companion.claim()).status).toBe(200);
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(ORG);
    for (let i = 0; i < 3; i += 1) await companion.claim();
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    w.advance(CLAIM_TICK_MIN_GAP_MS - 1);
    await companion.claim();
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    w.advance(1);
    await companion.claim();
    await settle();
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("a claim also removes expired reply texts, at most once a minute, even for an organization whose Autopilot is off or paused (review 2026-12-16)", async () => {
    const companion = await companionReady(store); // Autopilot is NOT on for this organization
    const purge = vi.spyOn(store, "purgeExpiredReplies").mockResolvedValue(0);
    expect((await companion.claim()).status).toBe(200);
    await settle();
    expect(purge).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 3; i += 1) await companion.claim();
    await settle();
    expect(purge).toHaveBeenCalledTimes(1);
    w.advance(CLAIM_TICK_MIN_GAP_MS);
    await companion.claim();
    await settle();
    expect(purge).toHaveBeenCalledTimes(2);
    purge.mockRestore();
  });

  it("a rehearsal claim changes nothing, so it never starts a tick; a real claim right after does", async () => {
    await autopilotOn(store);
    const companion = await companionReady(store);
    const spy = vi.fn(async () => EMPTY_TICK);
    setAutopilotTick(spy);
    expect((await companion.claim(true)).status).toBe(200);
    await settle();
    expect(spy).not.toHaveBeenCalled();
    expect((await companion.claim()).status).toBe(200);
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(ORG);
  });

  it("an organization whose Autopilot is off, paused or never set up never ticks from a claim", async () => {
    const companion = await companionReady(store);
    const spy = vi.fn(async () => EMPTY_TICK);
    setAutopilotTick(spy);
    await companion.claim(); // never set up
    await autopilotOn(store);
    await store.setAutopilotPause(ORG, { reason: "MANUAL" }, ADMIN, w.now().toISOString());
    w.advance(MINUTE * 2);
    await companion.claim(); // paused
    await store.setAutopilotPause(ORG, null, ADMIN, w.now().toISOString());
    await store.saveAutopilotSettings(ORG, { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 }, ADMIN, w.now().toISOString());
    w.advance(MINUTE * 2);
    await companion.claim(); // off
    await settle();
    expect(spy).not.toHaveBeenCalled();
  });

  it("a tick that throws gives a normal claim and one fixed warning with the error kind only", async () => {
    await autopilotOn(store);
    const companion = await companionReady(store);
    setAutopilotTick(async () => {
      throw new TypeError("secret words about Zephyrwood");
    });
    const res = await companion.claim();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ task: null });
    await settle();
    expect(consoleSpies[3]!.mock.calls).toEqual([]);
    expect(consoleSpies[2]!.mock.calls).toEqual([["Autopilot: the tick started by the companion's claim failed (TypeError)."]]);
    expect(logged()).not.toContain("Zephyrwood");
  });

  it("a claim does not wait for the tick: a tick that never ends still gives an answer", async () => {
    await autopilotOn(store);
    const companion = await companionReady(store);
    setAutopilotTick(() => new Promise<AutopilotTickResult>(() => undefined));
    const res = await Promise.race([companion.claim(), new Promise<"late">((resolve) => setTimeout(() => resolve("late"), 2000))]);
    expect(res).not.toBe("late");
    expect((res as Response).status).toBe(200);
  });

  it("the real tick runs from a claim: a researched company with a connected contact gets its draft written", async () => {
    installDoubles();
    await seedIcpAndOffer(store);
    const c = await seedResearched(store);
    contactFor(store, c.id);
    await autopilotOn(store);
    const companion = await companionReady(store);
    setAutopilotTick(null); // the real one
    await companion.claim();
    await vi.waitFor(() => expect(store.drafts.filter((x) => x.company_id === c.id)).toHaveLength(1), { timeout: 3000 });
    await idlePersonaScoring();
  });
});

// =====================================================================================================================
describe("the in-process timer and instrumentation", () => {
  it("timerWanted is true only for AUTOPILOT_TICK=inprocess (any case, trimmed)", () => {
    expect(timerWanted({})).toBe(false);
    expect(timerWanted({ AUTOPILOT_TICK: "" })).toBe(false);
    expect(timerWanted({ AUTOPILOT_TICK: "route" })).toBe(false);
    expect(timerWanted({ AUTOPILOT_TICK: "true" })).toBe(false);
    expect(timerWanted({ AUTOPILOT_TICK: "inprocess" })).toBe(true);
    expect(timerWanted({ AUTOPILOT_TICK: "  InProcess " })).toBe(true);
  });

  it("starts one timer that runs one tick a minute, never two timers, and stops", async () => {
    vi.useFakeTimers();
    const spy = vi.fn(async () => EMPTY_TICK);
    setAutopilotTick(spy);
    expect(startAutopilotTimer({})).toBe(false);
    expect(startAutopilotTimer({ AUTOPILOT_TICK: "inprocess" })).toBe(true);
    expect(startAutopilotTimer({ AUTOPILOT_TICK: "inprocess" })).toBe(false); // a hot reload: still one
    await vi.advanceTimersByTimeAsync(TIMER_INTERVAL_MS - 1);
    expect(spy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(spy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(TIMER_INTERVAL_MS * 2);
    expect(spy).toHaveBeenCalledTimes(3);
    stopAutopilotTimer();
    await vi.advanceTimersByTimeAsync(TIMER_INTERVAL_MS * 3);
    expect(spy).toHaveBeenCalledTimes(3);
    expect(startAutopilotTimer({ AUTOPILOT_TICK: "inprocess" })).toBe(true); // can start again after a stop
  });

  it("a tick still running is not started again; a tick that throws is logged by kind and the timer goes on", async () => {
    vi.useFakeTimers();
    let release: (() => void) | undefined;
    let calls = 0;
    setAutopilotTick(
      () =>
        new Promise<AutopilotTickResult>((resolve, reject) => {
          calls += 1;
          release = () => (calls === 1 ? reject(new RangeError("words that must not be logged: Zephyrwood")) : resolve(EMPTY_TICK));
        }),
    );
    startAutopilotTimer({ AUTOPILOT_TICK: "inprocess" });
    await vi.advanceTimersByTimeAsync(TIMER_INTERVAL_MS * 3);
    expect(calls).toBe(1); // the first is still running
    release?.();
    await vi.advanceTimersByTimeAsync(TIMER_INTERVAL_MS);
    expect(calls).toBe(2);
    expect(consoleSpies[2]!.mock.calls).toEqual([["Autopilot: the timer's tick failed (RangeError)."]]);
    expect(logged()).not.toContain("Zephyrwood");
  });

  it("instrumentation starts the timer only on the node runtime with AUTOPILOT_TICK=inprocess", async () => {
    vi.useFakeTimers();
    const spy = vi.fn(async () => EMPTY_TICK);
    setAutopilotTick(spy);
    const timers = async () => {
      await vi.advanceTimersByTimeAsync(TIMER_INTERVAL_MS + 1);
      const n = spy.mock.calls.length;
      stopAutopilotTimer();
      spy.mockClear();
      return n;
    };
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("AUTOPILOT_TICK", "");
    await register();
    expect(await timers()).toBe(0);
    vi.stubEnv("NEXT_RUNTIME", "edge");
    vi.stubEnv("AUTOPILOT_TICK", "inprocess");
    await register();
    expect(await timers()).toBe(0);
    vi.stubEnv("NEXT_RUNTIME", "");
    await register();
    expect(await timers()).toBe(0);
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await register();
    expect(await timers()).toBe(1);
  });
});
