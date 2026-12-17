/** CR-012 notifications, pure logic (kickoff decisions 3 and 4, AC68): events from the business tables, read state, paging. */
import { describe, expect, it } from "vitest";
import { HAND_OVER_REASONS, NotificationItem, NOTIFICATION_KINDS, NOTIFICATION_WINDOW_DAYS, OUTREACH_OUTCOMES, addDays } from "@/lib/contracts";
import {
  buildEvents,
  dayOfInstant,
  decodeCursor,
  encodeCursor,
  isUnread,
  laterCursor,
  NOTIFICATION_SOURCE_TABLE,
  newestFirst,
  pageAfter,
  readAllTarget,
  unreadCount,
  windowStart,
  withReadFlags,
  type LinkedinContactSourceRow,
  type LinkedinTaskSourceRow,
  type MeetingSourceRow,
  type NotificationSources,
  type OutreachSourceRow,
  type ReplySourceRow,
} from "./notifications";
import { isFollowUpDue } from "./outreach";

const NOW = new Date("2026-12-08T12:00:00.000Z");
const SINCE = windowStart(NOW);
const ME = "11111111-0000-4000-8000-000000000001";
const MATE = "11111111-0000-4000-8000-000000000002";
const id = (n: number) => `0f0f0f0f-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const empty = (): NotificationSources => ({ research: [], discovery: [], imports: [], holds: [], selections: [] });
const counts = { total: 18, accepted: 14, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 0, on_hold: 2 };

describe("the window", () => {
  it("is 30 days back from now", () => {
    expect(NOTIFICATION_WINDOW_DAYS).toBe(30);
    expect(SINCE.toISOString()).toBe("2026-11-08T12:00:00.000Z");
  });
});

describe("events from the business tables (never the audit log)", () => {
  it("research finished: every result, not a cancelled or active run, not a run without an end, and only inside the window", () => {
    const src = empty();
    const statuses = ["RESEARCHED", "NO_EVIDENCE", "RESTRICTED", "UNREACHABLE", "NEEDS_RESOLUTION", "FAILED", "CANCELLED", "QUEUED", "RESEARCHING"];
    statuses.forEach((status, i) => src.research.push({ id: id(i + 1), company_id: "c1", company_name: "Draycott Chilled Foods", status, ended_at: ago(i + 1) }));
    src.research.push({ id: id(20), company_id: "c1", company_name: "x", status: "RESEARCHED", ended_at: null });
    src.research.push({ id: id(21), company_id: "c1", company_name: "x", status: "RESEARCHED", ended_at: new Date(SINCE.getTime() - 1).toISOString() });
    src.research.push({ id: id(22), company_id: "c1", company_name: "x", status: "RESEARCHED", ended_at: SINCE.toISOString() });
    const events = buildEvents(src, ME, SINCE);
    expect(events.map((e) => (e.kind === "research_finished" ? e.outcome : null))).toEqual(["RESEARCHED", "NO_EVIDENCE", "RESTRICTED", "UNREACHABLE", "NEEDS_RESOLUTION", "FAILED", "RESEARCHED"]);
    expect(events[0]).toEqual({ key: `research_finished:${id(1)}`, kind: "research_finished", at: ago(1), actor: null, company: { id: "c1", name: "Draycott Chilled Foods" }, run_id: id(1), outcome: "RESEARCHED" });
  });

  it("company searches: finished (shortlisted or confirmed) at finished_at, or created_at for older runs; failed; confirmed at confirmed_at", () => {
    const src = empty();
    src.discovery.push({ id: id(1), status: "CONFIRMED", shortlisted: 22, created_by: ME, created_at: ago(60), finished_at: ago(59), confirmed_at: ago(30) });
    src.discovery.push({ id: id(2), status: "SHORTLISTED", shortlisted: 5, created_by: MATE, created_at: ago(20), finished_at: null, confirmed_at: null });
    src.discovery.push({ id: id(3), status: "FAILED", shortlisted: 0, created_by: MATE, created_at: ago(10), finished_at: ago(9), confirmed_at: null });
    src.discovery.push({ id: id(4), status: "SEARCHING", shortlisted: 0, created_by: ME, created_at: ago(1), finished_at: null, confirmed_at: null });
    const events = buildEvents(src, ME, SINCE);
    expect(events).toEqual([
      { key: `discovery_failed:${id(3)}`, kind: "discovery_failed", at: ago(9), actor: "teammate", run_id: id(3) },
      { key: `discovery_finished:${id(2)}`, kind: "discovery_finished", at: ago(20), actor: "teammate", run_id: id(2), shortlisted: 5 },
      { key: `discovery_confirmed:${id(1)}`, kind: "discovery_confirmed", at: ago(30), actor: null, run_id: id(1), shortlisted: 22 },
      { key: `discovery_finished:${id(1)}`, kind: "discovery_finished", at: ago(59), actor: "you", run_id: id(1), shortlisted: 22 },
    ]);
  });

  it("imports completed or failed, at created_at, with the counts; a running import is no event", () => {
    const src = empty();
    src.imports.push({ id: id(1), file_name: "trade-show-leads.csv", status: "completed", counts, attested_by: MATE, created_at: ago(50) });
    src.imports.push({ id: id(2), file_name: null, status: "failed", counts: {}, attested_by: ME, created_at: ago(45) });
    src.imports.push({ id: id(3), file_name: "x.csv", status: "processing", counts: {}, attested_by: ME, created_at: ago(1) });
    src.imports.push({ id: id(4), file_name: "bad-counts.csv", status: "completed", counts: { total: "many" }, attested_by: null, created_at: ago(70) });
    const events = buildEvents(src, ME, SINCE);
    expect(events).toEqual([
      { key: `import_failed:${id(2)}`, kind: "import_failed", at: ago(45), actor: "you", import_id: id(2), file_name: null },
      { key: `import_finished:${id(1)}`, kind: "import_finished", at: ago(50), actor: "teammate", import_id: id(1), file_name: "trade-show-leads.csv", counts },
      { key: `import_finished:${id(4)}`, kind: "import_finished", at: ago(70), actor: null, import_id: id(4), file_name: "bad-counts.csv", counts: { total: 0, accepted: 0, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 } },
    ]);
  });

  it("manual holds placed and released (each its own key); automatic import holds are left out", () => {
    const src = empty();
    src.holds.push({ id: id(1), company_id: "c2", company_name: "Inchmore Freight", reason: "MANUAL", placed_by: ME, placed_at: ago(25), released_by: MATE, released_at: ago(15) });
    src.holds.push({ id: id(2), company_id: "c3", company_name: "Held Co", reason: "MANUAL", placed_by: MATE, placed_at: ago(5), released_by: null, released_at: null });
    src.holds.push({ id: id(3), company_id: "c4", company_name: "Auto Co", reason: "PERSONAL_DATA_RISK", placed_by: ME, placed_at: ago(4), released_by: ME, released_at: ago(3) });
    src.holds.push({ id: id(4), company_id: "c5", company_name: "Region Co", reason: "REGION_RULES_UNKNOWN", placed_by: ME, placed_at: ago(2), released_by: null, released_at: null });
    const events = buildEvents(src, ME, SINCE);
    expect(events).toEqual([
      { key: `hold_placed:${id(2)}`, kind: "hold_placed", at: ago(5), actor: "teammate", company: { id: "c3", name: "Held Co" }, reason: "MANUAL" },
      { key: `hold_released:${id(1)}`, kind: "hold_released", at: ago(15), actor: "teammate", company: { id: "c2", name: "Inchmore Freight" }, reason: "MANUAL" },
      { key: `hold_placed:${id(1)}`, kind: "hold_placed", at: ago(25), actor: "you", company: { id: "c2", name: "Inchmore Freight" }, reason: "MANUAL" },
    ]);
  });

  it("a hold placed before the window and released inside it gives only the release", () => {
    const src = empty();
    src.holds.push({ id: id(1), company_id: "c2", company_name: "Old Hold", reason: "MANUAL", placed_by: ME, placed_at: ago(60 * 24 * 40), released_by: ME, released_at: ago(1) });
    expect(buildEvents(src, ME, SINCE).map((e) => e.kind)).toEqual(["hold_released"]);
  });

  it("offers: one item per selection (rows sharing selected_at), keyed by the lowest row id, kinds in contract order", () => {
    const src = empty();
    const t1 = ago(35);
    src.selections.push({ id: id(9), icp_version: 3, offer_kind: "REGULAR", selected_by: ME, selected_at: t1 });
    src.selections.push({ id: id(7), icp_version: 3, offer_kind: "NO_BRAINER_A", selected_by: ME, selected_at: t1 });
    src.selections.push({ id: id(8), icp_version: 3, offer_kind: "NO_BRAINER_B", selected_by: MATE, selected_at: ago(5) });
    const events = buildEvents(src, ME, SINCE);
    expect(events).toEqual([
      { key: `offer_selected:${id(8)}`, kind: "offer_selected", at: ago(5), actor: "teammate", icp_version: 3, offer_kinds: ["NO_BRAINER_B"] },
      { key: `offer_selected:${id(7)}`, kind: "offer_selected", at: t1, actor: "you", icp_version: 3, offer_kinds: ["NO_BRAINER_A", "REGULAR"] },
    ]);
  });

  it("the same selection time written with another offset is still one selection", () => {
    const src = empty();
    src.selections.push({ id: id(1), icp_version: 1, offer_kind: "REGULAR", selected_by: ME, selected_at: "2026-12-08T10:00:00.000+00:00" });
    src.selections.push({ id: id(2), icp_version: 1, offer_kind: "NO_BRAINER_A", selected_by: ME, selected_at: "2026-12-08T10:00:00Z" });
    expect(buildEvents(src, ME, SINCE)).toHaveLength(1);
  });

  it("every item is a valid contract item, newest first, and long names are cut to the contract's limit", () => {
    const src = empty();
    src.research.push({ id: id(1), company_id: "c1", company_name: "N".repeat(400), status: "RESEARCHED", ended_at: ago(3) });
    src.imports.push({ id: id(2), file_name: "f".repeat(300), status: "failed", counts: {}, attested_by: ME, created_at: ago(2) });
    src.discovery.push({ id: id(3), status: "SHORTLISTED", shortlisted: 3, created_by: ME, created_at: ago(1), finished_at: null, confirmed_at: null });
    const items = withReadFlags(buildEvents(src, ME, SINCE), { readAllAt: null, reads: [] });
    for (const item of items) expect(NotificationItem.safeParse(item).success, item.key).toBe(true);
    expect(items.map((i) => i.kind)).toEqual(["discovery_finished", "import_failed", "research_finished"]);
  });

  it("a row id that is not a lower-case uuid gives no event", () => {
    const src = empty();
    src.research.push({ id: "run_1", company_id: "c1", company_name: "x", status: "RESEARCHED", ended_at: ago(1) });
    src.holds.push({ id: id(1).toUpperCase(), company_id: "c1", company_name: "x", reason: "MANUAL", placed_by: ME, placed_at: ago(1), released_by: null, released_at: null });
    expect(buildEvents(src, ME, SINCE)).toEqual([]);
  });
});

describe("follow-up reminders (CR-015 phase B): sent messages whose follow-up date has arrived and that have no outcome yet", () => {
  const TODAY = "2026-12-08"; // the server's day of NOW; SINCE is 2026-11-08T12:00:00Z, so 2026-11-09 is the first date whose midnight is inside the window
  const msg = (n: number, follow_up_on: string | null, over: Partial<OutreachSourceRow> = {}): OutreachSourceRow => ({
    id: id(n), company_id: "c1", company_name: "Marigold Dental", channel: "email", outcome: null, follow_up_on, ...over,
  });
  const withOutreach = (...rows: OutreachSourceRow[]): NotificationSources => ({ ...empty(), outreach: rows });
  const due = (src: NotificationSources, today: string = TODAY) => buildEvents(src, ME, SINCE, today).filter((e) => e.kind === "follow_up_due");

  it("gives one item per due message: key on the row id, at the follow-up date as a UTC midnight, actor null, the company, the channel", () => {
    const events = due(withOutreach(msg(1, TODAY, { channel: "linkedin", company_id: "c9", company_name: "Inchmore Freight" })));
    expect(events).toEqual([
      { key: `follow_up_due:${id(1)}`, kind: "follow_up_due", at: "2026-12-08T00:00:00.000Z", actor: null, company: { id: "c9", name: "Inchmore Freight" }, outreach_id: id(1), channel: "linkedin", follow_up_on: TODAY },
    ]);
  });

  it("due means today or earlier with no outcome: a future date, a date that is not set and every outcome are no reminder (NO_REPLY included)", () => {
    const rows = [
      msg(1, TODAY), // due today
      msg(2, "2026-12-01"), // due, a week ago
      msg(3, addDays(TODAY, 1)), // tomorrow
      msg(4, addDays(TODAY, 90)), // far ahead
      msg(5, null), // cleared or never set
      ...OUTREACH_OUTCOMES.map((outcome, i) => msg(10 + i, "2026-12-01", { outcome })), // an outcome ends the reminder; NO_REPLY keeps the date but is not due either
    ];
    expect(due(withOutreach(...rows)).map((e) => e.key)).toEqual([`follow_up_due:${id(1)}`, `follow_up_due:${id(2)}`]);
  });

  it("uses isFollowUpDue itself: over a matrix of dates and outcomes the items are exactly the rows it accepts (inside the window)", () => {
    const rows: OutreachSourceRow[] = [];
    let n = 0;
    for (const follow_up_on of [null, "2026-11-20", "2026-12-07", TODAY, "2026-12-09", "2027-06-01"]) {
      for (const outcome of [null, ...OUTREACH_OUTCOMES]) rows.push(msg((n += 1), follow_up_on, { outcome }));
    }
    const expected = rows.filter((r) => isFollowUpDue(r, TODAY)).map((r) => `follow_up_due:${r.id}`).sort();
    expect(expected.length).toBe(3);
    expect(due(withOutreach(...rows)).map((e) => e.key).sort()).toEqual(expected);
  });

  it("follows the server's day: the same row is no reminder on the day before its date and a reminder on that day", () => {
    const src = withOutreach(msg(1, "2026-12-09"));
    expect(due(src, "2026-12-08")).toEqual([]);
    expect(due(src, "2026-12-09").map((e) => e.at)).toEqual(["2026-12-09T00:00:00.000Z"]);
    expect(due(src, "2026-12-30")).toHaveLength(1);
  });

  it("lists only dates inside the window, like every event: the item's own time (its midnight) must not be before the window's start", () => {
    const src = withOutreach(msg(1, "2026-11-08"), msg(2, "2026-11-09"), msg(3, "2026-10-01"), msg(4, "2026-11-30"));
    // 2026-11-08 starts at 00:00, before SINCE (12:00 that day): left out, so a read mark of the item always sits inside the window the stores load marks for
    expect(due(src).map((e) => e.follow_up_on)).toEqual(["2026-11-30", "2026-11-09"]);
    expect(dayOfInstant(SINCE.toISOString())).toBe("2026-11-08"); // what a store may use to read fewer rows
    const midnight = new Date("2026-11-08T00:00:00.000Z");
    expect(buildEvents(src, ME, midnight, TODAY).filter((e) => e.kind === "follow_up_due").map((e) => e.follow_up_on)).toContain("2026-11-08"); // a window that starts at midnight includes its first day
  });

  it("without the server's day there are no reminders; sources without an outreach list work as before", () => {
    expect(buildEvents(withOutreach(msg(1, "2026-12-01")), ME, SINCE)).toEqual([]);
    expect(buildEvents({ ...empty(), outreach: undefined }, ME, SINCE, TODAY)).toEqual([]);
    expect(buildEvents(empty(), ME, SINCE, TODAY)).toEqual([]);
  });

  it("a row that cannot be an event gives none: an id that is not a lower-case uuid, a date that is not a calendar date", () => {
    const rows = [msg(1, "2026-02-30"), msg(2, "not-a-date"), msg(3, "2026-12-01T10:00:00Z"), msg(4, "2026-2-5"), { ...msg(5, "2026-12-01"), id: id(5).toUpperCase() }, { ...msg(6, "2026-12-01"), id: "msg_1" }];
    expect(due(withOutreach(...rows))).toEqual([]);
  });

  it("cuts a long company name to the contract's limit, and every item is a valid contract item with its read flag", () => {
    const items = withReadFlags(due(withOutreach(msg(1, "2026-12-01", { company_name: "N".repeat(400) }))), { readAllAt: null, reads: [] });
    expect(items).toHaveLength(1);
    expect(NotificationItem.safeParse(items[0]).success).toBe(true);
    expect(items[0]).toMatchObject({ read: false, kind: "follow_up_due", company: { name: "N".repeat(300) } });
  });

  it("is ordered with the other events, newest first: a reminder sits at its date's midnight, ties by key", () => {
    const src: NotificationSources = {
      ...empty(),
      research: [{ id: id(1), company_id: "c1", company_name: "x", status: "RESEARCHED", ended_at: "2026-12-08T09:00:00.000Z" }],
      imports: [{ id: id(2), file_name: "x.csv", status: "failed", counts: {}, attested_by: ME, created_at: "2026-12-07T09:00:00.000Z" }],
      outreach: [msg(3, "2026-12-08"), msg(4, "2026-12-08"), msg(5, "2026-12-07")],
    };
    expect(buildEvents(src, ME, SINCE, TODAY).map((e) => e.key)).toEqual([
      `research_finished:${id(1)}`, // 2026-12-08T09:00
      `follow_up_due:${id(4)}`, // 2026-12-08T00:00, the larger key first
      `follow_up_due:${id(3)}`,
      `import_failed:${id(2)}`, // 2026-12-07T09:00
      `follow_up_due:${id(5)}`, // 2026-12-07T00:00
    ]);
  });

  it("a date moved later (still due) gets a new time, so the person's older read mark no longer covers it; the same date stays read", () => {
    const key = `follow_up_due:${id(1)}`;
    const before = due(withOutreach(msg(1, "2026-12-01")))[0];
    const state = { readAllAt: null, reads: [{ event_key: key, event_at: before.at }] };
    expect(isUnread(before, state)).toBe(false); // read
    expect(isUnread(due(withOutreach(msg(1, "2026-12-01")))[0], state)).toBe(false); // nothing changed: still read
    const moved = due(withOutreach(msg(1, "2026-12-05")))[0];
    expect(moved.key).toBe(key);
    expect(moved.at).toBe("2026-12-05T00:00:00.000Z");
    expect(isUnread(moved, state)).toBe(true); // a new date, a new reminder
    expect(isUnread(moved, { readAllAt: "2026-12-06T00:00:00.000Z", reads: [] })).toBe(false); // but "read all" after that date still covers it
  });

  it("every kind of the contract has a source table, and follow_up_due points into outreach_messages", () => {
    expect(Object.keys(NOTIFICATION_SOURCE_TABLE).sort()).toEqual([...NOTIFICATION_KINDS].sort());
    expect(NOTIFICATION_SOURCE_TABLE.follow_up_due).toBe("outreach_messages");
  });
});

describe("the LinkedIn companion's two kinds (CR-016 phase E2)", () => {
  const task = (n: number, over: Partial<LinkedinTaskSourceRow> = {}): LinkedinTaskSourceRow => ({
    id: id(n), company_id: "c1", company_name: "Marigold Dental", kind: "CONNECT", state: "NEEDS_PERSON", needs_person_code: "CHALLENGE_SHOWN", finished_at: ago(10), ...over,
  });
  const contact = (n: number, over: Partial<LinkedinContactSourceRow> = {}): LinkedinContactSourceRow => ({
    id: id(n), company_id: "c1", company_name: "Marigold Dental", connection_state: "CONNECTED", connection_changed_at: ago(10), ...over,
  });
  const withLinkedin = (tasks: LinkedinTaskSourceRow[], contacts: LinkedinContactSourceRow[] = []): NotificationSources => ({ ...empty(), linkedinTasks: tasks, linkedinContacts: contacts });
  const needs = (src: NotificationSources) => buildEvents(src, ME, SINCE).filter((e) => e.kind === "linkedin_needs_person");
  const accepted = (src: NotificationSources) => buildEvents(src, ME, SINCE).filter((e) => e.kind === "linkedin_connection_accepted");

  it("linkedin_needs_person: one item per NEEDS_PERSON task, keyed by the task id, at finished_at, with the company, the task kind and the fixed code, actor null", () => {
    expect(needs(withLinkedin([task(1, { kind: "MESSAGE", needs_person_code: "DELIVERY_UNKNOWN", company_id: "c9", company_name: "Inchmore Freight" })]))).toEqual([
      { key: `linkedin_needs_person:${id(1)}`, kind: "linkedin_needs_person", at: ago(10), actor: null, company: { id: "c9", name: "Inchmore Freight" }, task_id: id(1), task_kind: "MESSAGE", code: "DELIVERY_UNKNOWN" },
    ]);
    const events = needs(withLinkedin([task(1, { kind: "CHECK_CONNECTION", needs_person_code: "LOGIN_NEEDED" }), task(2, { kind: "CONNECT", finished_at: ago(5) })]));
    expect(events.map((e) => e.key)).toEqual([`linkedin_needs_person:${id(2)}`, `linkedin_needs_person:${id(1)}`]); // newest first
    for (const e of events) expect(NotificationItem.safeParse({ ...e, read: false }).success).toBe(true);
  });

  it("linkedin_needs_person leaves the bell when the task is no longer NEEDS_PERSON, and is not listed without a finish time, with an unknown kind or code, or outside the window", () => {
    const rows = [
      task(1), // listed
      task(2, { state: "QUEUED", finished_at: null, needs_person_code: null }),
      task(3, { state: "COMPLETED", needs_person_code: null }),
      task(4, { state: "CANCELLED", needs_person_code: null }),
      task(5, { finished_at: null }),
      task(6, { kind: "SEND" }),
      task(7, { needs_person_code: "SOMETHING_ELSE" }),
      task(8, { needs_person_code: null }),
      task(9, { finished_at: new Date(SINCE.getTime() - 1).toISOString() }),
      task(10, { finished_at: SINCE.toISOString() }), // the first instant of the window is inside it
      task(11, { finished_at: "not a time" }),
    ];
    expect(needs(withLinkedin(rows)).map((e) => e.key).sort()).toEqual([`linkedin_needs_person:${id(1)}`, `linkedin_needs_person:${id(10)}`].sort());
    expect(needs(withLinkedin([task(1, { state: "COMPLETED", needs_person_code: null })]))).toEqual([]); // the same row after it left NEEDS_PERSON
  });

  it("linkedin_connection_accepted: one item per CONNECTED contact, keyed by the contact id, at connection_changed_at, with the company only, actor null", () => {
    expect(accepted(withLinkedin([], [contact(1, { company_id: "c9", company_name: "Inchmore Freight" })]))).toEqual([
      { key: `linkedin_connection_accepted:${id(1)}`, kind: "linkedin_connection_accepted", at: ago(10), actor: null, company: { id: "c9", name: "Inchmore Freight" }, contact_id: id(1) },
    ]);
    const events = accepted(withLinkedin([], [contact(1), contact(2, { connection_changed_at: ago(2) })]));
    expect(events.map((e) => e.key)).toEqual([`linkedin_connection_accepted:${id(2)}`, `linkedin_connection_accepted:${id(1)}`]);
    for (const e of events) expect(NotificationItem.safeParse({ ...e, read: false }).success).toBe(true);
  });

  it("linkedin_connection_accepted leaves the bell when the contact is no longer CONNECTED, and is not listed without a change time or outside the window", () => {
    const rows = [
      contact(1), // listed
      contact(2, { connection_state: "NOT_CONNECTED" }),
      contact(3, { connection_state: "REQUEST_PENDING" }),
      contact(4, { connection_state: "NOT_ACCEPTED" }),
      contact(5, { connection_state: "UNKNOWN" }),
      contact(6, { connection_changed_at: null }),
      contact(7, { connection_changed_at: new Date(SINCE.getTime() - 1).toISOString() }),
      contact(8, { connection_changed_at: "not a time" }),
    ];
    expect(accepted(withLinkedin([], rows)).map((e) => e.key)).toEqual([`linkedin_connection_accepted:${id(1)}`]);
  });

  it("neither kind ever carries a name or a link: the items hold the company, ids, the task kind and the fixed code, and nothing else (a row with extra columns adds none)", () => {
    const polluted = { ...task(1), name: "Quentin Zephyrwood", profile_url: "https://www.linkedin.com/in/quentin-z" } as LinkedinTaskSourceRow;
    const pollutedContact = { ...contact(2), name: "Quentin Zephyrwood", profile_url: "https://www.linkedin.com/in/quentin-z" } as LinkedinContactSourceRow;
    const text = JSON.stringify(buildEvents(withLinkedin([polluted], [pollutedContact]), ME, SINCE));
    expect(text).toContain("linkedin_needs_person");
    expect(text).toContain("linkedin_connection_accepted");
    for (const secret of ["Quentin", "Zephyrwood", "linkedin.com", "profile_url"]) expect(text).not.toContain(secret);
  });

  it("they mix with the other kinds in one newest-first list, read flags apply, and the sources are optional (a caller without them gets none)", () => {
    const src = withLinkedin([task(1, { finished_at: ago(3) })], [contact(2, { connection_changed_at: ago(4) })]);
    src.research.push({ id: id(3), company_id: "c1", company_name: "x", status: "RESEARCHED", ended_at: ago(5) });
    const events = buildEvents(src, ME, SINCE);
    expect(events.map((e) => e.kind)).toEqual(["linkedin_needs_person", "linkedin_connection_accepted", "research_finished"]);
    const items = withReadFlags(events, { readAllAt: null, reads: [{ event_key: `linkedin_needs_person:${id(1)}`, event_at: ago(3) }] });
    expect(items.map((i) => i.read)).toEqual([true, false, false]);
    expect(unreadCount(events, { readAllAt: ago(4), reads: [] })).toBe(1); // the cursor covers the contact (4 minutes ago) and the research run, not the newer task
    expect(buildEvents(empty(), ME, SINCE)).toEqual([]);
  });

  it("each kind points into its own table", () => {
    expect(NOTIFICATION_SOURCE_TABLE.linkedin_needs_person).toBe("linkedin_tasks");
    expect(NOTIFICATION_SOURCE_TABLE.linkedin_connection_accepted).toBe("outreach_contacts");
  });
});

describe("the reply kinds (CR-018 phase F3)", () => {
  const reply = (n: number, over: Partial<ReplySourceRow> = {}): ReplySourceRow => ({
    id: id(n), company_id: "c1", company_name: "Marigold Dental", state: "HANDED_OVER", hand_over: ["PRICE_OR_CONTRACT"], updated_at: ago(10), ...over,
  });
  const meeting = (n: number, over: Partial<MeetingSourceRow> = {}): MeetingSourceRow => ({
    id: id(n), company_id: "c1", company_name: "Marigold Dental", outcome: "MEETING", outcome_at: ago(10), outcome_by: null, ...over,
  });
  const withReplies = (replies: ReplySourceRow[], meetings: MeetingSourceRow[] = []): NotificationSources => ({ ...empty(), replies, meetings });
  const needsYou = (src: NotificationSources, viewer = ME) => buildEvents(src, viewer, SINCE).filter((e) => e.kind === "reply_needs_you");
  const booked = (src: NotificationSources, viewer = ME) => buildEvents(src, viewer, SINCE).filter((e) => e.kind === "meeting_booked");

  it("reply_needs_you: one item per HANDED_OVER reply, keyed by the reply id, at updated_at, with the company and the fixed reason codes in contract order, actor null", () => {
    expect(needsYou(withReplies([reply(1, { company_id: "c9", company_name: "Inchmore Freight", hand_over: ["LEGAL_OR_PRIVACY", "PRICE_OR_CONTRACT", "COMPLAINT"] })]))).toEqual([
      { key: `reply_needs_you:${id(1)}`, kind: "reply_needs_you", at: ago(10), actor: null, company: { id: "c9", name: "Inchmore Freight" }, reply_id: id(1), reasons: expect.any(Array) },
    ]);
    const [one] = needsYou(withReplies([reply(1, { hand_over: ["LEGAL_OR_PRIVACY", "PRICE_OR_CONTRACT", "COMPLAINT"] })]));
    expect(one.kind === "reply_needs_you" && one.reasons).toEqual(HAND_OVER_REASONS.filter((r) => ["LEGAL_OR_PRIVACY", "PRICE_OR_CONTRACT", "COMPLAINT"].includes(r)));
    const events = needsYou(withReplies([reply(1), reply(2, { updated_at: ago(5) })]));
    expect(events.map((e) => e.key)).toEqual([`reply_needs_you:${id(2)}`, `reply_needs_you:${id(1)}`]); // newest first
    for (const e of events) expect(NotificationItem.safeParse({ ...e, read: false }).success).toBe(true);
  });

  it("every hand-over reason of the contract is accepted, including the ones the answer step adds (NOT_ALLOWED, CANNOT_RECORD, ANSWERING_OFF), in the contract's order", () => {
    const [e] = needsYou(withReplies([reply(1, { hand_over: [...HAND_OVER_REASONS].reverse() })]));
    expect(e).toMatchObject({ kind: "reply_needs_you", reasons: [...HAND_OVER_REASONS] });
    expect(NotificationItem.safeParse({ ...e, read: false }).success).toBe(true);
    for (const reason of ["NOT_ALLOWED", "CANNOT_RECORD", "ANSWERING_OFF"]) {
      const [only] = needsYou(withReplies([reply(1, { hand_over: [reason] })]));
      expect(only).toMatchObject({ reasons: [reason] });
      expect(NotificationItem.safeParse({ ...only, read: false }).success).toBe(true);
    }
  });

  it("a reply with no known reason code still shows, with UNCLEAR (the contract needs at least one); unknown codes are dropped", () => {
    for (const hand_over of [[], ["SOMETHING_ELSE"]]) {
      const [e] = needsYou(withReplies([reply(1, { hand_over })]));
      expect(e).toMatchObject({ kind: "reply_needs_you", reasons: ["UNCLEAR"] });
      expect(NotificationItem.safeParse({ ...e, read: false }).success).toBe(true);
    }
    expect(needsYou(withReplies([reply(1, { hand_over: ["PRICE_OR_CONTRACT", "SOMETHING_ELSE"] })]))[0]).toMatchObject({ reasons: ["PRICE_OR_CONTRACT"] });
  });

  it("reply_needs_you leaves the bell when the reply is no longer HANDED_OVER, and is not listed without a time or outside the window", () => {
    const rows = [
      reply(1), // listed
      reply(2, { state: "CLOSED" }),
      reply(3, { state: "CLASSIFIED" }),
      reply(4, { state: "NEW" }),
      reply(5, { state: "ANSWERED" }),
      reply(6, { updated_at: null }),
      reply(7, { updated_at: new Date(SINCE.getTime() - 1).toISOString() }),
      reply(8, { updated_at: "not a time" }),
      reply(9, { updated_at: SINCE.toISOString() }), // the first instant of the window is inside it
    ];
    expect(needsYou(withReplies(rows)).map((e) => e.key).sort()).toEqual([`reply_needs_you:${id(1)}`, `reply_needs_you:${id(9)}`].sort());
  });

  it("meeting_booked: one item per outreach record with the outcome MEETING, keyed by the record id, at outcome_at, with the company and the record id, actor you, teammate or null (the system)", () => {
    expect(booked(withReplies([], [meeting(1, { company_id: "c9", company_name: "Inchmore Freight" })]))).toEqual([
      { key: `meeting_booked:${id(1)}`, kind: "meeting_booked", at: ago(10), actor: null, company: { id: "c9", name: "Inchmore Freight" }, outreach_id: id(1) },
    ]);
    expect(booked(withReplies([], [meeting(1, { outcome_by: ME })]))[0].actor).toBe("you");
    expect(booked(withReplies([], [meeting(1, { outcome_by: MATE })]))[0].actor).toBe("teammate");
    const events = booked(withReplies([], [meeting(1), meeting(2, { outcome_at: ago(5) })]));
    expect(events.map((e) => e.key)).toEqual([`meeting_booked:${id(2)}`, `meeting_booked:${id(1)}`]);
    for (const e of events) expect(NotificationItem.safeParse({ ...e, read: false }).success).toBe(true);
  });

  it("meeting_booked leaves the bell when the outcome is not MEETING any more, and is not listed without a time or outside the window", () => {
    const rows = [
      meeting(1), // listed
      meeting(2, { outcome: null }),
      meeting(3, { outcome: "REPLIED" }),
      meeting(4, { outcome_at: null }),
      meeting(5, { outcome_at: new Date(SINCE.getTime() - 1).toISOString() }),
      meeting(6, { outcome_at: "not a time" }),
    ];
    expect(booked(withReplies([], rows)).map((e) => e.key)).toEqual([`meeting_booked:${id(1)}`]);
  });

  it("neither kind carries a reply text, a name or a link: the items hold the company, ids and fixed codes, and nothing else (a row with extra columns adds none)", () => {
    const polluted = { ...reply(1), text: "Call my lawyer please. zq-reply-secret", contact_name: "Quentin Zephyrwood", profile_url: "https://www.linkedin.com/in/quentin-z" } as ReplySourceRow;
    const pollutedMeeting = { ...meeting(2), text: "zq-reply-secret", contact_name: "Quentin Zephyrwood" } as MeetingSourceRow;
    const text = JSON.stringify(buildEvents(withReplies([polluted], [pollutedMeeting]), ME, SINCE));
    expect(text).toContain("reply_needs_you");
    expect(text).toContain("meeting_booked");
    for (const secret of ["zq-reply-secret", "lawyer", "Quentin", "Zephyrwood", "linkedin.com", "profile_url"]) expect(text).not.toContain(secret);
  });

  it("they mix with the other kinds, read flags apply, and the sources are optional (a caller without them gets none)", () => {
    const src = withReplies([reply(1, { updated_at: ago(3) })], [meeting(2, { outcome_at: ago(4) })]);
    src.research.push({ id: id(3), company_id: "c1", company_name: "x", status: "RESEARCHED", ended_at: ago(5) });
    const events = buildEvents(src, ME, SINCE);
    expect(events.map((e) => e.kind)).toEqual(["reply_needs_you", "meeting_booked", "research_finished"]);
    expect(withReadFlags(events, { readAllAt: null, reads: [{ event_key: `reply_needs_you:${id(1)}`, event_at: ago(3) }] }).map((i) => i.read)).toEqual([true, false, false]);
    expect(buildEvents(empty(), ME, SINCE)).toEqual([]);
  });

  it("each kind points into its own table", () => {
    expect(NOTIFICATION_SOURCE_TABLE.reply_needs_you).toBe("replies");
    expect(NOTIFICATION_SOURCE_TABLE.meeting_booked).toBe("outreach_messages");
  });
});

describe("read state per person (decision 4)", () => {
  const ev = { key: `research_finished:${id(1)}`, at: ago(10) };

  it("unread until the cursor passes it or a read mark has the same key and the same time", () => {
    expect(isUnread(ev, { readAllAt: null, reads: [] })).toBe(true);
    expect(isUnread(ev, { readAllAt: ago(11), reads: [] })).toBe(true);
    expect(isUnread(ev, { readAllAt: ago(10), reads: [] })).toBe(false);
    expect(isUnread(ev, { readAllAt: ago(1), reads: [] })).toBe(false);
    expect(isUnread(ev, { readAllAt: null, reads: [{ event_key: ev.key, event_at: ev.at }] })).toBe(false);
    expect(isUnread(ev, { readAllAt: null, reads: [{ event_key: ev.key, event_at: "2026-12-08T11:50:00+00:00" }] })).toBe(false);
  });

  it("a research run tried again keeps its key but gets a new time, so it is unread again", () => {
    const state = { readAllAt: null, reads: [{ event_key: ev.key, event_at: ev.at }] };
    expect(isUnread({ ...ev, at: ago(1) }, state)).toBe(true);
    expect(isUnread({ key: `research_finished:${id(2)}`, at: ev.at }, state)).toBe(true);
  });

  it("counts the unread events of the whole list", () => {
    const events = [ev, { key: `hold_placed:${id(2)}`, at: ago(5) }, { key: `hold_released:${id(2)}`, at: ago(2) }];
    expect(unreadCount(events, { readAllAt: null, reads: [] })).toBe(3);
    expect(unreadCount(events, { readAllAt: ago(6), reads: [{ event_key: `hold_placed:${id(2)}`, event_at: ago(5) }] })).toBe(1);
  });
});

describe("mark all as read: the cursor only moves forward", () => {
  it("goes to the earlier of up_to and the server clock", () => {
    expect(readAllTarget(undefined, NOW)).toBe(NOW.toISOString());
    expect(readAllTarget(ago(5), NOW)).toBe(ago(5));
    expect(readAllTarget("2027-01-01T00:00:00Z", NOW)).toBe(NOW.toISOString());
    expect(readAllTarget("2026-12-08T17:00:00+05:30", NOW)).toBe("2026-12-08T11:30:00.000Z");
  });
  it("never moves back", () => {
    expect(laterCursor(null, ago(5))).toBe(ago(5));
    expect(laterCursor(ago(5), ago(60))).toBe(ago(5));
    expect(laterCursor(ago(60), ago(5))).toBe(ago(5));
    expect(laterCursor("2026-12-08T11:55:00+00:00", ago(60))).toBe(ago(5));
  });
});

describe("paging", () => {
  const items = Array.from({ length: 7 }, (_, i) => ({ key: `research_finished:${id(i + 1)}`, at: ago(i < 3 ? 1 : i) })).sort(newestFirst);

  it("orders newest first and breaks ties by key", () => {
    expect(items.slice(0, 3).map((i) => i.key)).toEqual([3, 2, 1].map((n) => `research_finished:${id(n)}`));
  });

  it("walks every item exactly once, also across items with the same time", () => {
    const seen: string[] = [];
    let after: { at: string; key: string } | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const { page, next } = pageAfter(items, after, 2);
      seen.push(...page.map((p) => p.key));
      if (!next) break;
      after = decodeCursor(next);
      expect(after).not.toBeNull();
    }
    expect(seen).toEqual(items.map((i) => i.key));
  });

  it("the last page has no next cursor", () => {
    expect(pageAfter(items, null, 7).next).toBeNull();
    expect(pageAfter(items, null, 6).next).not.toBeNull();
    expect(pageAfter([], null, 20)).toEqual({ page: [], next: null });
  });

  it("a cursor is at most 200 characters and only one this server made is accepted", () => {
    const c = encodeCursor({ at: ago(1), key: `offer_selected:${id(1)}` });
    expect(c.length).toBeLessThanOrEqual(200);
    expect(decodeCursor(c)).toEqual({ at: ago(1), key: `offer_selected:${id(1)}` });
    const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
    for (const bad of ["", "%%%", "abc", b64("yesterday|research_finished:" + id(1)), b64(`${ago(1)}|research_finished:run_1`), b64(`${ago(1)}`), b64(`2026-12-08T11:59:00Z|research_finished:${id(1)}`)]) {
      expect(decodeCursor(bad), bad).toBeNull();
    }
  });
});
