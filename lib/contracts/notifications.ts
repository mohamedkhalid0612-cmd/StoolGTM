/**
 * CR-012 notifications (the bell): kickoff decisions 3 and 4, G4-2, AC68. Owner: coordinator.
 *
 *   GET  /api/notifications?limit=&cursor=&unread_only=   NotificationListQuery -> NotificationList        all roles, own organisation only
 *   POST /api/notifications/read                          MarkNotificationsReadInput -> NotificationReadResult   all roles
 *   POST /api/notifications/read-all                      MarkAllNotificationsReadInput -> NotificationReadResult  all roles
 *
 * Every role sees the organisation's events of the last NOTIFICATION_WINDOW_DAYS days, read from the business tables (never
 * the audit log). Read marks are per person: a "read all" cursor plus per-item reads. Automatic import holds are left out.
 * An item is unread when its `at` is after the person's cursor and no read mark has the same key AND the same `at`
 * (`notification_reads.event_at`): trying a failed research run again reuses the run, so its next result keeps the key but
 * gets a new `at`, and shows as unread again.
 * The events carry facts only (names, counts, results); the UI writes the words. A key from another organisation is 404
 * with the same body as an unknown key, writes nothing, and is audited as CROSS_ORG_ACCESS_DENIED.
 */
import { z } from "zod";
import { ImportCounts } from "./company";
import { MAX_SELECTED_OFFERS, OfferKind } from "./offers";
import { OutreachChannel } from "./outreach";
import { ResearchOutcome } from "./run";
import { ActorKind, HoldReason } from "./status";

/** How far back the bell looks (G4-2). */
export const NOTIFICATION_WINDOW_DAYS = 30;
/** The bell checks again every 60 seconds and when the tab gets focus (no live push, G4-2). */
export const NOTIFICATION_POLL_SECONDS = 60;
/** Most notifications in one page, and most keys in one "mark as read" call. */
export const NOTIFICATION_PAGE_MAX = 50;

/**
 * One kind per event, so each event has its own key even when two events come from the same row
 * (a search that finished and was later confirmed; a hold placed and later released).
 * - `research_finished`: a research run ended with a result (`research_runs.ended_at`; cancelled runs are not shown). A run tried
 *   again shows only its latest result (the database keeps only the latest end).
 * - `discovery_finished`: a company search produced its shortlist (`discovery_runs`, status SHORTLISTED or later CONFIRMED), at
 *   `finished_at` (the new column, owner 2026-12-08; runs from before it use `created_at`).
 * - `discovery_failed`: a company search failed (status FAILED), at `finished_at`, or `created_at` for older runs.
 * - `discovery_confirmed`: a shortlist was confirmed (`confirmed_at`).
 * - `import_finished` / `import_failed`: an import completed or failed (`import_jobs`, at `created_at`).
 * - `hold_placed`: a person placed a hold (reason MANUAL, `placed_at`). Automatic import holds are left out (G4-2).
 * - `hold_released`: a person released a hold placed by a person (reason MANUAL, `released_at`). Automatic holds stay out here too.
 * - `offer_selected`: offers were chosen: one item per selection (the one or two `offer_selections` rows that share a `selected_at`),
 *   keyed by the lowest row id of that selection.
 * - `follow_up_due` (CR-015 phase B): a message a person marked as sent has a follow-up date that has arrived and no outcome yet
 *   (`outreach_messages.follow_up_on` at or before the server's day, `outcome` null: the same test as the Due filter and the Home card,
 *   `isFollowUpDue` in lib/domain/outreach.ts). One item per message, keyed by the message row id, at `follow_up_on` as a UTC midnight,
 *   so a date that is moved later makes the item unread again and a message that gets an outcome, or whose date is cleared or moved
 *   to the future, leaves the bell. Only dates inside the bell's window are listed (an older due date stays on the Outreach page).
 *   Reminders only: nothing is sent. Actor null (the date arriving is nobody's action).
 */
export const NOTIFICATION_KINDS = [
  "research_finished",
  "discovery_finished",
  "discovery_failed",
  "discovery_confirmed",
  "import_finished",
  "import_failed",
  "hold_placed",
  "hold_released",
  "offer_selected",
  "follow_up_due",
] as const;
export const NotificationKind = z.enum(NOTIFICATION_KINDS);
export type NotificationKind = z.infer<typeof NotificationKind>;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_RE = new RegExp(`^(${NOTIFICATION_KINDS.join("|")}):(${UUID})$`);

/** `kind:uuid`, where the uuid is the id of the row the event comes from (lower case). The security guard checks the same format. */
export const NotificationKey = z.string().max(80).regex(KEY_RE, "Not a notification key");
export type NotificationKey = z.infer<typeof NotificationKey>;

/** Builds the key of an event. Throws when the id is not a lower-case uuid. */
export function notificationKey(kind: NotificationKind, rowId: string): string {
  const key = `${kind}:${rowId}`;
  if (!KEY_RE.test(key)) throw new Error("notificationKey: the row id must be a lower-case uuid");
  return key;
}

/** Splits a key into its kind and row id, or null when it is not a valid key. */
export function parseNotificationKey(key: string): { kind: NotificationKind; rowId: string } | null {
  const m = KEY_RE.exec(key);
  return m ? { kind: m[1] as NotificationKind, rowId: m[2] } : null;
}

const CompanyRef = z.object({ id: z.string().min(1), name: z.string().max(300) });

const base = {
  key: NotificationKey,
  /** When the event happened. The list is newest first. */
  at: z.iso.datetime({ offset: true }),
  /** Read by the signed-in person (their own read marks; other people's never show). */
  read: z.boolean(),
  /** Who did it, as the viewer sees it. Null when the table does not record a person (research runs, confirmations). */
  actor: ActorKind.nullable(),
};

/**
 * One bell event. Names (company, file) are stored data shown as plain text, never as instructions or markup.
 * The UI turns each kind into words and a link (for example "Research finished for <company>" with the result under it).
 */
export const NotificationItem = z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("research_finished"), company: CompanyRef, run_id: z.string().min(1), outcome: ResearchOutcome }),
  z.object({ ...base, kind: z.literal("discovery_finished"), run_id: z.string().min(1), shortlisted: z.number().int().min(0) }),
  z.object({ ...base, kind: z.literal("discovery_failed"), run_id: z.string().min(1) }),
  z.object({ ...base, kind: z.literal("discovery_confirmed"), run_id: z.string().min(1), shortlisted: z.number().int().min(0) }),
  z.object({ ...base, kind: z.literal("import_finished"), import_id: z.string().min(1), file_name: z.string().max(255).nullable(), counts: ImportCounts }),
  z.object({ ...base, kind: z.literal("import_failed"), import_id: z.string().min(1), file_name: z.string().max(255).nullable() }),
  z.object({ ...base, kind: z.literal("hold_placed"), company: CompanyRef, reason: HoldReason }),
  z.object({ ...base, kind: z.literal("hold_released"), company: CompanyRef, reason: HoldReason }),
  z.object({ ...base, kind: z.literal("offer_selected"), icp_version: z.number().int().min(1), offer_kinds: z.array(OfferKind).min(1).max(MAX_SELECTED_OFFERS) }),
  z.object({ ...base, kind: z.literal("follow_up_due"), company: CompanyRef, outreach_id: z.string().min(1), channel: OutreachChannel, follow_up_on: z.iso.date() }),
]).superRefine((item, ctx) => {
  const key = parseNotificationKey(item.key);
  if (!key) return; // reported by NotificationKey
  if (key.kind !== item.kind) ctx.addIssue({ code: "custom", message: "The key must start with the item's kind", path: ["key"] });
  const rowId = "run_id" in item ? item.run_id : "import_id" in item ? item.import_id : "outreach_id" in item ? item.outreach_id : null;
  if (rowId !== null && rowId !== key.rowId) ctx.addIssue({ code: "custom", message: "The key must end with the id of the row the event comes from", path: ["key"] });
});
export type NotificationItem = z.infer<typeof NotificationItem>;

/** GET /api/notifications query. `cursor` is the opaque `next_cursor` of the previous page. */
export const NotificationListQuery = z.object({
  limit: z.coerce.number().int().min(1).max(NOTIFICATION_PAGE_MAX).default(20),
  cursor: z.string().min(1).max(200).optional(),
  unread_only: z.stringbool().default(false),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuery>;

export const NotificationList = z.object({
  /** Newest first, at most `limit`. */
  notifications: z.array(NotificationItem).max(NOTIFICATION_PAGE_MAX),
  /** Unread events of the signed-in person in the whole window, not only this page. The bell badge shows it. */
  unread_count: z.number().int().min(0),
  /** Null on the last page. */
  next_cursor: z.string().min(1).max(200).nullable(),
  window_days: z.literal(NOTIFICATION_WINDOW_DAYS),
  as_of: z.iso.datetime({ offset: true }),
});
export type NotificationList = z.infer<typeof NotificationList>;

/** POST /api/notifications/read: mark these events as read for the signed-in person. Unknown keys are 404 (same body for another organisation's). */
export const MarkNotificationsReadInput = z
  .object({ keys: z.array(NotificationKey).min(1, "Choose at least one notification").max(NOTIFICATION_PAGE_MAX) })
  .strict();
export type MarkNotificationsReadInput = z.infer<typeof MarkNotificationsReadInput>;

/**
 * POST /api/notifications/read-all: mark everything up to `up_to` as read. The server uses the earlier of `up_to` and its own
 * clock (default: its clock), so a browser clock running ahead cannot hide later events. The cursor only ever moves forward:
 * an `up_to` earlier than the saved cursor changes nothing. Read marks older than the cursor are deleted.
 */
export const MarkAllNotificationsReadInput = z.object({ up_to: z.iso.datetime({ offset: true }).optional() }).strict();
export type MarkAllNotificationsReadInput = z.infer<typeof MarkAllNotificationsReadInput>;

/** Answer to both "mark as read" calls: the new unread count, so the badge updates at once. */
export const NotificationReadResult = z.object({
  unread_count: z.number().int().min(0),
  /** The person's "read all" cursor after the call; null when they never used "Mark all as read". */
  read_all_at: z.iso.datetime({ offset: true }).nullable(),
});
export type NotificationReadResult = z.infer<typeof NotificationReadResult>;
