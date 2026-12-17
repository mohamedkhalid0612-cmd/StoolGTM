/**
 * CR-018 phase F1: reads EVERYTHING the release gate needs from the database and runs `evaluateGate` (lib/domain/draft-gate.ts) on it. The tick uses it to decide what to do with a waiting draft,
 * and `releaseDraftByAutopilot` (lib/server/draft-autopilot.ts) uses it AGAIN, on its own, at the moment it would approve: the release never trusts a verdict, a band or any fact a caller passes in,
 * because there is no parameter for one. Whatever is true now is read now: the draft row, the reader score of THIS version, the company, the research, the contact, the Autopilot settings, the
 * LinkedIn settings and paired computers, and the day's counters.
 *
 * Nothing here writes anything, approves, queues or asks an AI. The one side effect is the reader-score read, which (like a person opening the draft) finishes an answer the development queue holds.
 */
import { answerProblem } from "@/lib/domain/answer-rules";
import { messageOf, type DraftRow } from "@/lib/domain/draft-facts";
import type { AutopilotDraftKind } from "@/lib/contracts";
import { APPROVED_OR_LATER } from "@/lib/domain/draft-states";
import { evaluateGate, type GateInput, type GateReply, type GateResult } from "@/lib/domain/draft-gate";
import type { ActingContext } from "./actor";
import { contactForDraft, linkedinAndDay } from "./autopilot-core";
import type { AutopilotSettingsRow } from "./autopilot-store";
import { getPersonaScoreView } from "./persona-service";
import type { ContactRow } from "@/lib/domain/linkedin";
import type { Store } from "./store";

/** What is true for the whole organization at this moment (the same for every draft of one pass). */
export interface OrgFacts {
  settings: AutopilotSettingsRow | null;
  li: Awaited<ReturnType<typeof linkedinAndDay>>["li"];
  /** The organization's calendar day in its LinkedIn time zone, and what the system released on it so far. */
  day: string;
  releasedToday: number;
  devices: number;
}

export async function loadOrgFacts(store: Store, orgId: string, at: Date): Promise<OrgFacts> {
  const settings = await store.getAutopilotSettings(orgId);
  const { li, day } = await linkedinAndDay(store, orgId, at);
  return { settings, li, day, releasedToday: (await store.readAutopilotDay(orgId, day)).released, devices: await store.countActiveDevices(orgId) };
}

export interface Assessment {
  input: GateInput;
  verdict: GateResult;
}

/** Which kind of message a draft is: a first message, the follow-up (sequence 2) or an answer to a reply (sequence 3, CR-018 F4). */
export const kindOfDraft = (draft: Pick<DraftRow, "sequence">): AutopilotDraftKind => (draft.sequence === 3 ? "REPLY" : draft.sequence === 2 ? "FOLLOW_UP" : "FIRST");

/**
 * CR-018 F4: what the gate needs about the reply an answer is for, read fresh: the reply's state, class and hand-over reasons, the answering switch and the saved booking link, whether the
 * conversation is closed, and how many automatic answers of this conversation were already approved (this draft not counted). `null` when the reply cannot be read. Ids, states and counts only.
 */
export async function loadReplyFacts(store: Store, orgId: string, draft: Pick<DraftRow, "id" | "reply_to_id" | "segments">, contact: ContactRow | null, settings: AutopilotSettingsRow | null): Promise<GateReply | null> {
  if (!draft.reply_to_id) return null;
  const reply = await store.getReply(orgId, draft.reply_to_id);
  if (!reply) return null;
  let turnsUsed = 0;
  for (const r of await store.listRepliesForContact(orgId, reply.contact_id)) {
    if (!r.answer_draft_id || r.answer_draft_id === draft.id) continue;
    const answer = await store.getDraft(orgId, r.answer_draft_id);
    if (answer && APPROVED_OR_LATER.includes(answer.state)) turnsUsed += 1; // an answer counts as one of the conversation's automatic answers once it was approved (it may then be queued or delivered)
  }
  return {
    state: reply.state,
    class: reply.class,
    handOver: reply.hand_over,
    // answering needs reading too, and the answer must hold the CURRENT saved link (an answer written before the link changed is held, never released)
    answerOn: settings?.answer_replies === true && settings.read_replies === true,
    bookingLinkSaved: settings !== null && answerProblem({ read_replies: true, answer_replies: true, booking_link: settings.booking_link }, messageOf(draft.segments)) === null,
    turnsUsed,
    threadClosed: contact === null || contact.thread_closed_at !== null,
  };
}

/**
 * The gate's input and verdict for ONE draft row, read fresh. `facts` may be passed when the caller read them a moment ago for the same organization (a pass assessing many drafts reads them
 * once); the release never passes them.
 */
export async function assessDraft(ctx: ActingContext, store: Store, draft: DraftRow, at: Date, facts?: OrgFacts): Promise<Assessment> {
  const org = ctx.org.id;
  const f = facts ?? (await loadOrgFacts(store, org, at));
  const kind = kindOfDraft(draft);
  // An answer has no reader score (CR-018 F4): it is never asked for and the gate never reads one.
  const persona = kind === "REPLY" ? { state: "NOT_SCORED" as const, result: null, draft_version: draft.version } : await getPersonaScoreView(ctx, draft.id);
  const [company] = await store.getDraftCompanies(org, [draft.company_id]);
  const signal = (await store.getDraftResearchSignals(org, [draft.company_id])).get(draft.company_id) ?? { endedAt: null, injectionFlagged: false };
  const contact = await contactForDraft(store, org, draft, at);
  const reply = kind === "REPLY" ? await loadReplyFacts(store, org, draft, contact, f.settings) : undefined;
  const input: GateInput = {
    settings: { enabled: f.settings?.enabled === true, paused: f.settings?.paused === true, minBand: f.settings?.min_band ?? "HIGH" },
    companion: { enabled: f.li.enabled, paused: f.li.paused, killSwitch: f.li.kill_switch, devices: f.devices },
    draft: { kind, version: draft.version, validation: draft.validator_result, createdAt: draft.created_at },
    persona: { state: persona.state, result: persona.result, version: persona.draft_version },
    company: company ? { status: company.status, country: company.country } : null,
    research: signal,
    contact: contact ? { connection_state: contact.connection_state, last_request_at: contact.last_request_at, do_not_contact: contact.do_not_contact } : null,
    limits: { releasedToday: f.releasedToday, releaseDailyCap: f.li.limits.message_daily },
    rewritesUsed: Math.max(0, draft.version - 1),
    ...(reply !== undefined ? { reply } : {}),
    at,
  };
  return { input, verdict: evaluateGate(input) };
}
