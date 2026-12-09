/** CR-012 notifications, pure logic (kickoff decisions 3 and 4, AC68): events from the business tables, read state, paging. */
import { describe, expect, it } from "vitest";
import { NotificationItem, NOTIFICATION_WINDOW_DAYS } from "@/lib/contracts";
import {
  buildEvents,
  decodeCursor,
  encodeCursor,
  isUnread,
  laterCursor,
  newestFirst,
  pageAfter,
  readAllTarget,
  unreadCount,
  windowStart,
  withReadFlags,
  type NotificationSources,
} from "./notifications";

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
