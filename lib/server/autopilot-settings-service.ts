/**
 * CR-018 phase F1: the Autopilot's settings and its pause (contract: GET and PUT /api/autopilot/settings, POST /api/autopilot/control). The roles are decided by the routes (every signed-in role
 * reads; an Admin writes) and checked again here. The organization id comes from the session. The server enforces every number: a number above its ceiling is refused here as well as by the
 * schema and the database.
 *
 * Switching Autopilot OFF, and a PAUSE, also take back what the system queued: every companion task it queued (a connection request or a message, no queuer) that no device holds yet is cancelled with
 * the code AUTOPILOT_STOPPED, and the one audit row of the change carries the COUNT (`tasks_cancelled`). A task a device already holds is finished. A person's own tasks and the server's checks are
 * never touched. After a resume the next tick queues the released drafts again.
 *
 * CR-018 F2 to F4: three more switches, each off by default and separate from the others: `find_contacts` (the system queues people searches), `read_replies` (it queues conversation reads and works
 * with what they return) and `answer_replies` (it answers INTERESTED and QUESTION replies; it needs `read_replies` on and a saved `booking_link`), and the booking link itself. A value the request
 * leaves out keeps the saved one. The link is normalised by `normalizeBookingLink` (https only); a value it cannot normalise is refused (400 VALIDATION_FAILED) with the contract's sentence, and the link text is never
 * written to the audit row (only the NAME of the field). Turning `read_replies` off turns `answer_replies` off with it. Switching one of the two queueing switches off takes back the tasks of THAT kind
 * the system queued and no device holds yet (`AUTOPILOT_STOPPED`).
 *
 * Switching Autopilot ON (off to on) is the Admin's deliberate act: it needs the typed phrase `AUTOPILOT_CONFIRMATION_PHRASE`, else 409 `AUTOPILOT_CONFIRMATION_REQUIRED` and nothing is saved.
 * Switching it off, or changing a number, needs no phrase. The phrase is never stored or audited. Audit details: the NAMES of the fields that changed, the state and counts; never a value that
 * came from a person's text.
 */
import {
  AUTOPILOT_CONFIRMATION_PHRASE,
  AUTOPILOT_FOLLOW_UP_DAYS,
  AUTOPILOT_LIMIT_CEILINGS,
  BOOKING_LINK_MESSAGE,
  normalizeBookingLink,
  type AutopilotControlInput,
  type AutopilotSettingsInput,
  type AutopilotSettingsView,
  type TaskKind,
} from "@/lib/contracts";
import { auditAutopilot, cancelAutopilotTasks, settingsViewOf } from "./autopilot-core";
import type { AutopilotSettingsRow, AutopilotSettingsValues } from "./autopilot-store";
import type { SessionContext } from "./auth";
import { getDeps } from "./deps";
import { withdrawStaleAnswers } from "./draft-autopilot";
import { ApiError } from "./errors";
import { linkedinNow } from "./linkedin-clock";

const ADMIN_ONLY_MESSAGE = "Only an Admin can change Autopilot.";
export const AUTOPILOT_CONFIRMATION_MESSAGE = `To switch Autopilot on, type ${AUTOPILOT_CONFIRMATION_PHRASE} to confirm. While it is on, no person approves messages.`;
export const AUTOPILOT_OFF_MESSAGE = "Autopilot is off. Switch it on first.";
export const AUTOPILOT_ANSWER_NEEDS_READ_MESSAGE = "Turn on reading replies first. Autopilot can only answer what it has read.";
export const AUTOPILOT_ANSWER_NEEDS_LINK_MESSAGE = "Add your booking link first. Autopilot shares it in its answers.";

const invalid = (fields: Record<string, string>): ApiError => new ApiError("VALIDATION_FAILED", "Some fields are missing or invalid.", fields);
const requireAdmin = (ctx: SessionContext): void => {
  if (!ctx.roles.includes("admin")) throw new ApiError("FORBIDDEN", ADMIN_ONLY_MESSAGE);
};

/** GET /api/autopilot/settings (every role). An organization that never saved settings gets the defaults, switched off. */
export async function getAutopilotSettings(ctx: SessionContext): Promise<AutopilotSettingsView> {
  const { store } = await getDeps();
  return settingsViewOf(await store.getAutopilotSettings(ctx.org.id));
}

/** The names of the fields that differ: what the audit row says changed. */
function changedFields(before: AutopilotSettingsRow | null, after: AutopilotSettingsValues): string[] {
  if (!before) return ["created"];
  return (Object.keys(after) as (keyof AutopilotSettingsValues)[]).filter((k) => before[k] !== after[k]);
}

/** PUT /api/autopilot/settings (Admin). The pause is not touched here. Turning ON needs the phrase. */
export async function saveAutopilotSettings(ctx: SessionContext, input: AutopilotSettingsInput): Promise<AutopilotSettingsView> {
  requireAdmin(ctx);
  const { store } = await getDeps();
  const org = ctx.org.id;
  // a second line after the schema: the same ceilings, refused with the field name
  const problems: Record<string, string> = {};
  if (input.discovery_runs_per_day > AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day) problems.discovery_runs_per_day = `At most ${AUTOPILOT_LIMIT_CEILINGS.discovery_runs_per_day} searches a day.`;
  if (input.companies_per_day > AUTOPILOT_LIMIT_CEILINGS.companies_per_day) problems.companies_per_day = `At most ${AUTOPILOT_LIMIT_CEILINGS.companies_per_day} companies a day.`;
  if (input.follow_up_after_days < AUTOPILOT_FOLLOW_UP_DAYS.min || input.follow_up_after_days > AUTOPILOT_FOLLOW_UP_DAYS.max) problems.follow_up_after_days = `Between ${AUTOPILOT_FOLLOW_UP_DAYS.min} and ${AUTOPILOT_FOLLOW_UP_DAYS.max} days.`;

  const before = await store.getAutopilotSettings(org);
  // the three switches and the link: a value left out keeps the saved one
  let link: string | null = before?.booking_link ?? null;
  if (input.booking_link === null) link = null;
  else if (input.booking_link !== undefined) {
    link = normalizeBookingLink(input.booking_link);
    if (link === null) problems.booking_link = BOOKING_LINK_MESSAGE;
  }
  const find = input.find_contacts ?? before?.find_contacts ?? false;
  const read = input.read_replies ?? before?.read_replies ?? false;
  let answer = input.answer_replies ?? before?.answer_replies ?? false;
  if (!read) {
    if (input.answer_replies === true) problems.answer_replies = AUTOPILOT_ANSWER_NEEDS_READ_MESSAGE; // asked to answer without reading
    answer = false; // reading off turns answering off with it
  } else if (answer && link === null && problems.booking_link === undefined) {
    problems.answer_replies = AUTOPILOT_ANSWER_NEEDS_LINK_MESSAGE; // answering shares the link: no link, no answering
  }
  if (Object.keys(problems).length > 0) throw invalid(problems);

  if (input.enabled && before?.enabled !== true && input.confirmation !== AUTOPILOT_CONFIRMATION_PHRASE) {
    throw new ApiError("AUTOPILOT_CONFIRMATION_REQUIRED", AUTOPILOT_CONFIRMATION_MESSAGE); // nothing is saved
  }
  const values: AutopilotSettingsValues = {
    enabled: input.enabled,
    min_band: input.min_band,
    discovery_runs_per_day: input.discovery_runs_per_day,
    companies_per_day: input.companies_per_day,
    follow_up_after_days: input.follow_up_after_days,
    find_contacts: find,
    read_replies: read,
    answer_replies: answer,
    booking_link: link,
  };
  const saved = await store.saveAutopilotSettings(org, values, ctx.user.id, linkedinNow().toISOString());
  // switched off: from this moment the tick starts nothing (it reads the row before every item), and what it queued and no device holds yet is taken back (idempotent: a second save finds nothing)
  let cancelled = input.enabled ? null : await cancelAutopilotTasks(store, org, linkedinNow());
  if (input.enabled) {
    // one of the two queueing switches went from on to off: only the tasks of its kind are taken back
    const off: TaskKind[] = [];
    if (before?.find_contacts === true && !find) off.push("FIND_CONTACTS");
    if (before?.read_replies === true && !read) off.push("CHECK_REPLY");
    if (off.length > 0) cancelled = await cancelAutopilotTasks(store, org, linkedinNow(), off);
  }
  // CR-018 F4: answering or reading switched off, or the booking link changed or cleared: an answer the system approved and nobody delivered yet is stopped (its unclaimed task is cancelled, the approval is
  // taken back), so an old answer or an old link is never delivered when the companion comes back. Autopilot off already took every unclaimed task back above; this sweep is idempotent.
  let answersTakenBack = 0;
  if (input.enabled && (before?.read_replies !== read || before?.answer_replies !== answer || (before?.booking_link ?? null) !== link)) {
    const swept = await withdrawStaleAnswers(store, ctx.org, { read_replies: read, answer_replies: answer, booking_link: link }, linkedinNow());
    if (swept.tasks > 0) cancelled = (cancelled ?? 0) + swept.tasks;
    answersTakenBack = swept.withdrawn;
  }
  await auditAutopilot(
    store,
    org,
    ctx.user.id,
    "AUTOPILOT_SETTINGS_SAVED",
    { type: "autopilot_settings", id: org },
    { changed: changedFields(before, values), enabled: saved.enabled, ...(cancelled === null ? {} : { tasks_cancelled: cancelled }), ...(answersTakenBack > 0 ? { answers_taken_back: answersTakenBack } : {}) },
  );
  return settingsViewOf(saved);
}

/**
 * POST /api/autopilot/control (Admin). PAUSE stops the tick from doing anything for this organization from now on (a draft already approved stays approved; nothing new is released or
 * queued); RESUME lifts it, and is refused (409) while Autopilot is off. Each is idempotent: doing it twice changes and audits nothing the second time.
 */
export async function controlAutopilot(ctx: SessionContext, input: AutopilotControlInput): Promise<AutopilotSettingsView> {
  requireAdmin(ctx);
  const { store } = await getDeps();
  const org = ctx.org.id;
  const at = linkedinNow().toISOString();
  const current = await store.getAutopilotSettings(org);
  if (input.action === "PAUSE") {
    const saved = current?.paused ? current : await store.setAutopilotPause(org, { reason: "MANUAL" }, ctx.user.id, at);
    // the sweep runs on every pause, so one that was cut short is finished; it writes a row only when this call paused it or took something back
    const cancelled = await cancelAutopilotTasks(store, org, linkedinNow());
    if (!current?.paused || cancelled > 0) {
      await auditAutopilot(store, org, ctx.user.id, "AUTOPILOT_PAUSED", { type: "autopilot_settings", id: org }, { reason: saved.pause_reason ?? "MANUAL", tasks_cancelled: cancelled });
    }
    return settingsViewOf(saved);
  }
  // RESUME
  if (!current?.enabled) throw new ApiError("CONFLICT", AUTOPILOT_OFF_MESSAGE);
  if (current.paused) {
    const saved = await store.setAutopilotPause(org, null, ctx.user.id, at);
    await auditAutopilot(store, org, ctx.user.id, "AUTOPILOT_RESUMED", { type: "autopilot_settings", id: org }, { previous_reason: current.pause_reason });
    return settingsViewOf(saved);
  }
  return settingsViewOf(current);
}
