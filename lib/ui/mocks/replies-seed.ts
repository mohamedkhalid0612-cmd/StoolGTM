/**
 * The practice-mode sample sets of the Replies page (CR-018 phases F3 and F4): `?mock-seed=replies` and three variants. Each is the `linkedin-people` set (mocks/linkedin-seed.ts: the LinkedIn
 * set with contacts the companion found, a contact who asked not to be contacted and tasks of the new kinds) with the replies the companion read on top. Add `&mock-roles=reviewer` (reads and
 * marks replies) or `&mock-roles=researcher` (the page says Replies are for Reviewers and Admins and asks for nothing) for those views.
 *
 *   replies         a busy page. Ten replies wait for a person ("Needs you"), one for every kind of reason (price or contract, legal or privacy, "are you a bot", a complaint, not English,
 *                   unclear, the assistant was not sure, the turn limit, a special request, a person the system may not write to, a confirmed meeting it could not record, an interested reply while automatic answers are off). Under "All" there are also replies of every class and state: new, read, answered (an answer
 *                   that was released, one that is held and one whose checks failed), closed (not now, not interested, a stop request, a confirmed meeting) and one whose text was removed
 *                   after 30 days. One reply holds HTML tags as plain words: the page must show them as text.
 *   replies-empty   nothing was ever read: "Needs you" and "All" are both empty.
 *   replies-quiet   nothing waits for a person: "Needs you" is empty and "All" has the closed and answered replies.
 *   replies-many    forty-five replies wait for a person (a second and third page: "Load more").
 *
 * The answers are real drafts of the set (sequence 3), so "Open the answer" works: one waits in Approvals (held by the automatic check, turn limit), one failed its answer checks
 * (A1 and A2), one was approved by Autopilot. Names and words are made up for the practice set.
 */
import type { ReplyClass, ReplyView } from "@/lib/contracts/replies";
import { REPLY_RETENTION_DAYS } from "@/lib/contracts/replies";
import type { HandOverReason, ReplyState } from "@/lib/contracts/replies";
import { ago, byDomain, makeDraft, MS, uuid } from "./drafts";
import { seedLinkedin } from "./linkedin-seed";
import type { MockDb } from "./state";

const replyId = (n: number) => `00000000-0000-4000-c000-${String(n).padStart(12, "0")}`;

/** The three sample answers (drafts of sequence 3), by the number the draft ids use. */
export const ANSWER_DRAFTS = { held: 80, failed: 81, released: 82 } as const;

interface Sample {
  n: number;
  company: string;
  contact: string;
  /** Minutes before now. */
  arrivedMinutesAgo: number;
  text: string | null;
  state: ReplyState;
  cls: ReplyClass | null;
  hand_over?: HandOverReason[];
  answer?: keyof typeof ANSWER_DRAFTS;
}

/** Newest first. Every class, every state and every hand-over reason is on at least one row. */
const SAMPLES: readonly Sample[] = [
  { n: 1, company: "brightfield-packaging", contact: "Maya Okafor", arrivedMinutesAgo: 40, state: "HANDED_OVER", cls: "INTERESTED", hand_over: ["PRICE_OR_CONTRACT"], text: "This sounds interesting. What does it cost for a team of 40, and is there a contract?" },
  { n: 2, company: "marlow", contact: "Tom Hargreaves", arrivedMinutesAgo: 3 * 60, state: "HANDED_OVER", cls: "QUESTION", hand_over: ["ARE_YOU_A_BOT"], text: "Quick question before I reply. Is this message written by a person or by a bot?" },
  { n: 3, company: "pennine-haulage", contact: "Elena Cruz", arrivedMinutesAgo: 5 * 60, state: "HANDED_OVER", cls: "OTHER", hand_over: ["NOT_ENGLISH", "SPECIAL_REQUEST"], text: "Danke fuer Ihre Nachricht. Koennen wir naechste Woche kurz telefonieren? Meine Nummer haben Sie." },
  { n: 4, company: "dunmore", contact: "Hugh Maddox", arrivedMinutesAgo: 8 * 60, state: "HANDED_OVER", cls: "COMPLAINT", hand_over: ["COMPLAINT"], text: "I did not ask for this. Why are you writing to me? Please explain where you got my name." },
  { n: 5, company: "brightfield-packaging", contact: "Daniel Rees", arrivedMinutesAgo: 10 * 60, state: "HANDED_OVER", cls: "OTHER", hand_over: ["UNCLEAR", "AI_UNSURE"], text: 'Hi <b>there</b>, see <a href="https://example.test/offer">this page</a> <script>alert("x")</script> & thanks <3' },
  { n: 6, company: "greenfield-logistics", contact: "Nadia Koch", arrivedMinutesAgo: 20 * 60, state: "HANDED_OVER", cls: "OTHER", hand_over: ["LEGAL_OR_PRIVACY"], text: "Which personal data do you hold about me? Please pass it to our legal team under the GDPR." },
  { n: 7, company: "northwind", contact: "Sam Whitfield", arrivedMinutesAgo: 26 * 60, state: "HANDED_OVER", cls: "INTERESTED", hand_over: ["TURN_LIMIT"], text: "Yes please, more detail would help. Does it work with the tools our team already uses?" },
  { n: 8, company: "northwind", contact: "Priya Nair", arrivedMinutesAgo: 28 * 60, state: "ANSWERED", cls: "QUESTION", answer: "held", text: "Thanks for the note. How long does the free review take?" },
  { n: 9, company: "kestrel", contact: "Olu Adeyemi", arrivedMinutesAgo: 30 * 60, state: "ANSWERED", cls: "INTERESTED", answer: "failed", text: "Happy to talk. What do you need from us to get started?" },
  { n: 10, company: "castle-storage", contact: "Ben Sorensen", arrivedMinutesAgo: 36 * 60, state: "ANSWERED", cls: "QUESTION", answer: "released", text: "Is this only for road freight, or also for cold storage?" },
  { n: 11, company: "riverside-couriers", contact: "Anika Rao", arrivedMinutesAgo: 2 * 24 * 60, state: "CLOSED", cls: "MEETING_CONFIRMED", text: "Booked for Thursday at 10:00. Speak then." },
  { n: 12, company: "pennine-haulage", contact: "Marcus Webb", arrivedMinutesAgo: 3 * 24 * 60, state: "CLOSED", cls: "UNSUBSCRIBE", text: "Please stop messaging me." },
  { n: 13, company: "dunmore", contact: "Isla Brandt", arrivedMinutesAgo: 4 * 24 * 60, state: "CLOSED", cls: "NOT_INTERESTED", text: "No thanks, we are not looking at anything like this." },
  { n: 14, company: "brightfield-packaging", contact: "Jonas Pike", arrivedMinutesAgo: 5 * 24 * 60, state: "CLOSED", cls: "NOT_NOW", text: "Not now. Try me again in the spring." },
  { n: 15, company: "dunmore", contact: "Rosa Lindqvist", arrivedMinutesAgo: 6 * 24 * 60, state: "CLASSIFIED", cls: "INTERESTED", text: "Thanks, this is useful. I will think about it." },
  { n: 16, company: "northwind", contact: "Sam Whitfield", arrivedMinutesAgo: 6 * 60, state: "NEW", cls: null, text: "Thanks for getting in touch. I will have a look." },
  // The two reasons of the later contract: the system may not write to this person, and a confirmed meeting that has no message to attach it to.
  { n: 18, company: "pennine-haulage", contact: "Marcus Webb", arrivedMinutesAgo: 14 * 60, state: "HANDED_OVER", cls: "QUESTION", hand_over: ["NOT_ALLOWED"], text: "Can you tell me more about how the free review works?" },
  { n: 19, company: "brightfield-packaging", contact: "Jonas Pike", arrivedMinutesAgo: 16 * 60, state: "HANDED_OVER", cls: "MEETING_CONFIRMED", hand_over: ["CANNOT_RECORD"], text: "Great, I booked Tuesday at 15:00 through your link. Speak then." },
  // The twelfth reason: an interested reply that is handed over because automatic answers are off (an interested person is never left unseen).
  { n: 20, company: "riverside-couriers", contact: "Anika Rao", arrivedMinutesAgo: 18 * 60, state: "HANDED_OVER", cls: "INTERESTED", hand_over: ["ANSWERING_OFF"], text: "Yes, I would like to hear more. How does it work, and what do you need from us?" },
  { n: 17, company: "marlow", contact: "Tom Hargreaves", arrivedMinutesAgo: 40 * 24 * 60, state: "CLOSED", cls: "NOT_NOW", text: null },
];

/** Builds the reply views of a sample list (contacts and companies of the set). */
function build(db: MockDb, samples: readonly Sample[]): ReplyView[] {
  const contacts = db.linkedin?.contacts ?? [];
  return samples.map((s): ReplyView => {
    const company = byDomain(db, s.company);
    const contact = contacts.find((c) => c.name === s.contact && c.company_id === company.id);
    if (!contact) throw new Error(`no contact ${s.contact} at ${company.name}`);
    const received = Date.now() - s.arrivedMinutesAgo * MS.min;
    return {
      id: replyId(s.n),
      company: { id: company.id, name: company.name },
      contact_id: contact.id,
      contact_name: contact.name,
      received_at: new Date(received).toISOString(),
      text: s.text,
      state: s.state,
      class: s.cls,
      hand_over: s.hand_over ?? [],
      answer_draft_id: s.answer ? uuid(ANSWER_DRAFTS[s.answer]) : null,
      expires_at: new Date(received + REPLY_RETENTION_DAYS * MS.day).toISOString(),
    };
  });
}

/** The three answers (sequence 3) the sample replies point at (also added by the Autopilot sets, for their held list). */
export function addAnswerDrafts(db: MockDb): void {
  if (db.drafts.some((d) => d.id === uuid(ANSWER_DRAFTS.held))) return; // already added
  const northwind = byDomain(db, "northwind");
  const kestrel = byDomain(db, "kestrel");
  const castle = byDomain(db, "castle-storage");
  db.drafts.push(
    makeDraft(northwind, { id: uuid(ANSWER_DRAFTS.held), version: 1, sequence: 3, reply_to_id: replyId(8), state: "DRAFT_READY", created_at: ago(27 * MS.hour), requested_by: "u_2" }),
    makeDraft(kestrel, {
      id: uuid(ANSWER_DRAFTS.failed),
      version: 1,
      sequence: 3,
      reply_to_id: replyId(9),
      state: "NEEDS_RESOLUTION",
      created_at: ago(29 * MS.hour),
      requested_by: "u_2",
      validation: {
        passed: false,
        failures: [
          { rule: "A1", segment: 2, message: "This answer has a link that is not your booking link." },
          { rule: "A2", segment: 1, message: "This answer names a price. An answer may not." },
        ],
      },
    }),
    makeDraft(castle, { id: uuid(ANSWER_DRAFTS.released), version: 1, sequence: 3, reply_to_id: replyId(10), state: "APPROVED", created_at: ago(35 * MS.hour), approved_at: ago(34 * MS.hour), approved_via: "autopilot", requested_by: "u_2" }),
  );
}

/** Adds the replies and their answers to a database that already holds the `linkedin-people` set. Safe to call twice. */
export function addReplies(db: MockDb, variant: string = "on"): void {
  if (db.replies) return;
  if (variant === "empty") {
    db.replies = [];
    return;
  }
  if (variant === "many") {
    // Forty-five replies that wait for a person: two full pages of 20 and a short third one.
    const base = SAMPLES.filter((s) => s.state === "HANDED_OVER");
    const many: Sample[] = Array.from({ length: 45 }, (_, i) => ({ ...base[i % base.length], n: 100 + i, arrivedMinutesAgo: 30 + i * 17, answer: undefined }));
    db.replies = build(db, many);
    return;
  }
  addAnswerDrafts(db);
  if (variant === "quiet") {
    // Nothing waits: the replies that needed a person were dealt with.
    db.replies = build(db, SAMPLES.map((s) => (s.state === "HANDED_OVER" ? { ...s, state: "CLOSED" as const } : s)));
    return;
  }
  db.replies = build(db, SAMPLES);
}

export function seedReplies(db: MockDb, seed: string): void {
  if (db.replies) return; // React strict mode can run the mock setup twice
  seedLinkedin(db, "linkedin-people");
  addReplies(db, seed === "replies" ? "on" : seed.replace(/^replies-?/, "") || "on");
}
