/**
 * CR-018 phase F4, what happens to ONE classified reply (the answer step, autopilot-answer-step.ts, calls this for every reply in the state CLASSIFIED). The rules, all in code:
 *
 *   MEETING_CONFIRMED         the outcome MEETING is set on the message the reply follows (by the system, `recordOutcomeAsSystem`), the reply is CLOSED and the conversation is closed. Never answered.
 *                             With no recorded message to attach it to the reply is HANDED_OVER (CANNOT_RECORD).
 *   NOT_NOW, NOT_INTERESTED   the reply is CLOSED and the conversation is closed. Nothing is written.
 *   a hand-over reason, OTHER, UNSUBSCRIBE or COMPLAINT   (the code of phase F3 filled the reasons) the reply is HANDED_OVER to a person. Closing and handing over work with the answering switch off too.
 *   INTERESTED, QUESTION      with the answering switch off or no booking link saved, the reply is HANDED_OVER (ANSWERING_OFF): an interested prospect never sits unseen. Otherwise an answer is WRITTEN, but only
 *                             when: the conversation is open; the contact has not asked to be left alone and the
 *                             company is not on hold, suppressed, blocked or a duplicate and has a known country that is not Germany (a person or a company that may not be written to: HANDED_OVER, NOT_ALLOWED); the conversation has fewer than AUTOPILOT_REPLY_TURN_LIMIT answers; the
 *                             month's drafts are not used up; an offer is selected. The answer is a draft of sequence 3 (`reply_to_id` names the reply), saved ONLY when it passes the answer rules A1 to A10
 *                             (lib/domain/answer-rules.ts). It is NOT released here: the same gate and queue steps as for any draft decide (autopilot-gate.ts), and a person can read it in Approvals.
 *
 * The writer (reply-answer-seam.ts) is asked ONCE per pass for a reply. A try that fails (the provider failed or timed out, the answer has the wrong shape, breaks a rule or has no booking link) is tried again
 * on a later pass; after `ANSWER_MAX_TRIES` tries the reply is handed over (AI_UNSURE). `answerable: false` hands over at once. A try the development queue only took is NOT a failed try. The try counter lives in
 * memory (it is not a record): a restart gives a reply its tries again, and the counter of an organization never touches another's (the key holds the organization id).
 * A reply text that tries to instruct an AI (`detectInjection`) is handed over (UNCLEAR) and never sent to the writer.
 *
 * Every change of a reply is a compare-and-set on its state (`store.updateReply`), so two passes never both act on one reply; a lost race is a skip. The reply text is read only to give it to the writer and to
 * the answer rules. PRIVACY: a name, a headline, a profile link, the reply text and the answer text are never written to an audit row, a log line or an error; audit rows hold ids, fixed codes and counts.
 * Nothing here approves, queues or delivers anything.
 */
import { randomUUID } from "node:crypto";
import { REPLY_ANSWERABLE_CLASSES, AUTOPILOT_REPLY_TURN_LIMIT, REPLY_RETENTION_DAYS, type HandOverReason } from "@/lib/contracts";
import { ANSWER_SUBJECT, answerSegments, holdsBookingLink, validateAnswer } from "@/lib/domain/answer-rules";
import { isCompanyBlocked, isConsentRequired, offerContextsOf, type DraftRow } from "@/lib/domain/draft-facts";
import { AUTOPILOT_MONTHLY_DRAFTS } from "@/lib/domain/draft-gate";
import { snapshotDraftFacts } from "@/lib/domain/followup";
import { usagePeriod } from "@/lib/domain/run";
import { detectInjection } from "@/lib/research/injection";
import type { ReplyAnswerJob } from "@/lib/ai/prompts-reply-answer";
import { isExpectedRefusal, kindOf } from "./autopilot-core";
import type { AutopilotStepEnv } from "./autopilot-step-env";
import { requireSelectedOffer } from "./offers-service";
import { recordOutcomeAsSystem } from "./outreach-service";
import { askReplyAnswer } from "./reply-answer-seam";
import type { ReplyRow } from "./reply-store";

/** A reply is asked for at most this many times (the first try and two more on later passes); then it is handed over (AI_UNSURE). */
export const ANSWER_MAX_TRIES = 3;
/** One pass asks the writer for at most this many replies (each ask can take up to the writer's time limit). Replies that need no writer are not counted. */
export const ANSWER_ASKS_PER_PASS = 8;

/** What became of one reply in this pass (the step turns it into the day's numbers). */
/** `linked`: an answer an earlier pass wrote (and did not get to link) was linked now: not counted a second time. */
export type ReplyResult = "meeting" | "closed" | "handed_over" | "answered" | "linked" | "waiting" | "skipped";

/** The things one pass reads once for all its replies. */
export interface AnswerScope {
  /** How many more times the writer may be asked in this pass. */
  asks: number;
  /** The selected offer(s) and the freshness rule, read on the first reply that needs them (`undefined`: not read yet; `null`: none is selected). */
  selection?: Awaited<ReturnType<typeof requireSelectedOffer>> | null;
}

export const newAnswerScope = (): AnswerScope => ({ asks: ANSWER_ASKS_PER_PASS });

// ---------------------------------------------------------------------------------------------------------------------
// The tries of a reply (memory only)
// ---------------------------------------------------------------------------------------------------------------------

const tries = new Map<string, number>();
const TRIES_KEPT = 5_000;

/** Tests, and a restart: every reply gets its tries again. */
export function resetReplyAnswerMemory(): void {
  tries.clear();
}

const keyOf = (orgId: string, replyId: string): string => `${orgId}|${replyId}`;

function countTry(key: string): number {
  const n = (tries.get(key) ?? 0) + 1;
  tries.delete(key);
  tries.set(key, n);
  if (tries.size > TRIES_KEPT) tries.delete(tries.keys().next().value as string); // the oldest goes first: the map never grows without a limit
  return n;
}

// ---------------------------------------------------------------------------------------------------------------------
// The moves (each a compare-and-set; a lost race is a skip)
// ---------------------------------------------------------------------------------------------------------------------

type Moved = { ok: true } | { ok: false };

async function handOver(env: AutopilotStepEnv, reply: ReplyRow, add: readonly HandOverReason[], cause: string): Promise<ReplyResult> {
  // a handed-over reply always has at least one reason (the bell item and the Replies screen need one); they are written in the SAME update that moves the state (the database lets them change only then)
  const merged = [...new Set<HandOverReason>([...reply.hand_over, ...add])];
  const reasons: HandOverReason[] = merged.length > 0 ? merged : ["UNCLEAR"];
  const done = await env.store.updateReply(env.ctx.org.id, reply.id, "CLASSIFIED", { state: "HANDED_OVER", hand_over: reasons }, env.at.toISOString());
  if (!done) return "skipped";
  tries.delete(keyOf(env.ctx.org.id, reply.id));
  await env.store.audit({
    orgId: env.ctx.org.id,
    actor: null,
    action: "REPLY_HANDED_OVER",
    targetType: "reply",
    targetId: reply.id,
    details: { reply_id: reply.id, contact_id: reply.contact_id, company_id: reply.company_id, reasons, cause, actor_kind: "autopilot" },
  });
  return "handed_over";
}

async function close(env: AutopilotStepEnv, reply: ReplyRow, closeConversation: boolean): Promise<Moved> {
  const done = await env.store.updateReply(env.ctx.org.id, reply.id, "CLASSIFIED", { state: "CLOSED" }, env.at.toISOString());
  if (!done) return { ok: false };
  tries.delete(keyOf(env.ctx.org.id, reply.id));
  if (closeConversation) await env.store.closeThread(env.ctx.org.id, reply.contact_id, env.at.toISOString());
  return { ok: true };
}

/** The reply gets its answer draft: CLASSIFIED to ANSWERED, once. */
async function link(env: AutopilotStepEnv, reply: ReplyRow, draftId: string): Promise<boolean> {
  const done = await env.store.updateReply(env.ctx.org.id, reply.id, "CLASSIFIED", { state: "ANSWERED", answer_draft_id: draftId }, env.at.toISOString());
  if (done) tries.delete(keyOf(env.ctx.org.id, reply.id));
  return done !== null;
}

/** A reply the system will answer: waiting in the state CLASSIFIED, an answerable class and no reason for a person. A reply that was handed over, answered or closed is not waiting. */
const isWaitingAnswerable = (r: ReplyRow): boolean => r.state === "CLASSIFIED" && r.hand_over.length === 0 && r.class !== null && (REPLY_ANSWERABLE_CLASSES as readonly string[]).includes(r.class);

/** `a` was received after `b` (the id breaks a tie, so exactly one of two replies is the newer). */
const isNewer = (a: ReplyRow, b: ReplyRow): boolean => a.received_at > b.received_at || (a.received_at === b.received_at && a.id > b.id);

// ---------------------------------------------------------------------------------------------------------------------
// One reply
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Works through ONE classified reply of the organization in `env`. Returns what became of it. Throws only for an unexpected failure of the store (the step counts it and goes on with the next reply).
 * A reply of another organization, or one that is no longer CLASSIFIED, is skipped.
 */
export async function handleClassifiedReply(env: AutopilotStepEnv, reply: ReplyRow, scope: AnswerScope): Promise<ReplyResult> {
  const { store } = env;
  const org = env.ctx.org.id;
  if (reply.org_id !== org || reply.state !== "CLASSIFIED") return "skipped";

  const cls = reply.class;
  // a meeting: record it (by the system), close the reply and the conversation. A reply with no recorded message cannot be matched to one: a person records the meeting.
  if (cls === "MEETING_CONFIRMED") {
    if (reply.outreach_id === null) return handOver(env, reply, ["CANNOT_RECORD"], "NO_MESSAGE_RECORDED");
    const recorded = await recordOutcomeAsSystem(env.ctx, store, reply.outreach_id, "MEETING", env.at);
    if (!recorded) {
      // nothing was changed: the meeting is already recorded (by a person or an earlier pass), the record is gone (a person records it), or it changed a moment ago (the next pass looks again)
      const row = await store.getOutreach(org, reply.outreach_id);
      if (!row) return handOver(env, reply, ["CANNOT_RECORD"], "NO_MESSAGE_RECORDED");
      if (row.outcome !== "MEETING") return "waiting";
    }
    const closed = await close(env, reply, true);
    if (!closed.ok) return "skipped";
    if (recorded) {
      await store.audit({
        orgId: org,
        actor: null,
        action: "MEETING_RECORDED",
        targetType: "outreach_message",
        targetId: reply.outreach_id,
        details: { outreach_id: reply.outreach_id, reply_id: reply.id, actor_kind: "autopilot" },
      });
      return "meeting";
    }
    return "closed";
  }
  if (cls === "NOT_NOW" || cls === "NOT_INTERESTED") return (await close(env, reply, true)).ok ? "closed" : "skipped";

  // the code (or the AI) found a reason for a person, or the class is not one the system answers
  if (reply.hand_over.length > 0) return handOver(env, reply, [], "HAND_OVER_REASON");
  if (cls === null || !(REPLY_ANSWERABLE_CLASSES as readonly string[]).includes(cls)) return handOver(env, reply, [cls === "COMPLAINT" ? "COMPLAINT" : "UNCLEAR"], "NOT_ANSWERABLE");

  // one conversation gets ONE answer: when the same contact has a NEWER reply that the system will answer too (waiting in this same state), this one is closed and only the newest is answered. A contact who
  // sent four short messages in one read would otherwise get four answers. The reply is closed for the pass, the conversation stays open, and the audit row holds ids and a fixed cause only.
  const thread = await store.listRepliesForContact(org, reply.contact_id);
  if (thread.some((r) => r.id !== reply.id && isWaitingAnswerable(r) && isNewer(r, reply))) {
    if (!(await close(env, reply, false)).ok) return "skipped";
    await store.audit({ orgId: org, actor: null, action: "REPLY_HANDLED", targetType: "reply", targetId: reply.id, details: { reply_id: reply.id, contact_id: reply.contact_id, company_id: reply.company_id, cause: "NEWER_REPLY", actor_kind: "autopilot" } });
    return "closed";
  }

  // an answerable reply: INTERESTED or QUESTION. The text is read only here, to give it to the writer.
  const text = reply.text?.trim() ?? "";
  if (text === "") return handOver(env, reply, ["UNCLEAR"], "NO_TEXT"); // the retention time passed: there is nothing to answer
  if (detectInjection(text).length > 0) return handOver(env, reply, ["UNCLEAR"], "INSTRUCTION_LIKE_TEXT"); // never sent to the writer: a person reads it

  const [contact] = await store.getContacts(org, [reply.contact_id]);
  if (!contact) return (await close(env, reply, false)).ok ? "closed" : "skipped"; // the person is gone: nobody to answer
  if (contact.do_not_contact) return handOver(env, reply, ["NOT_ALLOWED"], "CONTACT_NOT_ALLOWED"); // they asked to be left alone and wrote again: a person looks
  if (contact.thread_closed_at !== null) return (await close(env, reply, false)).ok ? "closed" : "skipped";
  const [company] = await store.getDraftCompanies(org, [reply.company_id]);
  if (!company) return (await close(env, reply, false)).ok ? "closed" : "skipped";
  const country = company.country.trim();
  if (isCompanyBlocked(company.status) || country === "" || isConsentRequired(country)) return handOver(env, reply, ["NOT_ALLOWED"], "COMPANY_NOT_ALLOWED"); // the system never writes here: a person decides

  // an answer for this reply exists already (a pass that was cut off before the reply moved): link it, never write a second one
  const existing = (await store.listCompanyDrafts(org, reply.company_id, 3)).find((d) => d.reply_to_id === reply.id);
  if (existing) return (await link(env, reply, existing.id)) ? "linked" : "skipped";

  // Writing needs the switch and the saved link. With either missing nobody will answer: an interested prospect must never sit unseen, so a person is told (ANSWERING_OFF). This comes after the checks that
  // say the system may not write to this person or company (those are NOT_ALLOWED, or a closed conversation: "reply yourself" would be wrong advice). A reply that only WAITS (the month is full, no offer, the AI
  // not answered yet) stays CLASSIFIED: nothing is wrong with it.
  const settings = env.settings();
  const link_ = settings.booking_link?.trim() ?? "";
  if (!settings.answer_replies || link_ === "") return handOver(env, reply, ["ANSWERING_OFF"], "ANSWERING_OFF");

  if (thread.filter((r) => r.answer_draft_id !== null).length >= AUTOPILOT_REPLY_TURN_LIMIT) return handOver(env, reply, ["TURN_LIMIT"], "TURN_LIMIT");

  if ((await store.getUsage(org, usagePeriod(env.at), "drafts")) >= AUTOPILOT_MONTHLY_DRAFTS) return "waiting"; // the month's drafts are used up: it waits (nothing is handed over for a full month)
  if (scope.asks <= 0) return "waiting";

  if (scope.selection === undefined) {
    try {
      scope.selection = await requireSelectedOffer(env.ctx);
    } catch (e) {
      if (!isExpectedRefusal(e)) throw e;
      scope.selection = null; // no complete ICP or no offer is selected: nothing to say yet
    }
  }
  const selected = scope.selection;
  if (!selected) return "waiting";

  // the facts the first message was written from (its stored evidence), and the selected offer
  const facts = await factsOf(env, reply, selected.criteria.freshness_months);
  const job: ReplyAnswerJob = {
    reply_class: cls as "INTERESTED" | "QUESTION",
    reply_text: text,
    booking_link: link_,
    company_name: company.name,
    facts,
    offers: offerContextsOf(selected.offers ?? [selected.offer]),
  };

  scope.asks -= 1;
  const key = keyOf(org, reply.id);
  const asked = await askReplyAnswer({ reply_id: reply.id, job, ctx: env.ctx });
  if (asked.kind === "pending") return "waiting"; // the development queue took the task: not a failed try

  const answer = asked.answer;
  if (answer !== null && !answer.answerable) return handOver(env, reply, ["AI_UNSURE"], "WRITER_UNSURE"); // it cannot answer from the facts it has: a person does

  const validation = answer === null ? null : validateAnswer(answer.text, { bookingLink: link_, replyText: text, companyName: company.name, offers: job.offers, facts });
  const usable = answer !== null && validation !== null && validation.passed && answer.uses_booking_link && holdsBookingLink(answer.text, link_);
  if (!usable) {
    // a failed try: the provider failed or timed out, the shape was wrong, a rule failed or the link is missing. Tried again on a later pass, then handed over.
    return countTry(key) >= ANSWER_MAX_TRIES ? handOver(env, reply, ["AI_UNSURE"], "TRIES_USED") : "waiting";
  }

  const saved = await saveAnswer(env, reply, answer.text, validation);
  if (saved === null) return "skipped";
  if (await link(env, reply, saved.id)) return recordWritten(env, reply, saved);
  await voidDraft(env, saved); // the reply moved on meanwhile: the answer is not needed
  return "skipped";
}

/** The first message's evidence as the writer's facts: only what it may cite now (the follow-up's rule). No outreach record or no evidence: no facts (a QUESTION is then handed over unless the offer answers). */
async function factsOf(env: AutopilotStepEnv, reply: ReplyRow, freshnessMonths: number): Promise<ReplyAnswerJob["facts"]> {
  if (reply.outreach_id === null) return [];
  const org = env.ctx.org.id;
  const outreach = await env.store.getOutreach(org, reply.outreach_id);
  if (!outreach) return [];
  const first = await env.store.getDraft(org, outreach.draft_id);
  if (!first) return [];
  return snapshotDraftFacts(first.evidence, [], env.at.toISOString().slice(0, 10), freshnessMonths);
}

/**
 * Saves the answer as the next version of the company's sequence 3 chain: DRAFT_READY (it passed the rules), no cited fact, no requester (the system wrote it). `null` when the answer could not be
 * saved because the reply's answer already exists under another id (the caller skips).
 */
async function saveAnswer(env: AutopilotStepEnv, reply: ReplyRow, text: string, validation: ReturnType<typeof validateAnswer>): Promise<DraftRow | null> {
  const org = env.ctx.org.id;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const chain = await env.store.listCompanyDrafts(org, reply.company_id, 3);
    if (chain.some((d) => d.reply_to_id === reply.id)) return null; // another pass saved it a moment ago: the next pass links it (the check before the writer)
    const inserted = await env.store.insertDraft(org, {
      id: randomUUID(),
      company_id: reply.company_id,
      version: (chain[0]?.version ?? 0) + 1,
      sequence: 3,
      parent_draft_id: null,
      reply_to_id: reply.id,
      subject: ANSWER_SUBJECT,
      segments: answerSegments(text),
      validator_result: validation,
      evidence: [],
      state: "DRAFT_READY",
      requested_by: null,
    });
    if (inserted.ok) return inserted.row;
    // the version was taken (another answer of this company was saved at the same moment) or this reply already has one: look again
  }
  return null;
}

/** The answer is saved and linked: the month's count, the audit row. The count is bookkeeping: a failure there never fails an answer that exists. */
async function recordWritten(env: AutopilotStepEnv, reply: ReplyRow, draft: DraftRow): Promise<ReplyResult> {
  const org = env.ctx.org.id;
  try {
    await env.store.incrementUsage(org, usagePeriod(env.at), "drafts");
  } catch {
    // no log line: the store already logged the database error code
  }
  // the conversation is active: the stored texts of this contact are kept as long as a new one (forward only). Bookkeeping: a failure never fails an answer that exists.
  try {
    await env.store.extendReplyRetention(org, reply.contact_id, new Date(env.at.getTime() + REPLY_RETENTION_DAYS * 86_400_000).toISOString());
  } catch (e) {
    console.warn(`Autopilot: the retention time of a conversation could not be extended (${kindOf(e)}).`);
  }
  await env.store.audit({
    orgId: org,
    actor: null,
    action: "REPLY_ANSWER_WRITTEN",
    targetType: "draft",
    targetId: draft.id,
    details: { reply_id: reply.id, draft_id: draft.id, company_id: reply.company_id, version: draft.version, sequence: 3, actor_kind: "autopilot" },
  });
  return "answered";
}

/** The reply moved on while the answer was being saved (a person handled it): the answer leaves the queue. */
async function voidDraft(env: AutopilotStepEnv, draft: DraftRow): Promise<void> {
  await env.store.transitionDraft(env.ctx.org.id, draft.id, ["DRAFT_READY"], "VOIDED");
}
