/**
 * CR-018 phase F1: the ONE place the system approves a draft. While the Autopilot is on for an organization, a draft that passes the code-enforced gate (lib/domain/draft-gate.ts) is approved
 * here, one draft at a time, with no person: `approved_by` stays empty and `approved_via` says "autopilot". Everything else about an approval is the SAME code a person's click runs
 * (`approveLoaded` in draft-service.ts: the newest version, a follow-up still needed, a company that is not blocked, the consent rule), so the two paths cannot drift apart.
 *
 * THIS FUNCTION DECIDES FOR ITSELF. It takes the draft's id (and the organization, inside the context) and nothing else: no verdict, no band, no score, no fact. It reads the draft, the reader score
 * of THIS version, the contact, the company and its research, the Autopilot and LinkedIn settings, the paired computers and the day's counters (lib/server/autopilot-gate.ts), runs `evaluateGate`,
 * and approves only when NO reason remains; the numbers in the audit row and in the decision come from that same recomputation. It also refuses a draft a person asked for or edited
 * (`requested_by` is not empty): the system releases only what the system wrote. The day's "released" place is taken here, atomically, just before the approval.
 * A company in Germany is refused by the gate and again by the shared step (the system never confirms consent; the database refuses it too). There is no "approve all": one call, one draft.
 *
 * This file, and the one that lists what the system released, are the only code besides the person's route that names the approved state. No console output (draft files have none).
 * Audit details: ids, the version, the band, the overall number and the kind only; never a text.
 */
import { TASK_STATES } from "@/lib/contracts";
import { answerProblem, type AnswerProblem } from "@/lib/domain/answer-rules";
import { messageOf, type DraftRow } from "@/lib/domain/draft-facts";
import { autopilotActingStore, autopilotContext, type AutopilotContext } from "./actor";
import { assessDraft, kindOfDraft, loadOrgFacts } from "./autopilot-gate";
import { auditAutopilot, readAllPages } from "./autopilot-core";
import { approveLoaded } from "./draft-service";
import { ApiError } from "./errors";
import { linkedinNow } from "./linkedin-clock";
import { cancelOpenTask } from "./linkedin-core";
import type { Store } from "./store";

/**
 * Approves one draft for the system, or does nothing: `null` (and no write at all) when the Autopilot is off or paused now, when the draft is not a waiting draft the system wrote itself, when
 * ANY reason of the gate remains (reader score missing, stale, failed or below the bar; checks not passed; research flagged or redone; company, consent, contact, companion or daily limit), or when the
 * draft changed meanwhile (a person edited, rejected or approved it, or it is not the newest version any more). Any other failure is thrown.
 */
export async function releaseDraftByAutopilot(ctx: AutopilotContext, store: Store, draftId: string): Promise<DraftRow | null> {
  const org = ctx.org.id;
  const marked = autopilotActingStore(ctx, store);
  const row = await marked.getDraft(org, draftId);
  if (!row || row.state !== "DRAFT_READY" || row.requested_by !== null) return null; // only a waiting draft the system itself asked for

  const at = linkedinNow();
  const facts = await loadOrgFacts(marked, org, at);
  const { verdict } = await assessDraft(ctx, marked, row, at, facts); // everything is read again here, now
  if (!verdict.release) return null;

  // the day's place, atomically: two ticks cannot both pass the last one (a place whose approval then fails is spent: the number only ever errs on the safe side)
  if (!(await marked.takeAutopilot(org, facts.day, "released", facts.li.limits.message_daily))) return null;
  const kind = kindOfDraft(row); // an answer to a reply (CR-018 F4) is kind REPLY: it has no band and no overall number (both null in the audit row and the decision)
  try {
    const { moved } = await approveLoaded(ctx, marked, draftId, { by: null, via: "autopilot", consentConfirmed: false });
    await auditAutopilot(marked, org, null, "AUTOPILOT_DRAFT_RELEASED", { type: "draft", id: moved.id }, { company_id: moved.company_id, version: moved.version, kind, band: verdict.band, overall: verdict.overall });
    await marked.saveAutopilotDecision(org, { draft_id: moved.id, decision: "RELEASED", reasons: [], band: verdict.band, overall: verdict.overall, draft_kind: kind, at: at.toISOString() });
    return moved;
  } catch (e) {
    if (e instanceof ApiError && (e.code === "CONFLICT" || e.code === "NOT_FOUND")) return null;
    throw e;
  }
}

/** One look at the drafts is read in pages of this many. */
export const WAITING_PAGE = 100;

/** The drafts the system approved (not a person's approvals, and none a person asked for), oldest first, in pages, at most `cap`: the ones the tick queues for the companion. The selection is made in SQL, before the limit. */
export const listReleasedByAutopilot = (store: Store, orgId: string, cap: number): Promise<DraftRow[]> =>
  readAllPages((offset, limit) => store.listDraftsInState(orgId, "APPROVED", limit, { systemOnly: true, approvedVia: "autopilot", offset }), WAITING_PAGE, cap);

/** The drafts that wait for a decision AND that the system wrote itself (`requested_by` is empty; a draft a person asked for or edited is never the gate's), oldest first, in pages, at most `cap`. */
export const listDraftsWaiting = (store: Store, orgId: string, cap: number): Promise<DraftRow[]> =>
  readAllPages((offset, limit) => store.listDraftsInState(orgId, "DRAFT_READY", limit, { systemOnly: true, offset }), WAITING_PAGE, cap);

/**
 * CR-018 F4: takes an ANSWER (sequence 3) the system approved BACK before it is delivered, because it must not go out any more (automatic answers were switched off, or the booking link changed so the
 * text holds an old link). APPROVED to REVOKED to waiting again with the approval cleared: the same two steps a person's revoke takes. The draft then waits in Approvals for a person, and the system never
 * releases it a second time (its decision stays RELEASED). Only an answer the Autopilot approved; false when the draft is not one or changed meanwhile (each move is a compare-and-set). One audit row: ids and a
 * fixed cause code, never a text.
 */
async function takeBackAnswer(ctx: AutopilotContext, store: Store, draftId: string, cause: string): Promise<boolean> {
  const org = ctx.org.id;
  const marked = autopilotActingStore(ctx, store);
  const row = await marked.getDraft(org, draftId);
  if (!row || row.sequence !== 3 || row.state !== "APPROVED" || row.approved_via !== "autopilot") return false;
  const revoked = await marked.transitionDraft(org, draftId, ["APPROVED"], "REVOKED", { revoked_at: linkedinNow().toISOString() });
  if (!revoked) return false;
  await marked.transitionDraft(org, draftId, ["REVOKED"], "DRAFT_READY", { approved_by: null, approved_at: null, approved_via: null, consent_confirmed_by: null, consent_confirmed_at: null });
  await marked.audit({ orgId: org, actor: null, action: "DRAFT_REVOKED", targetType: "draft", targetId: draftId, details: { draft_id: draftId, company_id: row.company_id, version: row.version, sequence: 3, cause } });
  return true;
}

/**
 * CR-018 F4: stops ONE answer the system approved, because it must not go out now (`cause`). A task of it that no device holds yet and that the SYSTEM queued is cancelled with the fixed code `cause` (no
 * audit row per task: the caller writes one row with the counts); when no live task is left the approval is taken back (`takeBackAnswer`), so the draft cannot be queued again. A task a device holds, a message
 * that went out and a task a PERSON queued are left as they are (the draft stays too). Returns how many tasks were cancelled and whether the approval was taken back.
 */
export async function withdrawAnswer(store: Store, org: { id: string; name: string }, draft: DraftRow, cause: AnswerProblem, at: Date): Promise<{ tasks: number; withdrawn: boolean }> {
  const ctx = autopilotContext(org);
  let tasks = 0;
  const known = await store.listTasksOfDraft(org.id, draft.id, TASK_STATES);
  const live = known.filter((t) => t.state !== "CANCELLED" && t.state !== "FAILED");
  for (const t of live) {
    const open = t.state === "QUEUED" || t.state === "WAITING_FOR_CONNECTION";
    if (!open || t.queued_by !== null) return { tasks, withdrawn: false }; // held by a device, delivered, or a person's own task: not the system's to stop
  }
  for (const t of live) if (await cancelOpenTask(store, org.id, t, cause, at, null, true)) tasks += 1;
  if ((await store.listTasksOfDraft(org.id, draft.id, ["QUEUED", "WAITING_FOR_CONNECTION", "CLAIMED"])).length > 0) return { tasks, withdrawn: false }; // changed meanwhile
  return { tasks, withdrawn: await takeBackAnswer(ctx, store, draft.id, cause) };
}

/** The answers the Autopilot approved and that the code may have to stop, at most this many in one sweep. */
const ANSWER_SWEEP_CAP = 500;

/**
 * CR-018 F4: the sweep behind the switches and the booking link. `settings` are the Autopilot settings as they are NOW (after the change). Every answer (sequence 3) the Autopilot approved and nobody delivered
 * yet is looked at with `answerProblem`: answering or reading is off or no link is saved (ANSWERING_STOPPED), or the text holds a link that is no longer the saved one (LINK_CHANGED); such an answer is stopped
 * (`withdrawAnswer`). Idempotent: a second call finds nothing to do. Counts only: the tasks cancelled and the approvals taken back.
 */
export async function withdrawStaleAnswers(store: Store, org: { id: string; name: string }, settings: { read_replies: boolean; answer_replies: boolean; booking_link: string | null } | null, at: Date): Promise<{ tasks: number; withdrawn: number }> {
  let tasks = 0;
  let withdrawn = 0;
  for (const draft of await listReleasedByAutopilot(store, org.id, ANSWER_SWEEP_CAP)) {
    if (draft.sequence !== 3) continue;
    const problem = answerProblem(settings, messageOf(draft.segments));
    if (problem === null) continue;
    const done = await withdrawAnswer(store, org, draft, problem, at);
    tasks += done.tasks;
    if (done.withdrawn) withdrawn += 1;
  }
  return { tasks, withdrawn };
}
