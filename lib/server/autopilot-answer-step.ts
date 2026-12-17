/**
 * CR-018 phase F4, the answer step of the Autopilot tick: for every reply in the state CLASSIFIED it closes the conversation (a meeting, not now, not interested), hands the reply to a person, or writes an
 * answer (a sequence 3 draft). The rules of each case are in reply-answer-service.ts; the contract of a step is in autopilot-step-env.ts.
 *
 *  - It runs only when the organization's Autopilot setting `read_replies` is on (a reply exists only because the system read the conversation). Closing and handing over do not need `answer_replies`;
 *    only WRITING needs it on and a saved booking link (with either missing, the classification step hands the reply to a person as ANSWERING_OFF instead).
 *  - The answer is NOT released here. The existing gate step (autopilot-tick-service.ts `stepGate`) decides for it like for any draft (kind REPLY: the answer rules, the booking link, the turn limit, the
 *    company, the contact, the daily limit, the companion), and the queue step queues the MESSAGE to the reply's contact.
 *  - Each reply is its own item: `env.more()` is asked before it (Autopilot off, paused, time used up or the lease lost stops the pass). A failure of one reply is counted and logged by KIND only; the next
 *    reply still gets its turn.
 *  - The day's numbers `answers_written`, `handed_over` and `meetings_booked` are taken with `env.take` (no limit: they only count) and added to this pass's counts with `env.count`.
 *
 * Privacy: this file reads no name, headline, link or reply text. It logs the error KIND only.
 */
import { AUTOPILOT_NO_LIMIT } from "./autopilot-store";
import { kindOf } from "./autopilot-core";
import type { AutopilotStepEnv } from "./autopilot-step-env";
import { handleClassifiedReply, newAnswerScope, type ReplyResult } from "./reply-answer-service";

/** How many CLASSIFIED replies one pass looks at (oldest first). Waiting ones cost a few reads, no AI call; the writer is asked for fewer (`ANSWER_ASKS_PER_PASS`). */
export const ANSWER_SCAN = 200;

const COUNTED: Readonly<Partial<Record<ReplyResult, "answers_written" | "handed_over" | "meetings_booked">>> = {
  answered: "answers_written",
  handed_over: "handed_over",
  meeting: "meetings_booked",
};

export async function runAnswerStep(env: AutopilotStepEnv): Promise<void> {
  if (!env.settings().read_replies) return;
  const replies = await env.store.listRepliesByState(env.ctx.org.id, "CLASSIFIED", ANSWER_SCAN);
  const scope = newAnswerScope();
  for (const reply of replies) {
    if (!(await env.more())) return;
    let result: ReplyResult;
    try {
      result = await handleClassifiedReply(env, reply, scope);
    } catch (e) {
      env.failed();
      console.warn(`Autopilot: the answer step failed on one reply (${kindOf(e)}).`);
      continue;
    }
    const metric = COUNTED[result];
    if (!metric) continue;
    await env.take(metric, AUTOPILOT_NO_LIMIT);
    env.count(metric);
  }
}
