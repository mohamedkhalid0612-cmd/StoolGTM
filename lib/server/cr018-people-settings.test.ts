/**
 * CR-018 phase F2 to F4 (WS-BE-1), the SETTINGS and the NUMBERS the new work needs. Offline: the fake store and the real routes called directly, no database, no network.
 *
 * Autopilot settings: the three new switches (`find_contacts`, `read_replies`, `answer_replies`) and the booking link are saved by an Admin only, off and empty by default; a field a request leaves out
 * keeps the saved value; the link is normalized (https only, a host name, no user name, no port, no fragment, no space) and a link that does not normalize is refused with the plain sentence of the
 * contract; answering needs reading on and a saved link; switching reading off switches answering off; the audit row lists the NAMES of the fields that changed and never the link; switching a queueing
 * switch off takes back only that kind's system-queued tasks.
 * LinkedIn settings: the three new limits (`search_daily`, `search_hourly`, `reply_check_daily`) default to the contract's numbers, are saved within their ceilings and refused above them, and a request that
 * leaves one out keeps the saved value.
 * Numbers: the day's summary and the status carry the new numbers (zeros for a day with none); `replies_waiting` and `meetings_total` come from the tables and are left out when one cannot be read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTOPILOT_CONFIRMATION_PHRASE,
  AutopilotDaySummary,
  AutopilotSettingsView,
  AutopilotStatus,
  BOOKING_LINK_MAX_CHARS,
  BOOKING_LINK_MESSAGE,
  LINKEDIN_LIMIT_CEILINGS,
  LINKEDIN_LIMIT_DEFAULTS,
  LINKEDIN_SETTINGS_DEFAULTS,
  LinkedinSettingsView,
} from "@/lib/contracts";
import { GET as getSettings, PUT as putSettings } from "@/app/api/autopilot/settings/route";
import { GET as getStatus } from "@/app/api/autopilot/status/route";
import { GET as getSummary } from "@/app/api/autopilot/summary/route";
import { autopilotContext } from "./actor";
import { AUTOPILOT_ANSWER_NEEDS_LINK_MESSAGE, AUTOPILOT_ANSWER_NEEDS_READ_MESSAGE } from "./autopilot-settings-service";
import { queueTask } from "./linkedin-queue-service";
import type { FakeStore } from "./fake-store";
import { ADMIN, ORG, RESEARCHER, REVIEWER, api, as, auditsOf, enableCompanion, newWorld, request, resetWorld, seedCompany, type World } from "../../tests/support/cr016";

let w: World;
let store: FakeStore;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  w = newWorld();
  store = w.store;
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
  const logged = consoleSpies.flatMap((s) => s.mock.calls);
  consoleSpies.forEach((s) => s.mockRestore());
  resetWorld();
  expect(logged, "nothing logs").toEqual([]);
});

const BASE = { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5 } as const;
const LINK = "https://cal.com/acme/intro";
const save = (body: Record<string, unknown>) => putSettings(request("PUT", { ...BASE, ...body }));
const view = async (res: Response): Promise<AutopilotSettingsView> => AutopilotSettingsView.parse(await res.json());
const errorOf = async (res: Response) => ((await res.json()) as { error: { code: string; message: string; fields?: Record<string, string> } }).error;

// ---------------------------------------------------------------------------------------------------------------------
describe("Autopilot settings: the three switches and the booking link", () => {
  it("are off and empty before anything is saved, and every role can read them", async () => {
    for (const id of [ADMIN, REVIEWER, RESEARCHER]) {
      as(store, id);
      expect(await view(await getSettings())).toMatchObject({ find_contacts: false, read_replies: false, answer_replies: false, booking_link: null });
    }
  });

  it("only an Admin saves them: a Reviewer and a Researcher get 403 and nothing changes", async () => {
    for (const id of [REVIEWER, RESEARCHER]) {
      as(store, id);
      expect((await save({ find_contacts: true })).status).toBe(403);
    }
    as(store, ADMIN);
    expect(await view(await getSettings())).toMatchObject({ find_contacts: false });
  });

  it("saves each switch and the link, and a request that leaves them out keeps the saved values", async () => {
    as(store, ADMIN);
    const first = await view(await save({ find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK }));
    expect(first).toMatchObject({ find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK });
    // an older client sends none of the four: nothing is lost
    const second = await view(await save({ discovery_runs_per_day: 2 }));
    expect(second).toMatchObject({ discovery_runs_per_day: 2, find_contacts: true, read_replies: true, answer_replies: true, booking_link: LINK });
    // one switch alone
    const third = await view(await save({ find_contacts: false }));
    expect(third).toMatchObject({ find_contacts: false, read_replies: true, answer_replies: true, booking_link: LINK });
    // null removes the link: answering needs it, so that save is refused; first answering goes off
    const refused = await save({ booking_link: null });
    expect(refused.status).toBe(400);
    expect((await errorOf(refused)).fields?.answer_replies).toBe(AUTOPILOT_ANSWER_NEEDS_LINK_MESSAGE);
    const removed = await view(await save({ answer_replies: false, booking_link: null }));
    expect(removed).toMatchObject({ answer_replies: false, booking_link: null, read_replies: true });
  });

  it("normalizes the link (host in lower case, the query kept) and refuses what is not a safe https booking page with the contract's sentence", async () => {
    as(store, ADMIN);
    expect((await view(await save({ booking_link: "  https://Cal.COM/Acme/Intro?month=2026-12 " }))).booking_link).toBe("https://cal.com/Acme/Intro?month=2026-12");
    for (const bad of ["http://cal.com/acme", "cal.com/acme", "https://localhost/acme", "https://192.168.0.1/acme", "https://user:secret@cal.com/acme", "https://cal.com:8443/acme", "https://cal.com/acme#top", "https://cal.com/a b", "javascript:alert(1)", "https://nodot/acme", ""]) {
      const res = await save({ booking_link: bad });
      expect(res.status, bad).toBe(400);
      const e = await errorOf(res);
      expect(e.code).toBe("VALIDATION_FAILED");
      expect(e.fields?.booking_link, bad).toBe(BOOKING_LINK_MESSAGE);
    }
    // too long: the schema refuses it before the service
    expect((await save({ booking_link: `https://cal.com/${"a".repeat(BOOKING_LINK_MAX_CHARS)}` })).status).toBe(400);
    expect((await view(await getSettings())).booking_link).toBe("https://cal.com/Acme/Intro?month=2026-12"); // the refused ones changed nothing
  });

  it("answering needs reading on and a saved link, each refused with its own plain sentence; reading off switches answering off", async () => {
    as(store, ADMIN);
    const noRead = await save({ answer_replies: true, read_replies: false, booking_link: LINK });
    expect(noRead.status).toBe(400);
    expect((await errorOf(noRead)).fields?.answer_replies).toBe(AUTOPILOT_ANSWER_NEEDS_READ_MESSAGE);
    const noLink = await save({ answer_replies: true, read_replies: true });
    expect(noLink.status).toBe(400);
    expect((await errorOf(noLink)).fields?.answer_replies).toBe(AUTOPILOT_ANSWER_NEEDS_LINK_MESSAGE);
    expect(await view(await getSettings())).toMatchObject({ answer_replies: false, read_replies: false });
    const on = await view(await save({ answer_replies: true, read_replies: true, booking_link: LINK }));
    expect(on).toMatchObject({ answer_replies: true, read_replies: true });
    const off = await view(await save({ read_replies: false })); // answering goes off with it
    expect(off).toMatchObject({ read_replies: false, answer_replies: false, booking_link: LINK });
    for (const text of [AUTOPILOT_ANSWER_NEEDS_READ_MESSAGE, AUTOPILOT_ANSWER_NEEDS_LINK_MESSAGE]) {
      expect(text).not.toMatch(/—|https?:|@|\bAPI\b|\bJSON\b/); // plain words, no jargon, no em dash
    }
  });

  it("the audit row lists the NAMES of the fields that changed and never the link", async () => {
    as(store, ADMIN);
    await save({}); // the first save creates the row
    await save({ find_contacts: true, read_replies: true, booking_link: LINK });
    const rows = auditsOf(store, "AUTOPILOT_SETTINGS_SAVED");
    expect(rows).toHaveLength(2);
    const changed = (rows[1]!.details as { changed: string[] }).changed;
    expect(changed).toEqual(["find_contacts", "read_replies", "booking_link"]);
    expect(JSON.stringify(store.audits)).not.toContain("cal.com");
    await save({ find_contacts: true, read_replies: true, booking_link: LINK }); // nothing changed
    expect((auditsOf(store, "AUTOPILOT_SETTINGS_SAVED").at(-1)!.details as { changed: string[] }).changed).toEqual([]);
  });

  it("switching one queueing switch off takes back only that kind's system-queued tasks while Autopilot stays on", async () => {
    await enableCompanion(store, { window_start: "00:00", window_end: "23:59", weekdays_only: false });
    as(store, ADMIN);
    await save({ enabled: true, confirmation: AUTOPILOT_CONFIRMATION_PHRASE, find_contacts: true, read_replies: true });
    const system = autopilotContext({ id: ORG, name: "Org A" });
    const company = await seedCompany(store, ORG);
    const queued = await queueTask(system, { kind: "FIND_CONTACTS", company_id: company });
    expect(queued.state).toBe("QUEUED");
    // reading off: the search stays
    await save({ enabled: true, read_replies: false });
    expect(store.linkedinTasks.find((t) => t.id === queued.id)!.state).toBe("QUEUED");
    // finding off: the search is taken back with the fixed code
    await save({ enabled: true, find_contacts: false });
    expect(store.linkedinTasks.find((t) => t.id === queued.id)).toMatchObject({ state: "CANCELLED", result_code: "AUTOPILOT_STOPPED" });
    expect(await view(await getSettings())).toMatchObject({ enabled: true, find_contacts: false });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("LinkedIn settings: the three new limits", () => {
  const NEW_LIMITS = ["search_daily", "search_hourly", "reply_check_daily"] as const;
  const savedView = async (): Promise<LinkedinSettingsView> => LinkedinSettingsView.parse(await (await api.settings()).json());

  it("the settings view shows the three new ceilings next to the old ones, so the screen never hard-codes them", async () => {
    as(store, ADMIN);
    const { ceilings } = await savedView();
    expect(ceilings).toMatchObject({ search_daily: LINKEDIN_LIMIT_CEILINGS.search_daily, search_hourly: LINKEDIN_LIMIT_CEILINGS.search_hourly, reply_check_daily: LINKEDIN_LIMIT_CEILINGS.reply_check_daily });
    expect(ceilings).toMatchObject({ search_daily: 30, search_hourly: 6, reply_check_daily: 100, message_daily: LINKEDIN_LIMIT_CEILINGS.message_daily });
  });

  it("default to the contract's numbers before anything is saved and after a save that leaves them out", async () => {
    as(store, ADMIN);
    for (const key of NEW_LIMITS) expect((await savedView()).limits[key], key).toBe(LINKEDIN_LIMIT_DEFAULTS[key]);
    expect(LINKEDIN_LIMIT_DEFAULTS).toMatchObject({ search_daily: 15, search_hourly: 3, reply_check_daily: 40 });
    await enableCompanion(store, {}); // the helper saves the defaults, switched on
    for (const key of NEW_LIMITS) expect((await savedView()).limits[key], key).toBe(LINKEDIN_LIMIT_DEFAULTS[key]);
  });

  it("are saved within their ceilings (0 switches the kind off) and refused above them, by the schema and by the service", async () => {
    await enableCompanion(store, { limits: { search_daily: 7, search_hourly: 2, reply_check_daily: 0 } });
    expect((await savedView()).limits).toMatchObject({ search_daily: 7, search_hourly: 2, reply_check_daily: 0 });
    for (const key of NEW_LIMITS) {
      const body = { ...LINKEDIN_SETTINGS_DEFAULTS, enabled: true, limits: { ...(await savedView()).limits, [key]: LINKEDIN_LIMIT_CEILINGS[key] + 1 } };
      expect((await api.saveSettings(body)).status, key).toBe(400);
      const ok = await api.saveSettings({ ...body, limits: { ...body.limits, [key]: LINKEDIN_LIMIT_CEILINGS[key] } });
      expect(ok.status, key).toBe(200);
    }
    expect((await savedView()).limits).toMatchObject({ search_daily: 30, search_hourly: 6, reply_check_daily: 100 });
  });

  it("a request that leaves a new limit out keeps the saved value, and the audit row names only the limits that changed", async () => {
    await enableCompanion(store, { limits: { search_daily: 9 } });
    const { search_daily: _dropped, ...rest } = (await savedView()).limits;
    void _dropped;
    const res = await api.saveSettings({ ...LINKEDIN_SETTINGS_DEFAULTS, enabled: true, limits: { ...rest, message_daily: 10 } });
    expect(res.status).toBe(200);
    const after = await savedView();
    expect(after.limits.search_daily).toBe(9);
    expect(after.limits.message_daily).toBe(10);
    expect((auditsOf(store, "LINKEDIN_SETTINGS_SAVED").at(-1)!.details as { changed: string[] }).changed).toEqual(["limits.message_daily"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the numbers: the day's summary and the status", () => {
  it("a day with no numbers is thirteen zeros, and the day's counters are read back as taken", async () => {
    as(store, REVIEWER);
    const none = AutopilotDaySummary.parse(await (await getSummary(request("GET", undefined, "http://x/api/autopilot/summary?day=2026-01-01"))).json());
    expect(Object.keys(none.numbers).sort()).toEqual(
      ["answers_written", "companies_started", "contacts_found", "discovery_runs", "drafts_written", "follow_ups_requested", "handed_over", "held", "meetings_booked", "queued", "released", "replies_read", "searches_queued"].sort(),
    );
    expect(Object.values(none.numbers).every((n) => n === 0)).toBe(true);
    const day = "2026-12-15";
    for (const metric of ["searches_queued", "contacts_found", "replies_read", "answers_written", "handed_over", "meetings_booked"] as const) expect(await store.takeAutopilot(ORG, day, metric, 5)).toBe(true);
    expect(await store.takeAutopilot(ORG, day, "searches_queued", 1)).toBe(false); // the atomic limit holds for the new numbers too
    const today = AutopilotDaySummary.parse(await (await getSummary(request("GET", undefined, `http://x/api/autopilot/summary?day=${day}`))).json());
    expect(today.numbers).toMatchObject({ searches_queued: 1, contacts_found: 1, replies_read: 1, answers_written: 1, handed_over: 1, meetings_booked: 1, queued: 0 });
  });

  it("the status carries replies_waiting (replies handed to a person) and meetings_total (meetings recorded), counted from the tables; one that cannot be read is left out", async () => {
    as(store, REVIEWER);
    const base = AutopilotStatus.parse(await (await getStatus()).json());
    expect(base).toMatchObject({ replies_waiting: 0, meetings_total: 0 });
    const spy = vi.spyOn(store, "countRepliesByState").mockResolvedValue({ HANDED_OVER: 3 } as never);
    store.outreachMessages.push({ org_id: ORG, id: store.id("0a0a0a0a"), draft_id: store.id("0d0d0d0d"), company_id: await seedCompany(store, ORG), channel: "linkedin", sent_on: "2026-12-10", sent_by: null, outcome: "MEETING", outcome_at: w.now().toISOString(), outcome_by: null, follow_up_on: null, campaign_id: null, created_at: w.now().toISOString() } as never);
    expect(AutopilotStatus.parse(await (await getStatus()).json())).toMatchObject({ replies_waiting: 3, meetings_total: 1 });
    spy.mockRejectedValue(new Error("the replies table is not there yet"));
    const without = AutopilotStatus.parse(await (await getStatus()).json());
    expect(without.replies_waiting).toBeUndefined();
    expect(without.meetings_total).toBe(1);
    spy.mockRestore();
  });
});
