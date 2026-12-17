/**
 * CR-018 phase F1: the small steps the Autopilot services share (audit, the settings view, the day, the contact a message goes to). Every function takes the verified organization id and the store;
 * none reads a session, so a person's request (settings, status) and the system's tick use the same code.
 *
 * Audit (the contract's rule): details hold ids, fixed codes, field names and counts ONLY. Never a draft's text, a contact's name or link, a reply, a token or the confirmation phrase.
 */
import {
  AUTOPILOT_LIMIT_CEILINGS,
  type AutopilotAuditAction,
  type AutopilotSettingsView,
  type TaskKind,
} from "@/lib/contracts";
import { contactAllowed } from "@/lib/domain/draft-gate";
import type { DraftRow } from "@/lib/domain/draft-facts";
import { zonedDate, type ContactRow } from "@/lib/domain/linkedin";
import type { AutopilotSettingsRow } from "./autopilot-store";
import { ApiError } from "./errors";
import { cancelOpenTask, settingsOf } from "./linkedin-core";
import type { Store } from "./store";

export type AutopilotTarget = "autopilot_settings" | "draft";

/** One audit row of the Autopilot. `actor` is the Admin's id for a settings change and `null` for the system. */
export async function auditAutopilot(
  store: Store,
  orgId: string,
  actor: string | null,
  action: AutopilotAuditAction,
  target: { type: AutopilotTarget; id: string } | null,
  details: Record<string, unknown> = {},
): Promise<void> {
  await store.audit({ orgId, actor, action, ...(target ? { targetType: target.type, targetId: target.id } : {}), details });
}

/** The ceilings the form shows, so a screen never hard-codes them. */
const CEILINGS = { discovery_runs_per_day: AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day, companies_per_day: AUTOPILOT_LIMIT_CEILINGS.companies_per_day } as const;

const DEFAULT_VIEW = { enabled: false, min_band: "HIGH", discovery_runs_per_day: 1, companies_per_day: 3, follow_up_after_days: 5, find_contacts: false, read_replies: false, answer_replies: false, booking_link: null } as const;

/** The settings as the screens read them. An organization that never saved any gets the defaults, switched off. `updated_by` and the tick bookkeeping never leave the server. */
export function settingsViewOf(row: AutopilotSettingsRow | null): AutopilotSettingsView {
  if (!row) return { ...DEFAULT_VIEW, paused: false, pause_reason: null, paused_at: null, updated_at: null, ceilings: { ...CEILINGS } };
  return {
    enabled: row.enabled,
    min_band: row.min_band,
    discovery_runs_per_day: row.discovery_runs_per_day,
    companies_per_day: row.companies_per_day,
    follow_up_after_days: row.follow_up_after_days,
    find_contacts: row.find_contacts,
    read_replies: row.read_replies,
    answer_replies: row.answer_replies,
    booking_link: row.booking_link,
    paused: row.paused,
    pause_reason: row.pause_reason,
    paused_at: row.paused_at ? new Date(row.paused_at).toISOString() : null,
    updated_at: new Date(row.updated_at).toISOString(),
    ceilings: { ...CEILINGS },
  };
}

/** The organization's LinkedIn settings (the time zone, the limits, the switches) and the Autopilot's calendar day: the day in that time zone. */
export async function linkedinAndDay(store: Store, orgId: string, at: Date) {
  const li = await settingsOf(store, orgId);
  return { li, day: zonedDate(at, li.timezone) };
}

/**
 * The contact a message goes to. A first message: the organization's oldest contact for the company that can be written to now (a connected one, a request that is queued or pending, or one a
 * request may be made to); when none can, the oldest one (the gate then says CONTACT_NOT_ALLOWED); `null` when there is none. A follow-up: the contact that received the first message (the
 * contact of its COMPLETED task); `null` when that cannot be found. An answer to a reply (sequence 3, CR-018 F4): the contact who wrote the reply it answers; `null` when that cannot be found.
 * Reads ids and states only.
 */
export async function contactForDraft(store: Store, orgId: string, draft: Pick<DraftRow, "company_id" | "sequence" | "parent_draft_id" | "reply_to_id">, at: Date): Promise<ContactRow | null> {
  if (draft.sequence === 3) {
    if (!draft.reply_to_id) return null;
    const reply = await store.getReply(orgId, draft.reply_to_id);
    return reply ? ((await store.getContacts(orgId, [reply.contact_id]))[0] ?? null) : null;
  }
  if (draft.sequence === 2) {
    if (!draft.parent_draft_id) return null;
    const delivered = (await store.listTasksOfDraft(orgId, draft.parent_draft_id, ["COMPLETED"]))[0];
    if (!delivered || delivered.contact_id === null) return null; // a message always has a contact; only a people search has none
    return (await store.getContacts(orgId, [delivered.contact_id]))[0] ?? null;
  }
  const contacts = await store.listContacts(orgId, draft.company_id);
  return contacts.find((c) => contactAllowed(c, at)) ?? contacts[0] ?? null;
}

/**
 * Reads a list that can be longer than one answer in pages (`read(offset, limit)`), oldest first, until a short page ends it or `cap` rows are held. A page of exactly `pageSize` rows means there may
 * be more, so it asks again: a list is never silently cut at the first page. Returns at most `cap` rows.
 */
export async function readAllPages<T>(read: (offset: number, limit: number) => Promise<T[]>, pageSize: number, cap: number): Promise<T[]> {
  const out: T[] = [];
  while (out.length < cap) {
    const page = await read(out.length, Math.min(pageSize, cap - out.length));
    out.push(...page);
    if (page.length < pageSize) break;
  }
  return out;
}

/**
 * The kinds the system queues itself and takes back when Autopilot stops: a connection request, a message, and (CR-018 F2 and F3) a people search and a conversation read. The server's own
 * CHECK_CONNECTION tasks also have no queuer, but they are not Autopilot's and are left alone.
 */
const SYSTEM_QUEUED_KINDS: readonly TaskKind[] = ["CONNECT", "MESSAGE", "FIND_CONTACTS", "CHECK_REPLY"];
const SWEEP_PAGE = 200;
const SWEEP_ROUNDS = 10;

/**
 * Autopilot was switched off or paused: every task the SYSTEM queued (no queuer; a connection request or a message) that no device holds yet (QUEUED or WAITING_FOR_CONNECTION) is cancelled with the code
 * AUTOPILOT_STOPPED, with no audit row per task (the caller writes ONE row with the count). A task a device already holds is finished, as the screens say. A person's own tasks and the server's checks are
 * never touched. `kinds` narrows the sweep (switching ONE of the CR-018 switches off takes back only that kind's tasks). Idempotent: a second call finds nothing. A cancelled connection request puts its contact back to "not connected" (the shared cancel does it). The number cancelled.
 */
export async function cancelAutopilotTasks(store: Store, orgId: string, at: Date, kinds: readonly TaskKind[] = SYSTEM_QUEUED_KINDS): Promise<number> {
  let cancelled = 0;
  for (let round = 0; round < SWEEP_ROUNDS; round += 1) {
    const open = await store.listTasksQueuedBy(orgId, null, ["QUEUED", "WAITING_FOR_CONNECTION"], SWEEP_PAGE, kinds);
    for (const task of open) if (await cancelOpenTask(store, orgId, task, "AUTOPILOT_STOPPED", at, null, true)) cancelled += 1;
    if (open.length < SWEEP_PAGE) break; // a short page was everything there was (a task a device took meanwhile is no longer in these states)
  }
  return cancelled;
}

/** The error kind for a log line or a refusal: the class name and, for our own errors, the fixed code. Never the message (it may hold text the AI or a page wrote). */
export function kindOf(e: unknown): string {
  if (e instanceof ApiError) return `ApiError:${e.code}`;
  return e instanceof Error ? e.name : "unknown";
}

/** True for the plain refusals a step expects (a state that says "not now": 409 and 503 from the shared steps, a reached usage limit included): they are skipped quietly, never counted as a failure. */
export const isExpectedRefusal = (e: unknown): boolean => e instanceof ApiError && (e.code === "CONFLICT" || e.code === "CAP_REACHED" || e.code === "AI_NOT_CONFIGURED" || e.code === "RATE_LIMITED" || e.code === "NOT_FOUND");
