/**
 * CR-018 phase F3, the reply-read step of the Autopilot tick (the contract of a step is in autopilot-step-env.ts; the rules of reading are in lib/domain/reply-schedule.ts and lib/server/reply-service.ts).
 * Two small jobs (and the housekeeping that moved out, see below), in this order, each bounded and each safe to run again:
 *
 *  1. QUEUE the reads. Only while the organization's Autopilot setting `read_replies` is on (off by default) and the LinkedIn companion is on, not paused and not stopped. For every contact whose message was
 *     delivered and whose conversation is due (`replyCheckDue`: 4 hours after the delivery, then every 24 hours, for 14 days, until the contact wrote; never a contact who asked to be left alone or whose
 *     thread is closed, never a blocked, German or country-less company) it queues ONE CHECK_REPLY task through `queueTask`, the same function a person's click uses, run as the system. The queue refuses
 *     anything else again. How many: at most the organization's `reply_check_daily` limit minus the reads claimed today minus the reads already waiting (so the queue never grows past what the companion may
 *     do today), and the tick's time budget (`env.more()`).
 *  2. CLASSIFY the replies that are stored and still NEW (a development-queue answer that was pending, or a failed ask that is tried again; the third failure hands the reply over). This runs even when
 *     `read_replies` was switched off after texts were stored: an unsubscribe that was already stored must still be honoured. It touches no LinkedIn task.
 *
 * HOUSEKEEPING is NOT a job of this step (review fix 4): `purgeExpiredReplyTexts` below removes the text AND the hash of every reply whose retention time has passed (`REPLY_RETENTION_DAYS` after the
 * thread was last active), a bounded batch per call, for every organization. The tick calls it ONCE, before the organization loop (autopilot-tick-service.ts), so a privacy rule does not depend on any
 * organization's Autopilot being on, unpaused or switched to `read_replies`. One audit row with the number when something was removed (REPLIES_PURGED; the count only, no organization).
 *
 * Privacy: this step reads ids, states, countries and times. It never reads a name or a link, and writes only ids and counts to an audit row. A reply text is handed to `classifyStoredReply` and nowhere
 * else. A failure logs the error KIND only.
 */
import { zonedDayStart, usageOf, fullLimits } from "@/lib/domain/linkedin";
import { replyCheckDue } from "@/lib/domain/reply-schedule";
import { REPLY_CHECK_WINDOW_DAYS } from "@/lib/contracts";
import { auditAutopilot, isExpectedRefusal, kindOf } from "./autopilot-core";
import type { AutopilotStepEnv } from "./autopilot-step-env";
import { settingsOf } from "./linkedin-core";
import { queueTask } from "./linkedin-queue-service";
import { classifyStoredReply } from "./reply-service";
import type { Store } from "./store";

/** The contacts one pass looks at (oldest delivery first). */
export const REPLY_CANDIDATES_PER_PASS = 200;
/** The stored replies one pass classifies. */
export const REPLY_CLASSIFY_PER_PASS = 10;
/** The texts one purge removes at most. */
export const REPLY_PURGE_PER_PASS = 200;
/** The waiting reads that are counted against the day's room (more than this is more than any limit allows). */
const WAITING_READ_MAX = 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

async function queueReads(env: AutopilotStepEnv): Promise<void> {
  const { store, ctx } = env;
  const org = ctx.org.id;

  // the companion must be able to work at all, and a read must fit in today's number
  const li = await settingsOf(store, org);
  if (!li.enabled || li.paused || li.kill_switch) return;
  const limits = fullLimits(li.limits);
  const claimedToday = usageOf(await store.listClaimEvents(org, zonedDayStart(env.at, li.timezone).toISOString()), env.at, li.timezone).day.reply_check;
  const waiting = (await store.listTasksInStates(org, ["QUEUED"], WAITING_READ_MAX)).filter((t) => t.kind === "CHECK_REPLY").length;
  let room = limits.reply_check_daily - claimedToday - waiting;
  if (room <= 0) return;

  const candidates = await store.listReplyCheckCandidates(org, { since: new Date(env.at.getTime() - REPLY_CHECK_WINDOW_DAYS * DAY_MS).toISOString(), limit: REPLY_CANDIDATES_PER_PASS });
  for (const c of candidates) {
    if (room <= 0) return;
    if (!replyCheckDue(c, env.at)) continue;
    if (!(await env.more())) return;
    try {
      await queueTask(ctx, { kind: "CHECK_REPLY", contact_id: c.contact_id });
    } catch (e) {
      if (isExpectedRefusal(e)) continue; // a plain "not now" (a read is queued already, the company is blocked...): the next contact
      env.failed();
      console.warn(`Autopilot: the reply step could not queue a read (${kindOf(e)}).`);
      return;
    }
    room -= 1;
    env.count("reply_checks_queued");
    await auditAutopilot(store, org, null, "AUTOPILOT_REPLY_CHECK_QUEUED", null, { contact_id: c.contact_id, company_id: c.company_id });
  }
}

async function classifyStored(env: AutopilotStepEnv): Promise<void> {
  const { store, ctx } = env;
  for (const reply of await store.listRepliesByState(ctx.org.id, "NEW", REPLY_CLASSIFY_PER_PASS)) {
    if (!(await env.more())) return;
    try {
      const step = await classifyStoredReply(ctx, store, reply, env.at);
      if (step === "HANDED_OVER") env.count("handed_over");
    } catch (e) {
      env.failed();
      console.warn(`Autopilot: the reply step could not classify a reply (${kindOf(e)}).`);
    }
  }
}

/**
 * Removes the text and the hash of the replies whose retention time has passed, at most `REPLY_PURGE_PER_PASS` of them, in every organization, and writes ONE audit row with the number (no organization,
 * no id, no text). Returns how many. The tick runs it before its organization loop; it needs no organization's state and throws only when the store does.
 */
export async function purgeExpiredReplyTexts(store: Store, at: Date): Promise<number> {
  const removed = await store.purgeExpiredReplies(at.toISOString(), REPLY_PURGE_PER_PASS);
  if (removed > 0) await store.audit({ orgId: null, actor: null, action: "REPLIES_PURGED", details: { count: removed, actor_kind: "autopilot" } });
  return removed;
}

export async function runReplyReadStep(env: AutopilotStepEnv): Promise<void> {
  if (env.settings().read_replies === true) {
    try {
      await queueReads(env);
    } catch (e) {
      env.failed();
      console.warn(`Autopilot: the reply step could not plan the reads (${kindOf(e)}).`);
    }
  }
  await classifyStored(env);
}
