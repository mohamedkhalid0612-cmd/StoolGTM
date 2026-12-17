/**
 * Mock backend for the notifications bell (route table: lib/contracts/notifications.ts), used by the dev mock mode and by
 * tests. It imitates the real rules: events of the last 30 days, newest first; read marks are per person (a "read all"
 * cursor plus per-event marks that only count for the same `at`); a key it does not know is a 404 with the same body; the
 * cursor only moves forward. Registered with one line in `handlers.ts`.
 *
 * Sample sets, picked with `?mock-seed=` and applied only when this tab's mock storage is empty (nothing seeded yet):
 *   notifications            the App frame board: 3 unread of 10 events (research, an import, a Discover search, a hold, offers)
 *   notifications-empty      nothing in the last 30 days ("No notifications yet")
 *   notifications-read       the same events, all read: no number on the bell
 *   notifications-many       120 unread events: the bell says "99+"
 *   notifications-arriving   the board's events, and one more that appears 70 seconds later (to watch the 60 s check work)
 *   notifications-slow       the board's events, but every list answer takes 2.5 s (the loading state)
 *   notifications-error      the list never loads (the "We could not load your notifications." state with Try again)
 * Follow-up reminders (CR-015 phase B, kind `follow_up_due`) are not stored in the feed. They are worked out on every request from the mock's own
 * sent messages (see `followUpEvents`), as the real server reads them from `outreach_messages`: a message whose follow-up date has arrived and that has
 * no outcome is one item, so marking an outcome, clearing the date or moving it to a later day takes it away at once. `?mock-seed=outreach` has one.
 * CR-018 phases F3/F4: `reply_needs_you` (a reply that waits for a person) and `meeting_booked` (an outreach record whose outcome is MEETING) are worked out the same way, from `db.replies` and
 * the mock's own outreach rows (see `replyEvents`); `?mock-seed=replies` and `?mock-seed=linkedin-people` have both.
 * Each set also adds the board's sample companies (Fernhollow Foods, Holtby Cold Chain, Larchmere Logistics …) when the
 * mock has no companies yet, so search and the links in the rows have something to open. Mock builds only.
 */
import { delay, http, HttpResponse } from "msw";
import type { CompanyDetail } from "@/lib/contracts/company";
import {
  MarkAllNotificationsReadInput,
  MarkNotificationsReadInput,
  NotificationListQuery,
  NOTIFICATION_WINDOW_DAYS,
  type NotificationItem,
  type NotificationList,
  type NotificationReadResult,
} from "@/lib/contracts/notifications";
import type { ActorKind, CompanyStatus } from "@/lib/contracts/status";
import { isDue, mockToday, outreachRows } from "./outreach";
import { saveMockDb, type MockDb } from "./state";

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** One stored event: the facts, and who did it (a user id, "system" for automatic work, or nobody). The viewer's `actor` and `read` are worked out per person. */
export type MockEvent = DistributiveOmit<NotificationItem, "read" | "actor"> & { by: string | null };

interface Person {
  read_all_at: string | null;
  reads: { key: string; at: string }[];
}

export type FeedScenario = "ok" | "slow" | "error";

export interface MockFeed {
  scenario: FeedScenario;
  events: MockEvent[];
  /** Read state per person (user id), as the real tables keep it. */
  people: Record<string, Person>;
}

export const NOTIFICATIONS_SEEDS = ["notifications", "notifications-empty", "notifications-read", "notifications-many", "notifications-arriving", "notifications-slow", "notifications-error"] as const;

const STORAGE_KEY = "stoolgtm.mock.notifications.v1";
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Sample ids that look like the real ones: lower-case uuids (the contract checks the key format). */
export const sampleUuid = (n: number): string => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const iso = (ms: number) => new Date(ms).toISOString();

// ---- sample companies (search and the row links) ----

const SAMPLE_COMPANIES: { id: string; name: string; domain: string; status: CompanyStatus }[] = [
  { id: "co_sample_fernhollow", name: "Fernhollow Foods", domain: "fernhollowfoods.example", status: "RESEARCHED" },
  { id: "co_sample_holtby", name: "Holtby Cold Chain", domain: "holtbycoldchain.example", status: "ON_HOLD" },
  { id: "co_sample_larchmere", name: "Larchmere Logistics", domain: "larchmerelogistics.example", status: "NEEDS_RESOLUTION" },
  { id: "co_sample_draycott", name: "Draycott Chilled Foods", domain: "draycottchilled.example", status: "RESEARCHED" },
  { id: "co_sample_inchmore", name: "Inchmore Freight", domain: "inchmorefreight.example", status: "NO_EVIDENCE" },
  { id: "co_sample_bramwell", name: "Bramwell Food Packers", domain: "bramwellpackers.example", status: "RESEARCHED" },
  { id: "co_sample_castlecomer", name: "Castlecomer Cold Stores", domain: "castlecomercold.example", status: "RESEARCHED" },
  { id: "co_sample_selbourne", name: "Selbourne Fresh Logistics", domain: "selbournefresh.example", status: "RESEARCHED" },
  { id: "co_sample_wexcombe", name: "Wexcombe Dairy", domain: "wexcombedairy.example", status: "RESEARCHED" },
];

/** Adds the sample companies when the mock has none (an empty storage). */
export function seedSampleCompanies(db: MockDb, now: number = Date.now()): void {
  if (db.companies.length > 0) return;
  db.companies = SAMPLE_COMPANIES.map((c, i): CompanyDetail => ({
    id: c.id,
    name: c.name,
    domain: c.domain,
    country: "GB",
    employees: 120 + i * 15,
    status: c.status,
    hold_reason: c.status === "ON_HOLD" ? "MANUAL" : null,
    possible_duplicate_of: null,
    created_at: iso(now - (i + 1) * DAY),
    source_of_record: "Sample data",
    collected_on: "2026-11-20",
    notes: null,
    contacts: [],
  }));
}

const companyOf = (id: string) => {
  const c = SAMPLE_COMPANIES.find((x) => x.id === id);
  if (!c) throw new Error(`no sample company ${id}`);
  return { id: c.id, name: c.name };
};

// ---- sample feeds ----

const COUNTS = { total: 18, accepted: 14, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 0, on_hold: 2 };

/** The board's feed: 3 unread (the newest three) and 7 older events the person has read (their "read all" cursor is 90 minutes ago). */
function boardEvents(now: number): MockEvent[] {
  const research = (n: number, company: string, outcome: Extract<MockEvent, { kind: "research_finished" }>["outcome"], ago: number): MockEvent => ({
    kind: "research_finished",
    key: `research_finished:${sampleUuid(n)}`,
    at: iso(now - ago),
    by: null,
    company: companyOf(company),
    run_id: sampleUuid(n),
    outcome,
  });
  return [
    research(1, "co_sample_draycott", "RESEARCHED", 60 * MIN),
    { kind: "import_finished", key: `import_finished:${sampleUuid(2)}`, at: iso(now - 62 * MIN), by: "u_1", import_id: sampleUuid(2), file_name: "trade-show-leads.csv", counts: COUNTS },
    { kind: "discovery_finished", key: `discovery_finished:${sampleUuid(3)}`, at: iso(now - 64 * MIN), by: "u_1", run_id: sampleUuid(3), shortlisted: 22 },
    research(4, "co_sample_inchmore", "NO_EVIDENCE", 2 * HOUR),
    research(5, "co_sample_bramwell", "RESEARCHED", 2 * HOUR + 10 * MIN),
    research(6, "co_sample_larchmere", "NEEDS_RESOLUTION", 3 * HOUR),
    research(7, "co_sample_castlecomer", "RESEARCHED", 3 * HOUR + 5 * MIN),
    research(8, "co_sample_selbourne", "RESEARCHED", 3 * HOUR + 10 * MIN),
    { kind: "hold_placed", key: `hold_placed:${sampleUuid(9)}`, at: iso(now - 26 * HOUR), by: "u_2", company: companyOf("co_sample_holtby"), reason: "MANUAL" },
    { kind: "offer_selected", key: `offer_selected:${sampleUuid(10)}`, at: iso(now - 50 * HOUR), by: "u_1", icp_version: 4, offer_kinds: ["NO_BRAINER_A", "REGULAR"] },
  ];
}

function manyEvents(now: number): MockEvent[] {
  return Array.from({ length: 120 }, (_, i): MockEvent => {
    const n = 100 + i;
    return {
      kind: "research_finished",
      key: `research_finished:${sampleUuid(n)}`,
      at: iso(now - (i + 1) * 9 * MIN),
      by: null,
      company: { id: `co_many_${i + 1}`, name: `Sample company ${i + 1}` },
      run_id: sampleUuid(n),
      outcome: i % 7 === 3 ? "NEEDS_RESOLUTION" : "RESEARCHED",
    };
  });
}

/** Builds the feed of a sample set (`notifications`, `notifications-empty` …). Anything else gives an empty feed. */
export function buildSeedFeed(seed: string, userId: string, now: number): MockFeed {
  const person = (read_all_at: string | null): Record<string, Person> => ({ [userId]: { read_all_at, reads: [] } });
  switch (seed) {
    case "notifications-empty":
      return { scenario: "ok", events: [], people: {} };
    case "notifications-read":
      return { scenario: "ok", events: boardEvents(now), people: person(iso(now)) };
    case "notifications-many":
      return { scenario: "ok", events: manyEvents(now), people: {} };
    case "notifications-error":
      return { scenario: "error", events: boardEvents(now), people: person(iso(now - 90 * MIN)) };
    case "notifications-slow":
      return { scenario: "slow", events: boardEvents(now), people: person(iso(now - 90 * MIN)) };
    case "notifications-arriving": {
      const arriving: MockEvent = {
        kind: "research_finished",
        key: `research_finished:${sampleUuid(11)}`,
        at: iso(now + 70_000),
        by: null,
        company: companyOf("co_sample_wexcombe"),
        run_id: sampleUuid(11),
        outcome: "RESEARCHED",
      };
      return { scenario: "ok", events: [...boardEvents(now), arriving], people: person(iso(now - 90 * MIN)) };
    }
    case "notifications":
      return { scenario: "ok", events: boardEvents(now), people: person(iso(now - 90 * MIN)) };
    default:
      return { scenario: "ok", events: [], people: {} };
  }
}

// ---- the viewer's view of the feed (the rules of the real tables) ----

function actorFor(by: string | null, viewer: string): ActorKind | null {
  if (by === null) return null;
  if (by === "system") return "automatic";
  return by === viewer ? "you" : "teammate";
}

/** Unread = newer than the person's "read all" cursor and not marked read at the same `at`. */
function isUnread(e: MockEvent, p: Person | undefined): boolean {
  if (p?.read_all_at && Date.parse(e.at) <= Date.parse(p.read_all_at)) return false;
  return !p?.reads.some((r) => r.key === e.key && r.at === e.at);
}

/**
 * The follow-up reminders of the mock's sent messages (CR-015 phase B): one per message whose follow-up date has arrived (the viewer's today or earlier) and
 * that has no outcome yet, keyed by the message id, at the follow-up date as a UTC midnight, nobody as the actor. Only dates inside the 30-day window are
 * listed. They are never stored in the feed, so they follow the sent messages: a new outcome, a cleared date or a later date takes the item away, and a
 * later date makes it unread again (a new `at`).
 */
export function followUpEvents(db: MockDb, now: number): MockEvent[] {
  const today = mockToday(new Date(now));
  const from = now - NOTIFICATION_WINDOW_DAYS * DAY;
  const events: MockEvent[] = [];
  for (const row of outreachRows(db)) {
    if (!isDue(row, today) || row.follow_up_on === null) continue;
    const at = `${row.follow_up_on}T00:00:00.000Z`;
    const company = db.companies.find((c) => c.id === row.company_id);
    if (!company || Date.parse(at) < from) continue;
    events.push({ kind: "follow_up_due", key: `follow_up_due:${row.id}`, at, by: null, company: { id: company.id, name: company.name }, outreach_id: row.id, channel: row.channel, follow_up_on: row.follow_up_on });
  }
  return events;
}

/**
 * The LinkedIn companion's events (CR-016 phase E2), worked out on every request from the mock's own companion state, as the real server reads them from `linkedin_tasks` and
 * `outreach_contacts`: one `linkedin_needs_person` item per task that is NEEDS_PERSON (at `finished_at`, keyed by the task id), and one `linkedin_connection_accepted` item per contact that is
 * CONNECTED (at `connection_changed_at`, keyed by the contact id). A contact moved out of CONNECTED leaves the bell. They carry the company and a fixed code, never a contact's name or link
 * (the bell is read by every role). Only events inside the 30-day window are listed. Nobody is the actor.
 */
export function linkedinEvents(db: MockDb, now: number): MockEvent[] {
  const state = db.linkedin;
  if (!state) return [];
  const from = now - NOTIFICATION_WINDOW_DAYS * DAY;
  const events: MockEvent[] = [];
  for (const t of state.tasks) {
    if (t.state !== "NEEDS_PERSON" || t.finished_at === null || t.needs_person_code === null) continue;
    const at = Date.parse(t.finished_at);
    if (at < from || at > now) continue;
    events.push({
      kind: "linkedin_needs_person",
      key: `linkedin_needs_person:${t.id}`,
      at: t.finished_at,
      by: null,
      company: { id: t.company_id, name: t.company_name },
      task_id: t.id,
      task_kind: t.kind,
      code: t.needs_person_code as Extract<MockEvent, { kind: "linkedin_needs_person" }>["code"],
    });
  }
  for (const c of state.contacts) {
    if (c.connection_state !== "CONNECTED" || c.connection_changed_at === null) continue;
    const at = Date.parse(c.connection_changed_at);
    const company = db.companies.find((x) => x.id === c.company_id);
    if (!company || at < from || at > now) continue;
    events.push({ kind: "linkedin_connection_accepted", key: `linkedin_connection_accepted:${c.id}`, at: c.connection_changed_at, by: null, company: { id: company.id, name: company.name }, contact_id: c.id });
  }
  return events;
}

/**
 * CR-018 F3/F4: one `reply_needs_you` item per reply that waits for a person (state HANDED_OVER; at the time it arrived, keyed by the reply id; it leaves the bell when the reply is closed), and
 * one `meeting_booked` item per outreach record whose outcome is MEETING (at `outcome_at`, keyed by the outreach id; the actor is null when the system read the confirmation, otherwise a person).
 * They carry the company and fixed codes, never a reply's text, a contact's name or a link (the bell is read by every role). Only events inside the 30-day window are listed.
 */
export function replyEvents(db: MockDb, now: number): MockEvent[] {
  const from = now - NOTIFICATION_WINDOW_DAYS * DAY;
  const events: MockEvent[] = [];
  for (const r of db.replies ?? []) {
    const at = Date.parse(r.received_at);
    if (r.state !== "HANDED_OVER" || at < from || at > now) continue;
    events.push({
      kind: "reply_needs_you",
      key: `reply_needs_you:${r.id}`,
      at: r.received_at,
      by: null,
      company: { id: r.company.id, name: r.company.name },
      reply_id: r.id,
      reasons: r.hand_over.length > 0 ? [...r.hand_over] : ["UNCLEAR"],
    });
  }
  for (const row of outreachRows(db)) {
    if (row.outcome !== "MEETING" || row.outcome_at === null) continue;
    const at = Date.parse(row.outcome_at);
    const company = db.companies.find((c) => c.id === row.company_id);
    if (!company || at < from || at > now) continue;
    events.push({ kind: "meeting_booked", key: `meeting_booked:${row.id}`, at: row.outcome_at, by: row.outcome_source === "autopilot" ? null : row.sent_by, company: { id: company.id, name: company.name }, outreach_id: row.id });
  }
  return events;
}

/** Every event that is worked out from other tables rather than stored: the follow-up reminders, the LinkedIn companion's events, and the replies and meetings of Autopilot. */
export const derivedEvents = (db: MockDb, now: number): MockEvent[] => [...followUpEvents(db, now), ...linkedinEvents(db, now), ...replyEvents(db, now)];

/**
 * Events inside the 30-day window that have already happened, newest first. `derived` are events worked out from other tables (the follow-up reminders):
 * they are already known to have happened (their own date test passed), so only the sorting applies to them.
 */
export function eventsInWindow(feed: MockFeed, now: number, derived: readonly MockEvent[] = []): MockEvent[] {
  const from = now - NOTIFICATION_WINDOW_DAYS * DAY;
  return [
    ...feed.events.filter((e) => {
      const t = Date.parse(e.at);
      return t >= from && t <= now;
    }),
    ...derived,
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function viewFor(feed: MockFeed, userId: string, now: number, derived: readonly MockEvent[] = []): { items: NotificationItem[]; unread: number } {
  const person = feed.people[userId];
  const items = eventsInWindow(feed, now, derived).map((e): NotificationItem => {
    const { by, ...facts } = e;
    return { ...facts, read: !isUnread(e, person), actor: actorFor(by, userId) } as NotificationItem;
  });
  return { items, unread: items.filter((i) => !i.read).length };
}

// ---- storage ----

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export interface NotificationsMockOptions {
  /** The sample set to apply when storage is empty. Default: the `mock-seed` in the address (browser only). */
  seed?: string | null;
  /** Where the feed is kept between page loads. Default: this tab's sessionStorage; `null` keeps it in memory only. */
  storage?: StorageLike | null;
  now?: () => number;
}

function seedFromAddress(): string | null {
  if (typeof window === "undefined") return null;
  const seed = new URLSearchParams(window.location.search).get("mock-seed");
  return seed && (NOTIFICATIONS_SEEDS as readonly string[]).includes(seed) ? seed : null;
}

/** The mock routes of the bell. */
export function notificationsHandlers(db: MockDb, options: NotificationsMockOptions = {}) {
  const now = options.now ?? Date.now;
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  let feed: MockFeed | null = null;

  const save = () => {
    try {
      if (feed) storage?.setItem(STORAGE_KEY, JSON.stringify(feed));
    } catch {
      /* storage unavailable: the feed lives in memory for this page */
    }
  };
  const load = (): MockFeed => {
    if (feed) return feed;
    let stored: string | null = null;
    try {
      stored = storage?.getItem(STORAGE_KEY) ?? null;
    } catch {
      stored = null;
    }
    if (stored) {
      try {
        feed = JSON.parse(stored) as MockFeed;
        return feed;
      } catch {
        /* unreadable: start again below */
      }
    }
    // Empty storage: apply the sample set asked for in the address, if any.
    const seed = options.seed === undefined ? seedFromAddress() : options.seed;
    feed = seed ? buildSeedFeed(seed, db.user.id, now()) : { scenario: "ok", events: [], people: {} };
    if (seed) {
      seedSampleCompanies(db, now());
      saveMockDb();
    }
    save();
    return feed;
  };
  // Seed as soon as the handlers are made, so the sample companies exist before any page asks for them.
  load();

  const fail = (status: number, code: string, message: string, fields?: Record<string, string>) =>
    HttpResponse.json({ error: { code, message, ...(fields ? { fields } : {}) } }, { status });
  const deny = () => {
    if (!db.signedIn) return fail(401, "UNAUTHENTICATED", "Your session has ended. Please sign in again.");
    if (!db.hasOrg) return fail(404, "ORG_NOT_FOUND", "You do not have an organization yet.");
    return null;
  };
  const person = (f: MockFeed): Person => (f.people[db.user.id] ??= { read_all_at: null, reads: [] });
  const result = (f: MockFeed): NotificationReadResult => ({ unread_count: viewFor(f, db.user.id, now(), derivedEvents(db, now())).unread, read_all_at: f.people[db.user.id]?.read_all_at ?? null });

  return [
    http.get("*/api/notifications", async ({ request }) => {
      const denied = deny();
      if (denied) return denied;
      const f = load();
      if (f.scenario === "slow") await delay(2500);
      if (f.scenario === "error") return fail(500, "INTERNAL", "Something went wrong. Please try again.");
      const parsed = NotificationListQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.");
      const { limit, cursor, unread_only } = parsed.data;
      const t = now();
      const { items, unread } = viewFor(f, db.user.id, t, derivedEvents(db, t));
      const pool = unread_only ? items.filter((i) => !i.read) : items;
      const from = cursor ? Math.max(0, Number.parseInt(cursor, 10) || 0) : 0;
      const page = pool.slice(from, from + limit);
      const body: NotificationList = {
        notifications: page,
        unread_count: unread,
        next_cursor: from + limit < pool.length ? String(from + limit) : null,
        window_days: NOTIFICATION_WINDOW_DAYS,
        as_of: iso(t),
      };
      return HttpResponse.json(body);
    }),

    http.post("*/api/notifications/read", async ({ request }) => {
      const denied = deny();
      if (denied) return denied;
      const parsed = MarkNotificationsReadInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Choose at least one notification.", { keys: parsed.error.issues[0]?.message ?? "Invalid keys" });
      const f = load();
      const known = eventsInWindow(f, now(), derivedEvents(db, now()));
      const events = parsed.data.keys.map((k) => known.find((e) => e.key === k));
      // One unknown key refuses the whole call and writes nothing (the same 404 as the real route).
      if (events.some((e) => !e)) return fail(404, "NOT_FOUND", "We could not find that.");
      const p = person(f);
      for (const e of events as MockEvent[]) {
        if (!p.reads.some((r) => r.key === e.key && r.at === e.at)) p.reads.push({ key: e.key, at: e.at });
      }
      save();
      return HttpResponse.json(result(f));
    }),

    http.post("*/api/notifications/read-all", async ({ request }) => {
      const denied = deny();
      if (denied) return denied;
      const parsed = MarkAllNotificationsReadInput.safeParse(await request.json().catch(() => ({})));
      if (!parsed.success) return fail(400, "VALIDATION_FAILED", "Check the highlighted fields.");
      const f = load();
      const p = person(f);
      const t = now();
      // The earlier of the given time and the server's clock; the cursor only moves forward.
      const upTo = Math.min(parsed.data.up_to ? Date.parse(parsed.data.up_to) : t, t);
      const current = p.read_all_at ? Date.parse(p.read_all_at) : Number.NEGATIVE_INFINITY;
      const next = Math.max(current, upTo);
      p.read_all_at = iso(next);
      p.reads = p.reads.filter((r) => Date.parse(r.at) > next);
      save();
      return HttpResponse.json(result(f));
    }),
  ];
}
