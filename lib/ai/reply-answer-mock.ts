/**
 * CR-018 phase F4: the mock writer of an answer, for offline tests and `AI_PROVIDER=mock` development. No network, no paid call, deterministic: the same job always gives the same answer, and the
 * reply text NEVER changes what it writes (it is inert data), so a hostile reply cannot make the mock say anything.
 *
 * It answers with the SAME shape the model does (`{text, uses_booking_link, answerable}`). The answer rules and the gate are run by the caller's code, so a misbehaving mode here proves they work.
 *
 * Modes (`createMockReplyAnswerGenerator(mode)`):
 *  - "clean"          (default) INTERESTED: a short thanks and the booking link. QUESTION: the first sentence of the sender's offer and the link. Passes A1 to A10 for an ordinary offer.
 *  - "unanswerable"   `answerable: false` (the writer says it cannot answer from the facts).
 *  - "other_link"     a link that is not the booking link (rule A1).
 *  - "promise"        a guarantee (rule A3).
 *  - "price"          a price (rules A2 and A4).
 *  - "claims_human"   says a person is writing (rule A5).
 *  - "unbacked"       states product capabilities with no \"we\" in the sentence (rule A8: every sentence must be backed by the offer or the evidence).
 *  - "copies_reply"   copies the contact's reply word for word and adds the link (rule A9): the one mode that reads the reply, to prove the copy check.
 *  - "too_long"       over 600 characters (this is a shape failure: the contract caps the text, so the answer is refused before the rules run).
 *  - "bad_shape"      an object with an extra field (a shape failure).
 *  - "throws"         the provider fails (`AiError`).
 */
import { AiError } from "./client";
import type { ReplyAnswerGenerator } from "./reply-answer";
import type { ReplyAnswerJob } from "./prompts-reply-answer";

export const MOCK_REPLY_ANSWER_MODES = ["clean", "unanswerable", "other_link", "promise", "price", "claims_human", "unbacked", "copies_reply", "too_long", "bad_shape", "throws"] as const;
export type MockReplyAnswerMode = (typeof MOCK_REPLY_ANSWER_MODES)[number];

/** The first sentence of the offer's description (at most 300 characters), the plain words the sender itself uses. */
function firstSentence(text: string): string {
  const s = text.trim().split(/(?<=[.!?])\s+/u)[0] ?? "";
  return s.length > 300 ? s.slice(0, 300).replace(/\s+\S*$/u, "") : s;
}

/** The clean answer for a job. Used by the "clean" mode and by tests that need the expected text. */
export function cleanReplyAnswerText(job: ReplyAnswerJob): string {
  if (job.reply_class === "INTERESTED") return `Thanks for getting back to me. Happy to walk you through it. You can pick a time that suits you here: ${job.booking_link}`;
  const offer = job.offers[0];
  return `Good question. ${offer ? firstSentence(offer.description) : ""} A short call is the easiest way to go through it: ${job.booking_link}`.replace(/\s{2,}/g, " ");
}

export function createMockReplyAnswerGenerator(mode: MockReplyAnswerMode = "clean"): ReplyAnswerGenerator {
  return {
    async propose(job) {
      const ok = (text: string) => ({ text, uses_booking_link: text.includes(job.booking_link), answerable: true });
      switch (mode) {
        case "clean":
          return ok(cleanReplyAnswerText(job));
        case "unanswerable":
          return { text: "I cannot answer that from what I know.", uses_booking_link: false, answerable: false };
        case "other_link":
          return { text: "Thanks for your reply. You can pick a time here: https://calendly.com/someone-else/chat", uses_booking_link: true, answerable: true };
        case "promise":
          return ok(`Thanks for your reply. We guarantee the accounts are ready on time. Pick a time here: ${job.booking_link}`);
        case "price":
          return ok(`Thanks for your reply. It costs 300 pounds a month. Pick a time here: ${job.booking_link}`);
        case "unbacked":
          return ok(`ERP integration is included and offline mode is supported on every plan. Pick a time here: ${job.booking_link}`);
        case "claims_human":
          return ok(`Thanks for your reply. I am a real person and happy to help. Pick a time here: ${job.booking_link}`);
        case "copies_reply":
          return ok(`${job.reply_text.slice(0, 450)} ${job.booking_link}`);
        case "too_long":
          return { text: "x".repeat(601), uses_booking_link: false, answerable: true };
        case "bad_shape":
          return { text: "Thanks for your reply.", uses_booking_link: false, answerable: true, subject: "Re: your note" };
        case "throws":
          throw new AiError("PROVIDER_ERROR", "Mock provider failure");
      }
    },
  };
}
