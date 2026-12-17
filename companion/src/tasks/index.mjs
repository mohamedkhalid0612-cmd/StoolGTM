/** Picks the step runner for a task's kind. A kind the program does not know, or a claim that does not fit its kind, is refused without touching the browser. */
import { claimShapeFits } from "../protocol.mjs";
import { failed, observePort } from "./common.mjs";
import { runCheckConnection } from "./check-connection.mjs";
import { runCheckReply } from "./check-reply.mjs";
import { runConnect } from "./connect.mjs";
import { runFindContacts } from "./find-contacts.mjs";
import { runMessage } from "./message.mjs";

const RUNNERS = { CONNECT: runConnect, CHECK_CONNECTION: runCheckConnection, MESSAGE: runMessage, FIND_CONTACTS: runFindContacts, CHECK_REPLY: runCheckReply };

/** @param {import("./common.mjs").StepContext} ctx @returns {Promise<import("./common.mjs").StepOutcome>} */
export async function runStep(ctx) {
  const runner = Object.hasOwn(RUNNERS, ctx.task.kind) ? RUNNERS[ctx.task.kind] : undefined;
  if (!runner) return failed(ctx, "UNEXPECTED_ERROR", "The dashboard handed out a kind of task this program does not know. Nothing was done.");
  // CR-018: a claim whose fields do not fit its kind (a search without a company name, a wrong number of messages) is refused before any page is touched.
  if (!claimShapeFits(ctx.task)) return failed(ctx, "UNEXPECTED_ERROR", "The dashboard handed out a task this program cannot read. Nothing was opened.");
  /** @type {Record<string, number>} */
  const counts = {};
  const outcome = await runner({ ...ctx, port: observePort(ctx.port, counts) });
  return { ...outcome, counts };
}

export { runCheckConnection, runCheckReply, runConnect, runFindContacts, runMessage };
