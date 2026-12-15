import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";
import { addDays } from "@/lib/contracts/dashboard";
import { NotificationItem, NotificationList, NOTIFICATION_PAGE_MAX, NOTIFICATION_WINDOW_DAYS, parseNotificationKey } from "@/lib/contracts/notifications";
import { ApiClientError, setApiBaseUrl } from "../api";
import { notificationsQuery, shellApi } from "../api-cr012-shell";
import { buildSeedFeed, followUpEvents, notificationsHandlers, NOTIFICATIONS_SEEDS, sampleUuid, viewFor, type StorageLike } from "./notifications";
import { mockToday } from "./outreach";
import { createHandlers } from "./handlers";
import { createMockDb, type MockOutreach } from "./state";

const NOW = Date.parse("2026-12-08T12:00:00.000Z");
const MIN = 60_000;
let clock = NOW;
const db = createMockDb({ signedIn: true });
const server = setupServer(...createHandlers(db));

const memoryStorage = (): StorageLike & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

/** The mock routes for one test: a fixed clock, no browser storage, the sample set asked for. They come before the others. */
function useFeed(seed: string | null, storage: StorageLike | null = null) {
  server.use(...notificationsHandlers(db, { seed, storage, now: () => clock }));
}

beforeAll(() => {
  setApiBaseUrl("http://localhost:3000");
  server.listen({ onUnhandledRequest: "error" });
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => {
  Object.assign(db, createMockDb({ signedIn: true }));
  clock = NOW;
});

describe("the board's feed (?mock-seed=notifications)", () => {
  it("10 events from the last 30 days, newest first, 3 unread, in the shape of the contract", async () => {
    useFeed("notifications");
    const list = await shellApi.listNotifications();
    expect(NotificationList.safeParse(list).success).toBe(true);
    expect(list.notifications).toHaveLength(10);
    expect(list.unread_count).toBe(3);
    expect(list.notifications.map((n) => n.read)).toEqual([false, false, false, true, true, true, true, true, true, true]);
    expect(list.window_days).toBe(NOTIFICATION_WINDOW_DAYS);
    expect(list.as_of).toBe(new Date(NOW).toISOString());
    expect(list.next_cursor).toBeNull();
    const times = list.notifications.map((n) => Date.parse(n.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(list.notifications.map((n) => n.kind).slice(0, 3)).toEqual(["research_finished", "import_finished", "discovery_finished"]);
  });

  it("names the person as the viewer sees them: you, a teammate, nobody for research", async () => {
    useFeed("notifications");
    const { notifications } = await shellApi.listNotifications();
    expect(notifications.find((n) => n.kind === "import_finished")?.actor).toBe("you");
    expect(notifications.find((n) => n.kind === "hold_placed")?.actor).toBe("teammate");
    expect(notifications.find((n) => n.kind === "research_finished")?.actor).toBeNull();
  });

  it("every key is kind:uuid and ends with the id of its row", async () => {
    useFeed("notifications");
    const { notifications } = await shellApi.listNotifications();
    for (const n of notifications) expect(parseNotificationKey(n.key)?.kind).toBe(n.kind);
    expect(notifications[0].key).toBe(`research_finished:${sampleUuid(1)}`);
  });

  it("unread_only leaves out what was read", async () => {
    useFeed("notifications");
    const list = await shellApi.listNotifications({ unread_only: true });
    expect(list.notifications).toHaveLength(3);
    expect(list.unread_count).toBe(3);
  });

  it("every role sees the same events (read marks are per person, not per role)", async () => {
    useFeed("notifications");
    db.roles = ["reviewer"];
    expect((await shellApi.listNotifications()).notifications).toHaveLength(10);
    db.roles = ["researcher"];
    expect((await shellApi.listNotifications()).unread_count).toBe(3);
  });

  it("adds the sample companies, so search and the row links have something to open", async () => {
    expect(db.companies).toHaveLength(0);
    useFeed("notifications");
    expect(db.companies.length).toBeGreaterThanOrEqual(9);
    const found = await shellApi.searchCompanies("hol");
    expect(found.map((c) => c.name)).toEqual(["Fernhollow Foods", "Holtby Cold Chain"]);
    const research = (await shellApi.listNotifications()).notifications.find((n) => n.kind === "research_finished");
    expect(research && "company" in research && db.companies.some((c) => c.id === research.company.id)).toBe(true);
  });
});

describe("the other sample sets", () => {
  it("lists the seeds the bell understands", () => {
    expect([...NOTIFICATIONS_SEEDS]).toEqual([
      "notifications",
      "notifications-empty",
      "notifications-read",
      "notifications-many",
      "notifications-arriving",
      "notifications-slow",
      "notifications-error",
    ]);
  });

  it("empty: nothing in the last 30 days", async () => {
    useFeed("notifications-empty");
    const list = await shellApi.listNotifications();
    expect(list.notifications).toEqual([]);
    expect(list.unread_count).toBe(0);
  });

  it("read: the same events, none unread", async () => {
    useFeed("notifications-read");
    const list = await shellApi.listNotifications();
    expect(list.notifications).toHaveLength(10);
    expect(list.unread_count).toBe(0);
    expect(list.notifications.every((n) => n.read)).toBe(true);
  });

  it("many: 120 unread, the first page has 50 and a cursor for the rest (the badge says 99+)", async () => {
    useFeed("notifications-many");
    const first = await shellApi.listNotifications();
    expect(first.unread_count).toBe(120);
    expect(first.notifications).toHaveLength(NOTIFICATION_PAGE_MAX);
    expect(first.next_cursor).toBe("50");
  });

  it("error: the list answers 500 and the client says so", async () => {
    useFeed("notifications-error");
    await expect(shellApi.listNotifications()).rejects.toMatchObject({ name: "ApiClientError", status: 500 });
  });

  it("arriving: the extra event shows only once its time has come", async () => {
    useFeed("notifications-arriving");
    expect((await shellApi.listNotifications()).notifications).toHaveLength(10);
    clock = NOW + 71_000;
    const later = await shellApi.listNotifications();
    expect(later.notifications).toHaveLength(11);
    expect(later.notifications[0].key).toBe(`research_finished:${sampleUuid(11)}`);
    expect(later.unread_count).toBe(4);
  });

  it("an unknown seed gives an empty feed", () => {
    expect(buildSeedFeed("nope", "u_1", NOW).events).toEqual([]);
    expect(viewFor(buildSeedFeed("notifications-empty", "u_1", NOW), "u_1", NOW)).toEqual({ items: [], unread: 0 });
  });

  it("events older than 30 days are not shown", () => {
    const feed = buildSeedFeed("notifications", "u_1", NOW);
    feed.events[9].at = new Date(NOW - 31 * 24 * 60 * MIN).toISOString();
    expect(viewFor(feed, "u_1", NOW).items).toHaveLength(9);
  });
});

describe("mark as read (per person: a cursor plus per-event marks)", () => {
  it("one key: the number drops by one and the event reads as read", async () => {
    useFeed("notifications");
    const key = `research_finished:${sampleUuid(1)}`;
    const result = await shellApi.markNotificationsRead([key]);
    expect(result.unread_count).toBe(2);
    expect(result.read_all_at).toBe(new Date(NOW - 90 * MIN).toISOString());
    const list = await shellApi.listNotifications();
    expect(list.notifications.find((n) => n.key === key)?.read).toBe(true);
    expect(list.unread_count).toBe(2);
  });

  it("marking the same key again changes nothing", async () => {
    useFeed("notifications");
    const key = `research_finished:${sampleUuid(1)}`;
    await shellApi.markNotificationsRead([key]);
    expect((await shellApi.markNotificationsRead([key])).unread_count).toBe(2);
  });

  it("an unknown key is a 404 for the whole call and writes nothing", async () => {
    useFeed("notifications");
    const good = `research_finished:${sampleUuid(1)}`;
    const unknown = `research_finished:${sampleUuid(999)}`;
    const err = await shellApi.markNotificationsRead([good, unknown]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiClientError);
    expect((err as ApiClientError).status).toBe(404);
    expect((await shellApi.listNotifications()).unread_count).toBe(3);
  });

  it("a key that is not kind:uuid is refused with 400", async () => {
    useFeed("notifications");
    const err = await shellApi.markNotificationsRead(["not-a-key"]).catch((e: unknown) => e);
    expect((err as ApiClientError).status).toBe(400);
  });

  it("an event that comes again with a new time (a run tried again) is unread again", async () => {
    const storage = memoryStorage();
    useFeed("notifications", storage);
    const key = `research_finished:${sampleUuid(1)}`;
    await shellApi.markNotificationsRead([key]);
    const feed = JSON.parse(storage.data.get("stoolgtm.mock.notifications.v1") as string);
    feed.events.find((e: { key: string }) => e.key === key).at = new Date(NOW - 2 * MIN).toISOString();
    const after = viewFor(feed, "u_1", NOW);
    expect(after.items.find((i) => i.key === key)?.read).toBe(false);
  });
});

describe("mark all as read", () => {
  it("clears the number and moves the cursor to the server's clock", async () => {
    useFeed("notifications");
    const result = await shellApi.markAllNotificationsRead();
    expect(result).toEqual({ unread_count: 0, read_all_at: new Date(NOW).toISOString() });
    const list = await shellApi.listNotifications();
    expect(list.notifications.every((n) => n.read)).toBe(true);
  });

  it("a browser clock ahead of the server cannot hide later events: up_to is capped at the server's clock", async () => {
    useFeed("notifications-arriving");
    const result = await shellApi.markAllNotificationsRead(new Date(NOW + 10 * 60 * MIN).toISOString());
    expect(result.read_all_at).toBe(new Date(NOW).toISOString());
    clock = NOW + 71_000;
    const list = await shellApi.listNotifications();
    expect(list.unread_count).toBe(1); // only the event that arrived after
    expect(list.notifications[0].read).toBe(false);
  });

  it("the cursor only moves forward", async () => {
    useFeed("notifications");
    await shellApi.markAllNotificationsRead();
    const again = await shellApi.markAllNotificationsRead(new Date(NOW - 5 * 60 * MIN).toISOString());
    expect(again.read_all_at).toBe(new Date(NOW).toISOString());
  });

  it("a body with something else in it is refused", async () => {
    useFeed("notifications");
    const res = await fetch("http://localhost:3000/api/notifications/read-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ up_to: "yesterday" }) });
    expect(res.status).toBe(400);
  });
});

describe("signed out", () => {
  it("every route answers 401", async () => {
    useFeed("notifications");
    db.signedIn = false;
    await expect(shellApi.listNotifications()).rejects.toMatchObject({ status: 401 });
    await expect(shellApi.markAllNotificationsRead()).rejects.toMatchObject({ status: 401 });
    await expect(shellApi.markNotificationsRead([`research_finished:${sampleUuid(1)}`])).rejects.toMatchObject({ status: 401 });
  });
});

describe("storage: a sample set is applied only on empty storage", () => {
  it("keeps what the person did between page loads and does not apply a second set over it", async () => {
    const storage = memoryStorage();
    useFeed("notifications", storage);
    await shellApi.markAllNotificationsRead();
    expect(storage.data.size).toBe(1);

    server.resetHandlers();
    useFeed("notifications-many", storage); // a new page load with another seed in the address
    const list = await shellApi.listNotifications();
    expect(list.notifications).toHaveLength(10);
    expect(list.unread_count).toBe(0);
  });

  it("starts with an empty bell when there is no seed and nothing stored", async () => {
    useFeed(null);
    const list = await shellApi.listNotifications();
    expect(list.notifications).toEqual([]);
    expect(db.companies).toHaveLength(0); // no sample companies without a seed
  });

  it("does not add sample companies when the mock already has companies", () => {
    db.companies = [{ ...buildCompany("c_mine", "Mine Ltd") }];
    useFeed("notifications");
    expect(db.companies.map((c) => c.id)).toEqual(["c_mine"]);
  });

  it("an unreadable stored value starts again from the seed", async () => {
    const storage = memoryStorage();
    storage.setItem("stoolgtm.mock.notifications.v1", "{not json");
    useFeed("notifications", storage);
    expect((await shellApi.listNotifications()).unread_count).toBe(3);
  });
});

describe("follow-up reminders (CR-015 phase B): worked out from the sent messages, never stored", () => {
  const today = () => mockToday(new Date(NOW));
  const FU_ID = (n: number) => `00000000-0000-4000-9000-${n.toString(16).padStart(12, "0")}`;

  /** A sent message of the mock organization, with its company. `followUpIn` counts days from the viewer's today (negative: already passed). */
  function sent(n: number, over: Partial<MockOutreach> & { followUpIn?: number | null; name?: string } = {}): MockOutreach {
    const { followUpIn = -1, name = `Sent Company ${n}`, ...rest } = over;
    const company = { ...buildCompany(`co_fu_${n}`, name) };
    db.companies.push(company);
    const row: MockOutreach = {
      id: FU_ID(n),
      draft_id: `d_fu_${n}`,
      company_id: company.id,
      channel: "email",
      sent_on: addDays(today(), -9),
      sent_by: "u_1",
      outcome: null,
      outcome_at: null,
      follow_up_on: followUpIn === null ? null : addDays(today(), followUpIn),
      created_at: new Date(NOW - 9 * 24 * 60 * MIN).toISOString(),
      ...rest,
    };
    (db.outreach ??= []).push(row);
    return row;
  }

  const kinds = async () => (await shellApi.listNotifications()).notifications.filter((n) => n.kind === "follow_up_due");

  it("a message whose follow-up date has arrived and that has no outcome is one unread item, in the shape of the contract", async () => {
    sent(1, { followUpIn: -1, name: "Harbour Cold Chain", channel: "linkedin" });
    useFeed(null);
    const list = await shellApi.listNotifications();
    expect(NotificationList.safeParse(list).success).toBe(true);
    expect(list.unread_count).toBe(1);
    const [item] = list.notifications;
    expect(item).toMatchObject({
      kind: "follow_up_due",
      key: `follow_up_due:${FU_ID(1)}`,
      read: false,
      actor: null,
      company: { id: "co_fu_1", name: "Harbour Cold Chain" },
      outreach_id: FU_ID(1),
      channel: "linkedin",
      follow_up_on: addDays(today(), -1),
    });
    // At the follow-up date as a UTC midnight, as the contract says.
    expect(item.at).toBe(`${addDays(today(), -1)}T00:00:00.000Z`);
    expect(NotificationItem.safeParse(item).success).toBe(true);
  });

  it("a date of today is due; a later date, no date and a date that does not exist yet are not", async () => {
    sent(1, { followUpIn: 0 });
    sent(2, { followUpIn: 1 });
    sent(3, { followUpIn: null });
    useFeed(null);
    expect((await kinds()).map((n) => n.key)).toEqual([`follow_up_due:${FU_ID(1)}`]);
  });

  it("an outcome takes it away, whatever the outcome: only 'no outcome yet' is due", async () => {
    sent(1, { outcome: "NO_REPLY", outcome_at: new Date(NOW).toISOString() });
    sent(2, { outcome: "REPLIED", outcome_at: new Date(NOW).toISOString() });
    sent(3, {});
    useFeed(null);
    expect((await kinds()).map((n) => n.key)).toEqual([`follow_up_due:${FU_ID(3)}`]);
  });

  it("follows the sent message: a new outcome, a cleared date or a later date takes the item away at once", async () => {
    const a = sent(1);
    const b = sent(2);
    const c = sent(3);
    useFeed(null);
    expect((await kinds())).toHaveLength(3);
    a.outcome = "MEETING";
    b.follow_up_on = null;
    c.follow_up_on = addDays(today(), 4);
    expect(await kinds()).toHaveLength(0);
    expect((await shellApi.listNotifications()).unread_count).toBe(0);
    b.follow_up_on = addDays(today(), -2); // a date set again, in the past of the mock's day: due again
    expect((await kinds()).map((n) => n.key)).toEqual([`follow_up_due:${FU_ID(2)}`]);
  });

  it("only dates inside the 30-day window are listed; an older due date stays on the Outreach page", async () => {
    sent(1, { followUpIn: -(NOTIFICATION_WINDOW_DAYS - 2) });
    sent(2, { followUpIn: -(NOTIFICATION_WINDOW_DAYS + 5) });
    useFeed(null);
    expect((await kinds()).map((n) => n.key)).toEqual([`follow_up_due:${FU_ID(1)}`]);
  });

  it("is listed with the other events, newest first, and counts in the badge", async () => {
    sent(1, { followUpIn: -1 });
    useFeed("notifications-empty"); // nobody has read anything yet
    const list = await shellApi.listNotifications();
    expect(list.notifications.map((n) => n.kind)).toEqual(["follow_up_due"]);
    expect(list.unread_count).toBe(1);

    // Among the board's events (the person has read everything up to 90 minutes ago): a reminder dated before that is already read, like any older event.
    server.resetHandlers();
    useFeed("notifications");
    const mixed = await shellApi.listNotifications();
    expect(mixed.notifications).toHaveLength(11);
    expect(mixed.unread_count).toBe(3);
    const times = mixed.notifications.map((n) => Date.parse(n.at));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(mixed.notifications.find((n) => n.kind === "follow_up_due")?.read).toBe(true);
  });

  it("every role sees it, and a company that is gone leaves no item", async () => {
    sent(1);
    const orphan = sent(2);
    db.companies = db.companies.filter((c) => c.id !== orphan.company_id);
    useFeed(null);
    for (const role of ["admin", "reviewer", "researcher"] as const) {
      db.roles = [role];
      expect((await kinds()).map((n) => n.key)).toEqual([`follow_up_due:${FU_ID(1)}`]);
    }
  });

  it("can be marked read: the number drops, and it stays read until the date moves", async () => {
    const row = sent(1);
    useFeed(null);
    const key = `follow_up_due:${FU_ID(1)}`;
    expect((await shellApi.markNotificationsRead([key])).unread_count).toBe(0);
    expect((await kinds())[0].read).toBe(true);
    // The date is moved to another day that has also arrived: a new `at`, so it is unread again.
    row.follow_up_on = addDays(today(), -2);
    const again = await kinds();
    expect(again[0]).toMatchObject({ key, read: false, follow_up_on: addDays(today(), -2) });
  });

  it("'Mark all as read' reads it; a reminder for a later date arrives unread", async () => {
    const row = sent(1);
    useFeed(null);
    await shellApi.markAllNotificationsRead();
    expect((await shellApi.listNotifications()).unread_count).toBe(0);
    expect((await kinds())[0].read).toBe(true);
    row.follow_up_on = addDays(today(), 3);
    clock = NOW + 4 * 24 * 60 * MIN; // three days pass
    const later = await kinds();
    expect(later).toHaveLength(1);
    expect(later[0].read).toBe(false);
  });

  it("an unknown follow-up key is a 404 like any other, and a key of a message that is no longer due is unknown", async () => {
    const row = sent(1);
    useFeed(null);
    const key = `follow_up_due:${FU_ID(1)}`;
    row.outcome = "BOUNCED";
    await expect(shellApi.markNotificationsRead([key])).rejects.toMatchObject({ status: 404 });
  });

  it("the sample feeds of the bell do not carry any: only the sent messages make them", () => {
    for (const seed of NOTIFICATIONS_SEEDS) expect(buildSeedFeed(seed, "u_1", NOW).events.some((e) => e.kind === "follow_up_due")).toBe(false);
    expect(followUpEvents(createMockDb({ signedIn: true }), NOW)).toEqual([]);
  });
});

describe("the api client", () => {
  it("builds the list query: limit at most 50, unread_only only when asked", () => {
    expect(notificationsQuery()).toBe("?limit=50");
    expect(notificationsQuery({ limit: 10 })).toBe("?limit=10");
    expect(notificationsQuery({ limit: 500 })).toBe("?limit=50");
    expect(notificationsQuery({ unread_only: true })).toBe("?limit=50&unread_only=true");
  });

  it("company search asks for 5 and works against the existing mock companies", async () => {
    useFeed("notifications");
    const seen: string[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      return original(input, init);
    }) as typeof fetch;
    try {
      const found = await shellApi.searchCompanies("cold");
      expect(found.map((c) => c.name)).toEqual(["Holtby Cold Chain", "Castlecomer Cold Stores"]);
    } finally {
      globalThis.fetch = original;
    }
    expect(seen).toHaveLength(1);
    const url = new URL(seen[0]);
    expect(url.pathname).toBe("/api/companies");
    expect(url.searchParams.get("q")).toBe("cold");
    expect(url.searchParams.get("page_size")).toBe("5");
  });

  it("company search gives at most 5", async () => {
    useFeed("notifications");
    expect((await shellApi.searchCompanies("a")).length).toBeLessThanOrEqual(5);
  });
});

function buildCompany(id: string, name: string) {
  return {
    id,
    name,
    domain: `${id}.example`,
    country: "GB",
    employees: null,
    status: "RESEARCHED" as const,
    hold_reason: null,
    possible_duplicate_of: null,
    created_at: new Date(NOW).toISOString(),
    source_of_record: "test",
    collected_on: "2026-12-01",
    notes: null,
    contacts: [],
  };
}
