/**
 * CR-012 notifications (the bell): pure logic. Kickoff decisions 3 and 4, plan 4.3, contract lib/contracts/notifications.ts, AC68.
 *
 * - The events come from rows of the business tables (research runs, company searches, imports, manual holds, offer selections, the
 *   sent messages whose follow-up date has arrived, and, CR-016 phase E2, the LinkedIn companion's tasks that stopped for a person and the contacts
 *   that accepted a connection, and, CR-018 phase F3, the replies handed to a person and the messages that got the outcome MEETING), never from the audit log. The store reads the rows of the last NOTIFICATION_WINDOW_DAYS days; this file turns them into items.
 * - Read state is per person: a "read all" cursor and per-event read marks. An item is unread when its `at` is after the cursor and no
 *   read mark has the same key and the same `at` (a run tried again keeps its key but gets a new `at`, so it shows as unread again).
 * - Items carry facts only (names, counts, results). The UI writes the words.
 * Times are compared to the millisecond (`Date.parse`), and every `at` leaves here as `toISOString()`.
 * No database, no network, no clock: the caller passes the times (and, for the follow-up reminders, the server's day).
 */
import {
  HAND_OVER_REASONS,
  ImportCounts,
  MAX_SELECTED_OFFERS,
  NOTIFICATION_WINDOW_DAYS,
  NeedsPersonCode,
  NotificationKey,
  OfferKind,
  ResearchOutcome,
  TaskKind,
  notificationKey,
  type ActorKind,
  type HandOverReason,
  type HoldReason,
  type NotificationItem,
  type NotificationKind,
  type OutreachChannel,
  type OutreachOutcome,
} from "@/lib/contracts";
import { isFollowUpDue } from "./outreach";

// ---------- Source rows (what the store reads, service role, filtered by organization) ----------

/** `research_runs` with the company name. */
export interface ResearchSourceRow {
  id: string;
  company_id: string;
  company_name: string;
  status: string;
  ended_at: string | null;
}

/** `discovery_runs`. `finished_at` is null for runs from before the column existed (P-45): those are dated by `created_at`. */
export interface DiscoverySourceRow {
  id: string;
  status: string;
  /** `counts.shortlisted` of the run. */
  shortlisted: number;
  created_by: string | null;
  created_at: string;
  finished_at: string | null;
  confirmed_at: string | null;
}

/** `import_jobs`. */
export interface ImportSourceRow {
  id: string;
  file_name: string | null;
  status: string;
  counts: unknown;
  attested_by: string | null;
  created_at: string;
}

/** `holds` with the company name. */
export interface HoldSourceRow {
  id: string;
  company_id: string;
  company_name: string;
  reason: HoldReason;
  placed_by: string | null;
  placed_at: string | null;
  released_by: string | null;
  released_at: string | null;
}

/** `offer_selections`. Rows that share a `selected_at` are one selection. */
export interface SelectionSourceRow {
  id: string;
  icp_version: number;
  offer_kind: string;
  selected_by: string | null;
  selected_at: string;
}

/**
 * `outreach_messages` with the company name (CR-015 phase B): the messages a person marked as sent that still wait for an outcome and have a follow-up date.
 * The store reads only the ones that can be due (outcome none, date from the window to the server's day); `buildEvents` applies `isFollowUpDue` again.
 */
export interface OutreachSourceRow {
  id: string;
  company_id: string;
  company_name: string;
  channel: OutreachChannel;
  outcome: OutreachOutcome | null;
  /** A plain date (YYYY-MM-DD). */
  follow_up_on: string | null;
}

/**
 * `linkedin_tasks` with the company name (CR-016 phase E2): the tasks the companion stopped on (state NEEDS_PERSON). The row carries NO contact: the bell is read by every role and a
 * contact's name and profile link are personal data for Reviewer and Admin only, so the store never selects them for the bell. The store reads only the tasks in state NEEDS_PERSON
 * finished inside the window; `buildEvents` applies the state test again.
 */
export interface LinkedinTaskSourceRow {
  id: string;
  company_id: string;
  company_name: string;
  kind: string;
  state: string;
  needs_person_code: string | null;
  finished_at: string | null;
}

/**
 * `outreach_contacts` with the company name (CR-016 phase E2): the contacts whose connection is accepted (state CONNECTED). Only the id, the company and the time of the change: never the
 * contact's name or profile link. The store reads only the CONNECTED contacts changed inside the window; `buildEvents` applies the state test again.
 */
export interface LinkedinContactSourceRow {
  id: string;
  company_id: string;
  company_name: string;
  connection_state: string;
  connection_changed_at: string | null;
}

/**
 * `replies` with the company name (CR-018 phase F3): the replies handed to a person (state HANDED_OVER). The row carries the fixed reason codes and the time it was handed over (`updated_at`): NEVER the
 * reply text and never a contact's name or link (the bell is read by every role). The store reads only the HANDED_OVER replies handed over inside the window; `buildEvents` applies the state test again.
 */
export interface ReplySourceRow {
  id: string;
  company_id: string;
  company_name: string;
  state: string;
  hand_over: readonly string[];
  updated_at: string | null;
}

/**
 * `outreach_messages` with the company name (CR-018 phase F3): the messages with the outcome MEETING, by a person or by the system reading a confirmation. The store reads only the ones whose outcome
 * time is inside the window; `buildEvents` applies the outcome test again. No text, no contact.
 */
export interface MeetingSourceRow {
  id: string;
  company_id: string;
  company_name: string;
  outcome: OutreachOutcome | null;
  outcome_at: string | null;
  /** The person who recorded it; null when the system did (or the person's account is gone). */
  outcome_by: string | null;
}

export interface NotificationSources {
  research: ResearchSourceRow[];
  discovery: DiscoverySourceRow[];
  imports: ImportSourceRow[];
  holds: HoldSourceRow[];
  selections: SelectionSourceRow[];
  /** Optional so a caller that builds the sources by hand (a test) needs no outreach rows. */
  outreach?: OutreachSourceRow[];
  /** Optional like `outreach` (CR-016 phase E2). */
  linkedinTasks?: LinkedinTaskSourceRow[];
  /** Optional like `outreach` (CR-016 phase E2). */
  linkedinContacts?: LinkedinContactSourceRow[];
  /** Optional like `outreach` (CR-018 phase F3). */
  replies?: ReplySourceRow[];
  /** Optional like `outreach` (CR-018 phase F3). */
  meetings?: MeetingSourceRow[];
}

/** The table each kind's key points into (cross-organization check of an unknown key). */
export type NotificationSourceTable = "research_runs" | "discovery_runs" | "import_jobs" | "holds" | "offer_selections" | "outreach_messages" | "linkedin_tasks" | "outreach_contacts" | "replies";
export const NOTIFICATION_SOURCE_TABLE: Record<NotificationKind, NotificationSourceTable> = {
  research_finished: "research_runs",
  discovery_finished: "discovery_runs",
  discovery_failed: "discovery_runs",
  discovery_confirmed: "discovery_runs",
  import_finished: "import_jobs",
  import_failed: "import_jobs",
  hold_placed: "holds",
  hold_released: "holds",
  offer_selected: "offer_selections",
  follow_up_due: "outreach_messages",
  linkedin_needs_person: "linkedin_tasks",
  linkedin_connection_accepted: "outreach_contacts",
  reply_needs_you: "replies",
  meeting_booked: "outreach_messages",
};

// ---------- Read state (notification_cursors, notification_reads) ----------

/** One person's read state: the "read all" cursor (null when never used) and their read marks (key and the event time they read). */
export interface ReadState {
  readAllAt: string | null;
  reads: { event_key: string; event_at: string }[];
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** An item before the viewer's read state is applied. */
export type NotificationEvent = DistributiveOmit<NotificationItem, "read">;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Start of the bell's window: NOTIFICATION_WINDOW_DAYS before `now`. */
export function windowStart(now: Date): Date {
  return new Date(now.getTime() - NOTIFICATION_WINDOW_DAYS * DAY_MS);
}

const ms = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};
const iso = (t: number) => new Date(t).toISOString();

/** The UTC day (YYYY-MM-DD) of an instant: the first day a follow-up date can have to be inside the bell's window (the stores use it to read fewer rows). */
export function dayOfInstant(instantIso: string): string {
  return new Date(instantIso).toISOString().slice(0, 10);
}

/** "you" when the person who did it is the viewer, "teammate" for anyone else, null when the table records nobody. */
export function actorFor(personId: string | null, viewerId: string): ActorKind | null {
  if (!personId) return null;
  return personId === viewerId ? "you" : "teammate";
}

const keyOf = (kind: NotificationKind, rowId: string): string | null => {
  try {
    return notificationKey(kind, rowId);
  } catch {
    return null; // not a lower-case uuid: no event (cannot happen with database ids)
  }
};

const companyRef = (id: string, name: string) => ({ id, name: name.slice(0, 300) });
const OUTCOMES = new Set<string>(ResearchOutcome.options);
const ZERO_COUNTS: ImportCounts = { total: 0, accepted: 0, rejected_invalid: 0, duplicate: 0, suppressed: 0, blocked_existing_client: 0, on_hold: 0 };
const KIND_ORDER = OfferKind.options;

/**
 * Turns the source rows into the bell's events of the window (`at` at or after `since`), newest first (ties by key, descending).
 * Rules (contract comments of NOTIFICATION_KINDS):
 * - research_finished: a run with a result (not CANCELLED, not active) at `ended_at`; actor null (the table records nobody).
 * - discovery_finished / discovery_failed: at `finished_at`, or `created_at` for older runs; actor from `created_by`.
 *   A confirmed run still has its finished event.
 * - discovery_confirmed: at `confirmed_at`; actor null.
 * - import_finished / import_failed: completed or failed imports at `created_at`; actor from `attested_by`.
 * - hold_placed / hold_released: MANUAL holds only (automatic import holds are left out, G4-2), at `placed_at` / `released_at`.
 * - offer_selected: one item per selection (rows sharing `selected_at`), keyed by the lowest row id; actor from `selected_by`.
 * - follow_up_due (CR-015 phase B): a sent message that passes `isFollowUpDue(row, today)` (no outcome, follow-up date today or earlier: the same test as the Due
 *   filter and the Home card), at `follow_up_on` as a UTC midnight, so a date moved later makes the item unread again; actor null. Like every other event it is
 *   listed only when its `at` is inside the window. `today` is the server's day (YYYY-MM-DD, the outreach clock): without it there are no reminders.
 * - linkedin_needs_person (CR-016 phase E2): a LinkedIn task in state NEEDS_PERSON at `finished_at`, keyed by the task id, with the company, the task kind and the fixed code; actor null.
 *   It leaves the bell when the task is no longer NEEDS_PERSON. No contact name or link is ever in it.
 * - linkedin_connection_accepted (CR-016 phase E2): a contact whose `connection_state` is CONNECTED at `connection_changed_at`, keyed by the contact id, with the company only; actor null.
 *   It leaves the bell when the contact is no longer CONNECTED. No contact name or link is ever in it.
 * - reply_needs_you (CR-018 phase F3): a reply in state HANDED_OVER at `updated_at` (the time it was handed over: a reply in that state is not changed until a person closes it), keyed by the reply id, with
 *   the company and the fixed reason codes (never the text, a name or a link); a reply with no code in the list gets `UNCLEAR` (the contract needs at least one). It leaves the bell when the reply is
 *   CLOSED. Actor null.
 * - meeting_booked (CR-018 phase F3): an outreach record whose outcome is MEETING at `outcome_at`, keyed by the record id, with the company only. Actor: the person who recorded it ("you" or "teammate"),
 *   null when the system read the confirmation. It leaves the bell when the outcome is no longer MEETING.
 */
export function buildEvents(src: NotificationSources, viewerId: string, since: Date, today?: string): NotificationEvent[] {
  const from = since.getTime();
  const out: NotificationEvent[] = [];
  const push = (t: number | null, e: NotificationEvent | null) => {
    if (t !== null && t >= from && e) out.push(e);
  };

  for (const r of src.research) {
    const t = ms(r.ended_at);
    const key = keyOf("research_finished", r.id);
    if (t === null || !key || !OUTCOMES.has(r.status)) continue;
    push(t, { key, kind: "research_finished", at: iso(t), actor: null, company: companyRef(r.company_id, r.company_name), run_id: r.id, outcome: r.status as ResearchOutcome });
  }

  for (const r of src.discovery) {
    const shortlisted = Number.isInteger(r.shortlisted) && r.shortlisted >= 0 ? r.shortlisted : 0;
    const finished = ms(r.finished_at) ?? ms(r.created_at);
    const actor = actorFor(r.created_by, viewerId);
    if (r.status === "SHORTLISTED" || r.status === "CONFIRMED") {
      const key = keyOf("discovery_finished", r.id);
      push(finished, key && finished !== null ? { key, kind: "discovery_finished", at: iso(finished), actor, run_id: r.id, shortlisted } : null);
    } else if (r.status === "FAILED") {
      const key = keyOf("discovery_failed", r.id);
      push(finished, key && finished !== null ? { key, kind: "discovery_failed", at: iso(finished), actor, run_id: r.id } : null);
    }
    const confirmed = ms(r.confirmed_at);
    if (r.status === "CONFIRMED" && confirmed !== null) {
      const key = keyOf("discovery_confirmed", r.id);
      push(confirmed, key ? { key, kind: "discovery_confirmed", at: iso(confirmed), actor: null, run_id: r.id, shortlisted } : null);
    }
  }

  for (const j of src.imports) {
    const t = ms(j.created_at);
    if (t === null) continue;
    const actor = actorFor(j.attested_by, viewerId);
    const file_name = j.file_name === null ? null : j.file_name.slice(0, 255);
    if (j.status === "completed") {
      const key = keyOf("import_finished", j.id);
      const counts = ImportCounts.safeParse(j.counts);
      push(t, key ? { key, kind: "import_finished", at: iso(t), actor, import_id: j.id, file_name, counts: counts.success ? counts.data : ZERO_COUNTS } : null);
    } else if (j.status === "failed") {
      const key = keyOf("import_failed", j.id);
      push(t, key ? { key, kind: "import_failed", at: iso(t), actor, import_id: j.id, file_name } : null);
    }
  }

  for (const h of src.holds) {
    if (h.reason !== "MANUAL") continue; // automatic import holds never reach the bell
    const company = companyRef(h.company_id, h.company_name);
    const placed = ms(h.placed_at);
    const placedKey = keyOf("hold_placed", h.id);
    push(placed, placedKey && placed !== null ? { key: placedKey, kind: "hold_placed", at: iso(placed), actor: actorFor(h.placed_by, viewerId), company, reason: h.reason } : null);
    const released = ms(h.released_at);
    const releasedKey = keyOf("hold_released", h.id);
    push(released, releasedKey && released !== null ? { key: releasedKey, kind: "hold_released", at: iso(released), actor: actorFor(h.released_by, viewerId), company, reason: h.reason } : null);
  }

  const selections = new Map<string, SelectionSourceRow[]>();
  for (const s of src.selections) {
    const t = ms(s.selected_at);
    if (t === null) continue;
    const group = selections.get(String(t)) ?? [];
    group.push(s);
    selections.set(String(t), group);
  }
  for (const [t, rows] of selections) {
    const first = [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0];
    const key = keyOf("offer_selected", first.id);
    const kinds = KIND_ORDER.filter((k) => rows.some((r) => r.offer_kind === k)).slice(0, MAX_SELECTED_OFFERS);
    if (!key || kinds.length === 0 || !Number.isInteger(first.icp_version) || first.icp_version < 1) continue;
    push(Number(t), { key, kind: "offer_selected", at: iso(Number(t)), actor: actorFor(first.selected_by, viewerId), icp_version: first.icp_version, offer_kinds: kinds });
  }

  if (today !== undefined) {
    for (const m of src.outreach ?? []) {
      if (!isFollowUpDue(m, today)) continue; // the one definition of "due"
      const t = followUpInstant(m.follow_up_on);
      const key = keyOf("follow_up_due", m.id);
      push(t, key && t !== null && m.follow_up_on !== null ? { key, kind: "follow_up_due", at: iso(t), actor: null, company: companyRef(m.company_id, m.company_name), outreach_id: m.id, channel: m.channel, follow_up_on: m.follow_up_on } : null);
    }
  }

  for (const x of src.linkedinTasks ?? []) {
    if (x.state !== "NEEDS_PERSON") continue; // the task left that state: it leaves the bell
    const t = ms(x.finished_at);
    const key = keyOf("linkedin_needs_person", x.id);
    const task_kind = TaskKind.safeParse(x.kind);
    const code = NeedsPersonCode.safeParse(x.needs_person_code);
    if (!task_kind.success || !code.success) continue; // not a kind or code of the contract (cannot happen with database rows): no event rather than a made-up one
    push(t, key && t !== null ? { key, kind: "linkedin_needs_person", at: iso(t), actor: null, company: companyRef(x.company_id, x.company_name), task_id: x.id, task_kind: task_kind.data, code: code.data } : null);
  }

  for (const c of src.linkedinContacts ?? []) {
    if (c.connection_state !== "CONNECTED") continue; // the contact left that state: it leaves the bell
    const t = ms(c.connection_changed_at);
    const key = keyOf("linkedin_connection_accepted", c.id);
    push(t, key && t !== null ? { key, kind: "linkedin_connection_accepted", at: iso(t), actor: null, company: companyRef(c.company_id, c.company_name), contact_id: c.id } : null);
  }

  const knownReasons = new Set<string>(HAND_OVER_REASONS);
  for (const r of src.replies ?? []) {
    if (r.state !== "HANDED_OVER") continue; // a closed reply leaves the bell
    const t = ms(r.updated_at);
    const key = keyOf("reply_needs_you", r.id);
    const codes = HAND_OVER_REASONS.filter((code) => r.hand_over.includes(code) && knownReasons.has(code));
    const reasons: HandOverReason[] = codes.length > 0 ? codes : ["UNCLEAR"];
    push(t, key && t !== null ? { key, kind: "reply_needs_you", at: iso(t), actor: null, company: companyRef(r.company_id, r.company_name), reply_id: r.id, reasons } : null);
  }

  for (const m of src.meetings ?? []) {
    if (m.outcome !== "MEETING") continue; // the outcome changed: it leaves the bell
    const t = ms(m.outcome_at);
    const key = keyOf("meeting_booked", m.id);
    push(t, key && t !== null ? { key, kind: "meeting_booked", at: iso(t), actor: actorFor(m.outcome_by, viewerId), company: companyRef(m.company_id, m.company_name), outreach_id: m.id } : null);
  }

  return out.sort(newestFirst);
}

/** A follow-up date (YYYY-MM-DD) as the UTC midnight that starts it, or null when it is not a real calendar date. */
function followUpInstant(date: string | null): number | null {
  if (date === null || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const t = Date.parse(`${date}T00:00:00.000Z`);
  return Number.isNaN(t) || iso(t).slice(0, 10) !== date ? null : t; // 2026-02-30 would roll over into March
}

/** Newest first; the same time is ordered by key, descending, so pages are stable. */
export function newestFirst(a: { at: string; key: string }, b: { at: string; key: string }): number {
  const d = Date.parse(b.at) - Date.parse(a.at);
  if (d !== 0) return d;
  return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
}

/** True when the viewer has not read this event: after their cursor and no read mark with the same key and the same time. */
export function isUnread(event: { key: string; at: string }, state: ReadState): boolean {
  const at = Date.parse(event.at);
  const cursor = ms(state.readAllAt);
  if (cursor !== null && at <= cursor) return false;
  return !state.reads.some((r) => r.event_key === event.key && ms(r.event_at) === at);
}

export function withReadFlags(events: NotificationEvent[], state: ReadState): NotificationItem[] {
  return events.map((e) => ({ ...e, read: !isUnread(e, state) }) as NotificationItem);
}

export function unreadCount(events: { key: string; at: string }[], state: ReadState): number {
  return events.filter((e) => isUnread(e, state)).length;
}

// ---------- Paging ----------

/** The opaque `next_cursor`: the time and key of the last item of a page. */
export function encodeCursor(item: { at: string; key: string }): string {
  return Buffer.from(`${item.at}|${item.key}`, "utf8").toString("base64url");
}

/** The position a `cursor` names, or null when it is not one this server made. */
export function decodeCursor(cursor: string): { at: string; key: string } | null {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(cursor)) return null;
  const text = Buffer.from(cursor, "base64url").toString("utf8");
  const bar = text.indexOf("|");
  if (bar < 0) return null;
  const at = text.slice(0, bar);
  const key = text.slice(bar + 1);
  const t = ms(at);
  if (t === null || iso(t) !== at || !NotificationKey.safeParse(key).success) return null;
  return { at, key };
}

/** One page of a newest-first list: the items after `after` (exclusive), at most `limit`, and the cursor of the next page (null on the last). */
export function pageAfter<T extends { at: string; key: string }>(items: T[], after: { at: string; key: string } | null, limit: number): { page: T[]; next: string | null } {
  const rest = after ? items.filter((i) => newestFirst(after, i) < 0) : items; // the items that sort after the cursor
  const page = rest.slice(0, limit);
  const next = rest.length > limit ? encodeCursor(page[page.length - 1]) : null;
  return { page, next };
}

// ---------- "Mark all as read" ----------

/**
 * Where "mark all as read" asks the cursor to go: the earlier of `upTo` and the server clock, so a browser clock running ahead cannot
 * hide later events. The store moves the cursor there only when that is later than the saved cursor (it never moves back).
 */
export function readAllTarget(upTo: string | undefined, now: Date): string {
  return iso(Math.min(ms(upTo) ?? now.getTime(), now.getTime()));
}

/** The later of two cursor times (null counts as "never"): the cursor after a forward-only move. */
export function laterCursor(saved: string | null, target: string): string {
  const s = ms(saved);
  const t = ms(target)!;
  return iso(s !== null && s > t ? s : t);
}
