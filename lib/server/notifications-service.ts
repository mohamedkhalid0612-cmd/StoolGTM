/**
 * CR-012 notifications (the bell), kickoff decisions 3 and 4, plan 4.3, AC68. All roles; the organization and the person always come
 * from the session, never from the request.
 *   GET  /api/notifications            the organization's events of the last 30 days (business tables, never the audit log; with the follow-up
 *                                      reminders of sent messages, CR-015 phase B), with the signed-in person's read flags and unread count
 *   POST /api/notifications/read       mark these events as read for the signed-in person
 *   POST /api/notifications/read-all   move the person's "read all" cursor forward (never back) and drop their older read marks
 * A key that is not an event of the caller's organization is 404 and nothing is written; when the key's row belongs to another
 * organization the attempt is also audited as CROSS_ORG_ACCESS_DENIED (the body is the same either way, NFR-SEC-2).
 */
import { NOTIFICATION_WINDOW_DAYS, parseNotificationKey, type MarkAllNotificationsReadInput, type MarkNotificationsReadInput, type NotificationList, type NotificationListQuery, type NotificationReadResult } from "@/lib/contracts";
import {
  buildEvents,
  decodeCursor,
  isUnread,
  NOTIFICATION_SOURCE_TABLE,
  pageAfter,
  readAllTarget,
  unreadCount,
  windowStart,
  withReadFlags,
  type NotificationSourceTable,
  type ReadState,
} from "@/lib/domain/notifications";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { ApiError, notFound } from "./errors";
import { outreachToday } from "./outreach-service";
import type { Store } from "./store";

const iso = (s: string | null) => (s === null ? null : new Date(s).toISOString());

/**
 * The organization's events of the window, and the person's read state. Call only after the session was checked (it reads the clock).
 * The follow-up reminders (CR-015 phase B) use the server's day from the outreach clock (`outreachToday`, the one the Due filter and the Home card use),
 * so a test that moves that clock moves the bell too; the other events use `now`.
 */
async function load(store: Store, ctx: SessionContext, now: Date) {
  const since = windowStart(now);
  const today = outreachToday();
  const [sources, state] = await Promise.all([store.loadNotificationSources(ctx.org.id, since.toISOString(), today), store.loadNotificationReadState(ctx.org.id, ctx.user.id, since.toISOString())]);
  return { events: buildEvents(sources, ctx.user.id, since, today), state };
}

export async function listNotifications(ctx: SessionContext, q: NotificationListQuery): Promise<NotificationList> {
  const after = q.cursor === undefined ? null : decodeCursor(q.cursor);
  if (q.cursor !== undefined && !after) throw new ApiError("VALIDATION_FAILED", "Some filters are invalid.", { cursor: "This is not a page of this list. Load the list again." });
  const { store } = await getDeps();
  const now = new Date();
  const { events, state } = await load(store, ctx, now);
  const items = withReadFlags(events, state);
  const { page, next } = pageAfter(q.unread_only ? items.filter((i) => !i.read) : items, after, q.limit);
  return { notifications: page, unread_count: items.filter((i) => !i.read).length, next_cursor: next, window_days: NOTIFICATION_WINDOW_DAYS, as_of: now.toISOString() };
}

export async function markNotificationsRead(ctx: SessionContext, input: MarkNotificationsReadInput): Promise<NotificationReadResult> {
  const { store } = await getDeps();
  const now = new Date();
  const { events, state } = await load(store, ctx, now);
  const byKey = new Map(events.map((e) => [e.key, e]));
  const keys = [...new Set(input.keys)];

  const unknown = keys.filter((k) => !byKey.has(k));
  if (unknown.length > 0) {
    // Nothing is written. A key whose row is in another organization is audited; the answer is the same 404 as for any unknown key.
    const byTable = new Map<NotificationSourceTable, Map<string, string[]>>();
    for (const key of unknown) {
      const parsed = parseNotificationKey(key);
      if (!parsed) continue; // the contract schema already refused it
      const table = NOTIFICATION_SOURCE_TABLE[parsed.kind];
      const ids = byTable.get(table) ?? new Map<string, string[]>();
      ids.set(parsed.rowId, [...(ids.get(parsed.rowId) ?? []), key]);
      byTable.set(table, ids);
    }
    for (const [table, ids] of byTable) {
      for (const rowId of await store.notificationRowsInOtherOrg(table, [...ids.keys()], ctx.org.id)) {
        for (const key of ids.get(rowId) ?? []) {
          await store.audit({ orgId: ctx.org.id, actor: ctx.user.id, action: "CROSS_ORG_ACCESS_DENIED", targetType: "notification", targetId: key });
        }
      }
    }
    throw notFound();
  }

  // Only events the person has not read yet get a mark (one already covered by the cursor or by the same mark needs none).
  const fresh = keys.map((k) => byKey.get(k)!).filter((e) => isUnread(e, state));
  if (fresh.length > 0) await store.saveNotificationReads(ctx.org.id, ctx.user.id, fresh.map((e) => ({ key: e.key, at: e.at })), now.toISOString());
  const after: ReadState = { readAllAt: state.readAllAt, reads: [...state.reads.filter((r) => !fresh.some((e) => e.key === r.event_key)), ...fresh.map((e) => ({ event_key: e.key, event_at: e.at }))] };
  return { unread_count: unreadCount(events, after), read_all_at: iso(state.readAllAt) };
}

export async function markAllNotificationsRead(ctx: SessionContext, input: MarkAllNotificationsReadInput): Promise<NotificationReadResult> {
  const { store } = await getDeps();
  const now = new Date();
  // The earlier of up_to and the server clock; the store moves the cursor there only when that is later than the saved one.
  const cursor = await store.advanceNotificationCursor(ctx.org.id, ctx.user.id, readAllTarget(input.up_to, now));
  const { events, state } = await load(store, ctx, now);
  return { unread_count: unreadCount(events, state), read_all_at: iso(cursor) };
}
