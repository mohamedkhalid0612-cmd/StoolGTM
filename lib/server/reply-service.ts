/**
 * CR-018 phase F3: reading and classifying replies. The companion read one conversation and found new texts; this file stores each text once, classifies it and acts on it. The system acts alone
 * here (no person is involved), for ONE organization, and every step is safe to run twice.
 *
 * `processReplyRead` is called ONCE per finished CHECK_REPLY task with the code NEW_MESSAGES (companion-result-service.ts). For each text it has not stored before:
 *   1. stores it (`REPLY_RETENTION_DAYS` days; the hash is the SHA-256 of the trimmed, whitespace-collapsed text, so the same text is never stored twice for a contact);
 *   2. sets the outcome of the contact's newest delivered message to REPLIED as the system and clears that message's follow-up date;
 *   3. classifies it: the code's rules first (`readRules`), the AI only when no rule found a stop (`askReplyClassifier`), then `decideClass` (the code's stop rules win; the AI proposes, the code decides);
 *   4. finishes the STOP classes at once. A stop the CODE found: UNSUBSCRIBE closes the reply; COMPLAINT hands it to a person and pauses Autopilot with the reason SAFETY; both stop the contact for good (do not
 *      contact, the thread is closed, every task that waits is cancelled) and suppress the company the way a person's suppression-list entry does. A stop only the AI found (class_source "ai") stops the
 *      contact the same way and, for COMPLAINT, pauses Autopilot too, but the reply is handed to a person for either class and the company is NOT suppressed: a person confirms (review fix 1d).
 *   A reply with ANY hand-over reason (the code's, the AI's, or AI_UNSURE for an answer that cannot be used) is HANDED_OVER at once, so a person sees it whatever state Autopilot is in (review fix 3); the
 *   answer step must tolerate replies that are already HANDED_OVER. Any other reply waits in CLASSIFIED, with no reason, for the answer step (phase F4).
 *
 * `classifyStoredReply` is the same step for ONE stored reply that is still NEW: the reply-read step of the tick calls it to retry a classification that did not finish (a development-queue task that
 * is still pending does not count as a try; a failed ask counts, and the third failure hands the reply over).
 *
 * PRIVACY (binding): a reply text, a contact's name and a profile link are personal data. They are never written to an audit row, a log line, an error message, a counter or a screen's summary.
 * Audit rows hold ids, fixed codes and counts. A failure is logged as its KIND only (`kindOf`). The text leaves the server only through `askReplyClassifier`, redacted, to the AI provider that is set up.
 */
import { createHash } from "node:crypto";
import { LINKEDIN_REPLY_MAX_MESSAGES, REPLY_RETENTION_DAYS, type HandOverReason, type IncomingMessage, type ReplyClass } from "@/lib/contracts";
import { decideClass, readRules } from "@/lib/domain/reply-rules";
import type { ContactRow, TaskRow } from "@/lib/domain/linkedin";
import { detectInjection } from "@/lib/research/injection";
import { autopilotActingStore, type AutopilotContext } from "./actor";
import { auditAutopilot, cancelAutopilotTasks, kindOf, linkedinAndDay } from "./autopilot-core";
import { AUTOPILOT_NO_LIMIT } from "./autopilot-store";
import { cancelOpenTasksOfContact } from "./linkedin-core";
import { cancelQueuedRunsForCompanies, voidUnexportedDraftsForCompanies } from "./m2-hooks";
import { recordOutcomeAsSystem } from "./outreach-service";
import { askReplyClassifier, resolveReplyAi } from "./reply-classify-seam";
import type { NewReply, ReplyRow } from "./reply-store";
import type { Store } from "./store";

export interface ReplyReadInput {
  task: TaskRow;
  contact: ContactRow;
  /** Oldest first; 1 to 5 texts. */
  messages: readonly IncomingMessage[];
  at: Date;
}

/** A classification that fails this many times in a row (the AI did not answer) is handed to a person. A development-queue task that is still pending is not a failure. */
export const REPLY_CLASSIFY_MAX_ATTEMPTS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The reason a suppression-list entry made by the system carries. A fixed sentence: no name, no text. */
export const STOP_ENTRY_REASON = "The contact asked us to stop writing.";
export const COMPLAINT_ENTRY_REASON = "The contact complained about our message.";

/** What one classification step did with one reply. */
export type ReplyStep = "CLASSIFIED" | "STOPPED" | "HANDED_OVER" | "PENDING" | "RETRY" | "LOST";

/** The text as it is hashed: trimmed, every run of white space one space. Not lower-cased: a different case is a different text. */
export const normalizeReplyText = (text: string): string => text.trim().replace(/\s+/g, " ");

/** SHA-256 (hex) of the normalized text. */
export const hashReplyText = (text: string): string => createHash("sha256").update(normalizeReplyText(text), "utf8").digest("hex");

/** Writes one line about a failure: the error KIND only (never a message: it could hold a text). */
const logFailure = (what: string, e: unknown): void => {
  console.warn(`Replies: ${what} failed (${kindOf(e)}).`);
};

/** Adds `n` to one of today's Autopilot numbers. Best effort: a missing counter never stops the reply flow. */
async function count(store: Store, orgId: string, at: Date, metric: "replies_read" | "handed_over", n = 1): Promise<void> {
  try {
    const { day } = await linkedinAndDay(store, orgId, at);
    for (let i = 0; i < n; i += 1) await store.takeAutopilot(orgId, day, metric, AUTOPILOT_NO_LIMIT);
  } catch (e) {
    logFailure("a counter", e);
  }
}

/** The contact's newest delivered message (an outreach record): its COMPLETED MESSAGE task, newest first, then the record of that task or of its draft. Null when none was recorded. */
async function newestDeliveredOutreach(store: Store, orgId: string, contactId: string): Promise<string | null> {
  const done = (await store.listTasksOfContact(orgId, contactId, ["COMPLETED"]))
    .filter((t) => t.kind === "MESSAGE" && t.finished_at !== null)
    .sort((a, b) => (a.finished_at === b.finished_at ? 0 : (a.finished_at as string) < (b.finished_at as string) ? 1 : -1));
  for (const t of done) {
    if (t.outreach_id !== null) return t.outreach_id;
    if (t.draft_id !== null) {
      const row = await store.getOutreachByDraft(orgId, t.draft_id);
      if (row) return row.id;
    }
  }
  return null;
}

/**
 * The contact asked to be left alone (UNSUBSCRIBE) or complained (COMPLAINT): the contact is stopped for good and, when the CODE found the stop (`suppress`), the company is suppressed. A stop only the AI
 * found stops the contact (do not contact, thread closed, waiting tasks cancelled) and leaves the company to a person. Every part is idempotent, and nothing is written about the reply itself here (the
 * caller moves the reply last, so a failure in the middle is retried by the next pass).
 */
async function stopContact(ctx: AutopilotContext, store: Store, reply: ReplyRow, cls: "UNSUBSCRIBE" | "COMPLAINT", at: Date, suppress: boolean): Promise<void> {
  const orgId = ctx.org.id;
  const iso = at.toISOString();
  await store.markContactDoNotContact(orgId, reply.contact_id, iso);
  // a task a device already holds is left to finish: only the ones that wait are cancelled
  const cancelled = await cancelOpenTasksOfContact(store, orgId, reply.contact_id, "DO_NOT_CONTACT", at, null);

  let suppressed = false;
  if (suppress) {
    const result = await store.suppressCompanyAsSystem(orgId, reply.company_id, { at: iso, reason: cls === "COMPLAINT" ? COMPLAINT_ENTRY_REASON : STOP_ENTRY_REASON });
    if (result.moved) {
      suppressed = true;
      // the same hooks a person's suppression-list entry runs: stop research, void the drafts that have not left the product
      await cancelQueuedRunsForCompanies(orgId, [reply.company_id]);
      await voidUnexportedDraftsForCompanies(orgId, [reply.company_id]);
    }
  }
  await store.audit({
    orgId,
    actor: null,
    action: "CONTACT_STOPPED",
    targetType: "linkedin_contact",
    targetId: reply.contact_id,
    details: { contact_id: reply.contact_id, company_id: reply.company_id, class: cls, class_source: suppress ? "rule" : "ai", reply_id: reply.id, tasks_cancelled: cancelled, company_suppressed: suppressed },
  });
}

/** A COMPLAINT pauses Autopilot for the whole organization with the reason SAFETY (only a person lifts it). Nothing to do when Autopilot is off or already paused. */
async function pauseForSafety(store: Store, orgId: string, at: Date): Promise<void> {
  const row = await store.getAutopilotSettings(orgId);
  if (!row || !row.enabled || row.paused) return;
  const saved = await store.setAutopilotPause(orgId, { reason: "SAFETY" }, null, at.toISOString());
  const cancelled = await cancelAutopilotTasks(store, orgId, at);
  await auditAutopilot(store, orgId, null, "AUTOPILOT_PAUSED", { type: "autopilot_settings", id: orgId }, { reason: saved.pause_reason ?? "SAFETY", tasks_cancelled: cancelled });
}

interface Decided {
  class: ReplyClass;
  source: "rule" | "ai";
  reasons: HandOverReason[];
}

/** Classifies ONE stored reply that is still NEW and acts on it (see the file header). Never throws for a plain refusal; a failure in the middle leaves the reply NEW, so the next pass retries it. */
export async function classifyStoredReply(ctx: AutopilotContext, store0: Store, reply: ReplyRow, at: Date): Promise<ReplyStep> {
  const orgId = ctx.org.id;
  const store = autopilotActingStore(ctx, store0);
  const iso = at.toISOString();
  if (reply.state !== "NEW" || reply.org_id !== orgId) return "LOST";

  let decided: Decided;
  if (reply.text === null) {
    // the text was removed before anyone read it: nothing can be classified, so a person looks
    decided = { class: "OTHER", source: "rule", reasons: ["UNCLEAR"] };
  } else {
    const rules = readRules(reply.text);
    let ai: unknown = null;
    if (rules.stop === null && !(detectInjection(reply.text).length > 0) && resolveReplyAi() !== null) {
      // the AI is set up and the text may go to it: ask ONCE
      const asked = await askReplyClassifier({ id: reply.id, text: reply.text }, ctx);
      if (asked.kind === "pending") return "PENDING"; // the development queue has not answered yet: not a failed try
      if (asked.answer === null) {
        const tries = (reply.classify_attempts ?? 0) + 1;
        if (tries < REPLY_CLASSIFY_MAX_ATTEMPTS) {
          const kept = await store.updateReply(orgId, reply.id, "NEW", { classify_attempts: tries }, iso);
          return kept ? "RETRY" : "LOST";
        }
      } else {
        ai = asked.answer;
      }
    }
    const d = decideClass(rules, ai);
    decided = { class: d.class, source: d.class_source, reasons: d.hand_over };
  }

  const stop = decided.class === "UNSUBSCRIBE" || decided.class === "COMPLAINT" ? decided.class : null;
  const byCode = decided.source === "rule";
  // a reply the AI could not classify (no answer, not sure, or it was never sent: it looked like an instruction) is for a person at once
  const unusable = stop === null && byCode;

  if (stop !== null) {
    await stopContact(ctx, store, reply, stop, at, byCode);
    if (stop === "COMPLAINT") await pauseForSafety(store, orgId, at);
  }

  // CLOSED only for an UNSUBSCRIBE the code found; every other reply with a stop or with any hand-over reason is for a person NOW (not when the answer step gets to it), so it shows whatever Autopilot's state is
  const next: ReplyRow["state"] = stop === "UNSUBSCRIBE" && byCode ? "CLOSED" : stop !== null || unusable || decided.reasons.length > 0 ? "HANDED_OVER" : "CLASSIFIED";
  const moved = await store.updateReply(orgId, reply.id, "NEW", { state: next, class: decided.class, class_source: decided.source, hand_over: decided.reasons }, iso);
  if (!moved) return "LOST"; // another pass was first: it wrote the audit rows

  await store.audit({ orgId, actor: null, action: "REPLY_CLASSIFIED", targetType: "reply", targetId: reply.id, details: { class: decided.class, class_source: decided.source } });
  if (next === "HANDED_OVER") {
    await store.audit({ orgId, actor: null, action: "REPLY_HANDED_OVER", targetType: "reply", targetId: reply.id, details: { reasons: decided.reasons } });
    await count(store, orgId, at, "handed_over");
    return "HANDED_OVER"; // a complaint, a stop only the AI found, a reply with a reason, or one the AI could not classify
  }
  return stop === "UNSUBSCRIBE" ? "STOPPED" : "CLASSIFIED";
}

/**
 * A conversation read found new texts. Stores each text once, sets the outcome REPLIED, classifies and acts (see the file header). Safe to call twice with the same texts: a stored text is skipped.
 * A failure in one reply never loses the others.
 */
export async function processReplyRead(ctx: AutopilotContext, store0: Store, input: ReplyReadInput): Promise<void> {
  const orgId = ctx.org.id;
  const store = autopilotActingStore(ctx, store0);
  const { task, contact, at } = input;
  const iso = at.toISOString();
  // the contact must be one of this organization's, and the task must be about it
  const own = (await store.getContacts(orgId, [contact.id]))[0];
  if (!own || (task.contact_id !== null && task.contact_id !== contact.id)) return;

  // each text once, oldest first; the server keeps its own time (the texts carry none), one millisecond apart so the order holds
  const expires = new Date(at.getTime() + REPLY_RETENTION_DAYS * DAY_MS).toISOString();
  const seen = new Set<string>();
  const fresh: Omit<NewReply, "outreach_id">[] = [];
  for (const m of input.messages.slice(0, LINKEDIN_REPLY_MAX_MESSAGES)) {
    const text = normalizeReplyText(m.text);
    if (text === "") continue;
    const text_hash = hashReplyText(text);
    if (seen.has(text_hash)) continue;
    seen.add(text_hash);
    fresh.push({ company_id: own.company_id, contact_id: own.id, text, text_hash, received_at: new Date(at.getTime() + fresh.length).toISOString(), expires_at: expires });
  }
  if (fresh.length === 0) return;

  const outreachId = await newestDeliveredOutreach(store, orgId, own.id);
  const stored = await store.insertReplies(orgId, fresh.map((r) => ({ ...r, outreach_id: outreachId })), iso);
  // nothing new: the same old texts read again are no sign of an active thread, so the retention time stays (review fix 7: a text is kept 30 days after the last REAL exchange, never longer)
  if (stored.length === 0) return;

  // a new text arrived: the thread is active again, and the texts stored earlier are kept as long as the new ones (forward only)
  try {
    await store.extendReplyRetention(orgId, own.id, expires);
  } catch (e) {
    logFailure("the retention extension", e);
  }

  await store.audit({ orgId, actor: null, action: "REPLIES_READ", targetType: "linkedin_contact", targetId: own.id, details: { contact_id: own.id, company_id: own.company_id, count: stored.length } });
  await count(store, orgId, at, "replies_read", stored.length);

  // the prospect wrote back: the outreach record says so, and its follow-up date is cleared
  if (outreachId !== null) {
    try {
      await recordOutcomeAsSystem(ctx, store, outreachId, "REPLIED", at);
    } catch (e) {
      logFailure("the outcome", e);
    }
  }

  for (const reply of stored) {
    try {
      await classifyStoredReply(ctx, store, reply, at);
    } catch (e) {
      logFailure("a classification", e); // the reply stays NEW: the reply-read step of the next pass retries it
    }
  }
}
