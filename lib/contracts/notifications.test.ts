import { describe, expect, it } from "vitest";
import {
  MarkAllNotificationsReadInput,
  MarkNotificationsReadInput,
  NOTIFICATION_KINDS,
  NOTIFICATION_PAGE_MAX,
  NotificationItem,
  NotificationKey,
  NotificationList,
  NotificationListQuery,
  NotificationReadResult,
  notificationKey,
  parseNotificationKey,
} from "./notifications";

const RUN = "0f0f0f0f-0000-4000-8000-000000000001";
const at = "2026-12-08T10:00:00.000Z";
const counts = { total: 18, accepted: 14, rejected_invalid: 1, duplicate: 1, suppressed: 0, blocked_existing_client: 0, on_hold: 2 };
const research = { key: `research_finished:${RUN}`, kind: "research_finished", at, read: false, actor: null, company: { id: "c1", name: "Draycott Chilled Foods" }, run_id: RUN, outcome: "RESEARCHED" };

describe("notification keys (decision 4)", () => {
  it("are kind:uuid, one kind per event", () => {
    for (const kind of NOTIFICATION_KINDS) expect(NotificationKey.safeParse(`${kind}:${RUN}`).success).toBe(true);
    expect(notificationKey("hold_placed", RUN)).toBe(`hold_placed:${RUN}`);
    expect(parseNotificationKey(`discovery_confirmed:${RUN}`)).toEqual({ kind: "discovery_confirmed", rowId: RUN });
  });

  it("a search that finished and was confirmed, or a hold placed and released, gives two different keys", () => {
    expect(notificationKey("discovery_finished", RUN)).not.toBe(notificationKey("discovery_confirmed", RUN));
    expect(notificationKey("hold_placed", RUN)).not.toBe(notificationKey("hold_released", RUN));
  });

  it("rejects unknown kinds, upper case, other id shapes and anything around the key", () => {
    for (const bad of [`unknown:${RUN}`, `research_finished:${RUN.toUpperCase()}`, "research_finished:run_1", `research_finished:${RUN} `, ` research_finished:${RUN}`, `research_finished:${RUN}\n`, `research_finished:${RUN}:x`, `Research_finished:${RUN}`]) {
      expect(NotificationKey.safeParse(bad).success).toBe(false);
      expect(parseNotificationKey(bad)).toBeNull();
    }
    expect(() => notificationKey("research_finished", "run_1")).toThrow();
  });
});

describe("notification items", () => {
  it("carry facts only, per kind", () => {
    expect(NotificationItem.safeParse(research).success).toBe(true);
    expect(NotificationItem.safeParse({ key: `import_finished:${RUN}`, kind: "import_finished", at, read: true, actor: "you", import_id: RUN, file_name: "trade-show-leads.csv", counts }).success).toBe(true);
    expect(NotificationItem.safeParse({ key: `discovery_finished:${RUN}`, kind: "discovery_finished", at, read: false, actor: "teammate", run_id: RUN, shortlisted: 22 }).success).toBe(true);
    expect(NotificationItem.safeParse({ key: `hold_released:${RUN}`, kind: "hold_released", at, read: false, actor: "teammate", company: { id: "c2", name: "Inchmore Freight" }, reason: "PERSONAL_DATA_RISK" }).success).toBe(true);
    expect(NotificationItem.safeParse({ key: `offer_selected:${RUN}`, kind: "offer_selected", at, read: false, actor: "you", icp_version: 3, offer_kinds: ["REGULAR"] }).success).toBe(true);
  });

  it("a follow-up that is due carries the company, the channel and the date, and its key ends with the message row", () => {
    const due = { key: `follow_up_due:${RUN}`, kind: "follow_up_due", at: "2026-12-14T00:00:00.000Z", read: false, actor: null, company: { id: "c3", name: "Harbour Cold Chain" }, outreach_id: RUN, channel: "email", follow_up_on: "2026-12-14" };
    expect(NotificationItem.safeParse(due).success).toBe(true);
    expect(NotificationItem.safeParse({ ...due, channel: "sms" }).success).toBe(false);
    expect(NotificationItem.safeParse({ ...due, follow_up_on: "14 Dec" }).success).toBe(false);
    expect(NotificationItem.safeParse({ ...due, outreach_id: "0f0f0f0f-0000-4000-8000-000000000002" }).success).toBe(false);
    expect(NotificationItem.safeParse({ ...due, key: `hold_placed:${RUN}` }).success).toBe(false);
  });

  it("one item per offer selection, with its one or two offers", () => {
    const sel = { key: `offer_selected:${RUN}`, kind: "offer_selected", at, read: false, actor: "you", icp_version: 3 };
    expect(NotificationItem.safeParse({ ...sel, offer_kinds: ["NO_BRAINER_A", "REGULAR"] }).success).toBe(true);
    expect(NotificationItem.safeParse({ ...sel, offer_kinds: [] }).success).toBe(false);
    expect(NotificationItem.safeParse({ ...sel, offer_kinds: ["NO_BRAINER_A", "NO_BRAINER_B", "REGULAR"] }).success).toBe(false);
  });

  it("the key belongs to the item: same kind, same row", () => {
    const OTHER = "0f0f0f0f-0000-4000-8000-000000000002";
    expect(NotificationItem.safeParse({ ...research, key: `hold_placed:${RUN}` }).success).toBe(false);
    expect(NotificationItem.safeParse({ ...research, key: `research_finished:${OTHER}` }).success).toBe(false);
    expect(NotificationItem.safeParse({ ...research, run_id: OTHER }).success).toBe(false);
  });

  it("a cancelled run is not a research result", () => {
    expect(NotificationItem.safeParse({ ...research, outcome: "CANCELLED" }).success).toBe(false);
  });

  it("the actor is you, a teammate, automatic, or not recorded", () => {
    for (const actor of ["you", "teammate", "automatic", null]) expect(NotificationItem.safeParse({ ...research, actor }).success).toBe(true);
    expect(NotificationItem.safeParse({ ...research, actor: "system" }).success).toBe(false);
  });

  it("an item missing its kind's facts is rejected", () => {
    const noOutcome: Record<string, unknown> = { ...research };
    delete noOutcome.outcome;
    expect(NotificationItem.safeParse(noOutcome).success).toBe(false);
    expect(NotificationItem.safeParse({ ...research, kind: "import_finished" }).success).toBe(false);
  });
});

describe("list and read calls (AC68)", () => {
  it("the list query reads URL strings", () => {
    expect(NotificationListQuery.parse({})).toEqual({ limit: 20, unread_only: false });
    expect(NotificationListQuery.parse({ limit: "50", unread_only: "true", cursor: "abc" })).toEqual({ limit: 50, unread_only: true, cursor: "abc" });
    expect(NotificationListQuery.safeParse({ limit: String(NOTIFICATION_PAGE_MAX + 1) }).success).toBe(false);
    expect(NotificationListQuery.safeParse({ unread_only: "maybe" }).success).toBe(false);
  });

  it("the list carries the unread count, the 30-day window and the next cursor", () => {
    expect(NotificationList.safeParse({ notifications: [research], unread_count: 3, next_cursor: null, window_days: 30, as_of: at }).success).toBe(true);
    expect(NotificationList.safeParse({ notifications: [research], unread_count: 3, next_cursor: null, window_days: 7, as_of: at }).success).toBe(false);
  });

  it("mark as read takes 1 to 50 valid keys and nothing else", () => {
    expect(MarkNotificationsReadInput.safeParse({ keys: [research.key] }).success).toBe(true);
    expect(MarkNotificationsReadInput.safeParse({ keys: [] }).success).toBe(false);
    expect(MarkNotificationsReadInput.safeParse({ keys: Array.from({ length: NOTIFICATION_PAGE_MAX + 1 }, () => research.key) }).success).toBe(false);
    expect(MarkNotificationsReadInput.safeParse({ keys: ["research_finished:x"] }).success).toBe(false);
    expect(MarkNotificationsReadInput.safeParse({ keys: [research.key], user_id: "someone-else" }).success).toBe(false);
  });

  it("mark all as read takes an optional time and nothing else", () => {
    expect(MarkAllNotificationsReadInput.safeParse({}).success).toBe(true);
    expect(MarkAllNotificationsReadInput.safeParse({ up_to: at }).success).toBe(true);
    expect(MarkAllNotificationsReadInput.safeParse({ up_to: "yesterday" }).success).toBe(false);
    expect(MarkAllNotificationsReadInput.safeParse({ org_id: "other" }).success).toBe(false);
  });

  it("both answer with the new unread count and the cursor", () => {
    expect(NotificationReadResult.safeParse({ unread_count: 0, read_all_at: at }).success).toBe(true);
    expect(NotificationReadResult.safeParse({ unread_count: 2, read_all_at: null }).success).toBe(true);
  });
});
