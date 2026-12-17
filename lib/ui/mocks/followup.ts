/**
 * Mock follow-up pieces (CR-015 phase D), following lib/contracts/followup.ts and project-docs/cr015-kickoff.md "Phase D design". The routes themselves
 * (`POST /api/drafts/follow-up` and the poll of a waiting task) live in mocks/drafts.ts next to the first-draft routes, because they share its closure; this
 * file holds what the other mocks need without a cycle (it imports only state, contracts and pure helpers):
 *
 *   - the V7 check of an edit ("no false familiarity": the follow-up never claims a reply, a call, a meeting or an agreement that did not happen)
 *   - `DraftView.follow_up_to`, `OutreachMessageView.follow_up_draft` and the follow-up draft that a request writes
 *
 * The real rules (V1 to V7, the facts of the first message's snapshot, the AI) live in lib/domain, lib/server and lib/ai (WS-BE, WS-AI). This mock only
 * imitates their SHAPE: the follow-up text is short and honest and cites only facts the first message already cited; it never calls an AI.
 *
 * Practice-mode sample: `?mock-seed=outreach` (see mocks/outreach-seed.ts). A company whose domain contains "familiar" gets a follow-up that claims a call
 * that never happened: it fails V7 twice and comes back as "needs a person", so that path can be seen. A company whose domain contains "queue" answers
 * the request with a waiting task (the 202 path), like first drafts do.
 */
import type { CompanyDetail } from "@/lib/contracts/company";
import type { DraftEvidence, DraftSegmentView, DraftValidation } from "@/lib/contracts/draft";
import { OUTREACH_CLEARING_OUTCOMES, type FollowUpDraftState, type FollowUpOf } from "@/lib/contracts/outreach";
import type { DraftSequence } from "@/lib/contracts/status";
import { followUpRequestCheck } from "../followup";
import type { MockDb, MockDraft, MockOutreach } from "./state";

const DAY = 86_400_000;

/** The one line a V7 refusal carries: plain words, never the text of the sentence. */
export const V7_MESSAGE = "This sentence claims a reply, a call, a meeting or an agreement that did not happen. A follow-up may only refer to the one message that was sent.";

/**
 * The shape of rule V7, as phrases (the real rule is code in lib/domain/draft-validator.ts, kickoff D7). Each group has a failing example in the comment; an
 * honest reference such as "my earlier message", "following up on my note" or "I have not heard back, which is fine" matches none of them.
 */
const V7_PATTERNS: readonly RegExp[] = [
  // a reply or response from the company: "thanks for getting back to me", "you replied", "great to hear from you"
  /\bthank(s| you)( so much)? for (getting back|your (reply|response|email|message|note))\b/i,
  /\byou (replied|responded|wrote back|got back to me)\b/i,
  /\b(great|good|nice) to hear from you\b/i,
  // a call, chat, conversation or meeting that happened: "following our call", "our last conversation", "when we spoke", "good to speak with you"
  /\bfollowing (up on )?(our|the|your) (call|chat|conversation|meeting|discussion)\b/i,
  /\b(on|from|after) our (call|chat|conversation|meeting|discussion)\b/i,
  /\bour (last|previous|recent|earlier|first) (call|chat|conversation|meeting|discussion)\b/i,
  /\bwhen we (spoke|talked|met|chatted)\b/i,
  /\b(good|great|nice) to (speak|talk|meet) (with )?you\b/i,
  /\bnice (speaking|talking|meeting) (with )?you\b/i,
  // an agreement or a promise: "as we discussed", "as we agreed", "as promised", "per your request"
  /\bas (we )?(discussed|agreed|promised)\b/i,
  /\bper your request\b/i,
  /\bas (you )?requested\b/i,
  // something the person said: "you mentioned", "you told me", "you said"
  /\byou (mentioned|told me|said)\b/i,
  // several earlier messages (the first message was sent once): "my previous emails", "I have written a few times", "again and again"
  /\bmy (previous|earlier|last few|past) (emails|messages|notes)\b/i,
  /\bi have (written|emailed|messaged) (to you )?(a few|several|many) times\b/i,
  /\bagain and again\b/i,
  // a relationship: "our partnership", "our work together", "welcome aboard"
  /\bour (partnership|work together|relationship)\b/i,
  /\bwelcome aboard\b/i,
];

/** True when the text claims an earlier reply, call, meeting, agreement or relationship. Case does not matter. */
export const claimsFalseFamiliarity = (text: string): boolean => V7_PATTERNS.some((p) => p.test(text));

// ---------------------------------------------------------------------------------------------------------------------
// Reading the rows
// ---------------------------------------------------------------------------------------------------------------------

const rowsOf = (db: MockDb): MockOutreach[] => db.outreach ?? [];

/** 1 for a first message, 2 for a follow-up, 3 for an answer to a reply (CR-018 F4). */
export const sequenceOfDraft = (d: Pick<MockDraft, "sequence">): DraftSequence => (d.sequence === 2 || d.sequence === 3 ? d.sequence : 1);

/** 1 for a sent first message, 2 for a sent follow-up, 3 for a sent answer (the sequence of the draft that was sent). */
export const rowSequence = (db: MockDb, row: Pick<MockOutreach, "draft_id">): DraftSequence => sequenceOfDraft(db.drafts.find((d) => d.id === row.draft_id) ?? {});

/** The sent message of a draft, or null. */
export const rowOfDraft = (db: MockDb, draftId: string): MockOutreach | null => rowsOf(db).find((r) => r.draft_id === draftId) ?? null;

/** The sent first message a follow-up draft follows, or null (a first message, or a follow-up whose first message is not sent). */
export const parentRowOf = (db: MockDb, d: Pick<MockDraft, "sequence" | "parent_draft_id">): MockOutreach | null => (d.sequence === 2 && d.parent_draft_id ? rowOfDraft(db, d.parent_draft_id) : null);

/** The newest follow-up draft written for a first message (any state), or null. */
export function newestFollowUpOf(db: MockDb, firstDraftId: string): MockDraft | null {
  let best: MockDraft | null = null;
  for (const d of db.drafts) {
    if (d.sequence !== 2 || d.parent_draft_id !== firstDraftId) continue;
    if (!best || d.version > best.version) best = d;
  }
  return best;
}

/** A reply, a meeting or a bounce is recorded for the first message this follow-up follows: it is no longer needed (approve, edit, copy and export are refused). */
export function notNeeded(db: MockDb, d: Pick<MockDraft, "sequence" | "parent_draft_id">): boolean {
  const parent = parentRowOf(db, d);
  return parent !== null && parent.outcome !== null && OUTREACH_CLEARING_OUTCOMES.includes(parent.outcome);
}

/** `DraftView.follow_up_to`: the first message a follow-up follows (ids, date, channel and its outcome now). Null for a first message. */
export function followUpTo(db: MockDb, d: Pick<MockDraft, "sequence" | "parent_draft_id">): FollowUpOf | null {
  const parent = parentRowOf(db, d);
  return parent ? { outreach_id: parent.id, first_draft_id: parent.draft_id, sent_on: parent.sent_on, channel: parent.channel, outcome: parent.outcome } : null;
}

/** `OutreachMessageView.follow_up_draft` for a sent FIRST message: the newest follow-up draft, and whether this viewer may ask for one now (kickoff D4). */
export function followUpDraftState(db: MockDb, row: Pick<MockOutreach, "draft_id" | "outcome">, company: Pick<CompanyDetail, "status"> | undefined): FollowUpDraftState {
  const newest = newestFollowUpOf(db, row.draft_id);
  const check = followUpRequestCheck({ roles: db.roles, outcome: row.outcome, companyStatus: company?.status ?? "", newestState: newest?.state ?? null });
  return { draft: newest ? { id: newest.id, state: newest.state, version: newest.version } : null, can_request: check.ok, reason: check.ok ? null : check.message };
}

// ---------------------------------------------------------------------------------------------------------------------
// The follow-up draft a request writes
// ---------------------------------------------------------------------------------------------------------------------

/** The facts the first message cited and that can still be cited: verified sources and registry entries, once each, in the order of first use. */
export function snapshotFacts(first: Pick<MockDraft, "segments">): DraftEvidence[] {
  const seen = new Map<string, DraftEvidence>();
  for (const seg of first.segments) for (const ev of seg.evidence) if ((ev.label === "VERIFIED_SOURCE" || ev.label === "REGISTRY") && !seen.has(ev.fact_id)) seen.set(ev.fact_id, ev);
  return [...seen.values()];
}

/** "last week", "3 days ago": how long ago the first message was sent, in words (the follow-up refers to it only as an earlier message). */
export function agoWords(sentOn: string, today: string): string {
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(sentOn)) / DAY));
  if (days === 0) return "earlier today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "last week";
  if (days < 28) return `${Math.floor(days / 7)} weeks ago`;
  return "a while ago";
}

const lowerFirst = (s: string) => (s.length > 0 ? s[0].toLowerCase() + s.slice(1) : s);

/** One failing and one honest follow-up: a company whose domain contains "familiar" gets the failing one (it claims a call), every other company the honest one. */
function followUpWords(row: Pick<MockOutreach, "sent_on">, today: string, facts: readonly DraftEvidence[], familiar: boolean): { subject: string; plain: { type: DraftSegmentView["type"]; text: string; fact_ids: string[] }[] } {
  const when = agoWords(row.sent_on, today);
  const fact = facts[facts.length - 1];
  const thing = fact ? lowerFirst(fact.claim).replace(/[.\s]+$/, "") : "";
  const opening = familiar ? "Thanks for getting back to me after our call." : `I wrote to you ${when} and have not heard back, which is fine.`;
  return {
    subject: "A short follow-up to my earlier note",
    plain: [
      { type: familiar ? "statement" : "sender_statement", text: opening, fact_ids: [] },
      { type: "statement", text: `I am writing again because of one thing on your site: ${thing}.`, fact_ids: fact ? [fact.fact_id] : [] },
      { type: "question", text: "Would a short summary of what the review covers be useful?", fact_ids: [] },
      { type: "sender_statement", text: "If the timing is wrong, you can ignore this note.", fact_ids: [] },
    ],
  };
}

/**
 * The follow-up draft for a sent first message: version `previous + 1` of sequence 2, with the first message's draft as its parent. Honest and short, citing only
 * facts the first message already cited. A company whose domain contains "familiar" fails V7 (it claims a call) and comes back as "needs a person".
 * The caller has checked eligibility and that the first message cites at least one fact. A DRAFT_READY older version becomes "Replaced" (EDITED).
 */
export function writeFollowUpDraft(db: MockDb, row: MockOutreach, first: MockDraft, company: CompanyDetail, today: string): MockDraft {
  const previous = newestFollowUpOf(db, first.id);
  const familiar = company.domain.includes("familiar");
  const facts = snapshotFacts(first);
  const words = followUpWords(row, today, facts, familiar);
  const byFact = new Map(facts.map((f) => [f.fact_id, f]));
  const segments: DraftSegmentView[] = words.plain.map((p) => ({ ...p, evidence: p.fact_ids.flatMap((id) => (byFact.has(id) ? [byFact.get(id)!] : [])) }));
  const validation: DraftValidation = familiar ? { passed: false, failures: [{ rule: "V7", segment: 0, message: V7_MESSAGE }] } : { passed: true, failures: [] };
  if (previous && previous.state === "DRAFT_READY") previous.state = "EDITED";
  const draft: MockDraft = {
    id: globalThis.crypto.randomUUID(),
    company_id: company.id,
    version: (previous?.version ?? 0) + 1,
    state: familiar ? "NEEDS_RESOLUTION" : "DRAFT_READY",
    subject: words.subject,
    segments,
    validation,
    warnings: [],
    consent_confirmed: false,
    requested_by: db.user.id,
    approved_at: null,
    rejection_reason: null,
    created_at: new Date().toISOString(),
    sequence: 2,
    parent_draft_id: first.id,
  };
  db.drafts.push(draft);
  return draft;
}
