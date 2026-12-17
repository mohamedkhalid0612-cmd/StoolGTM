/**
 * CR-018 phase F3: the mock reply classifier, for offline tests and for `AI_PROVIDER=mock` development. No network, no paid API call, no randomness: the same text gives the same answer. It
 * answers with the SAME shape the model does (`{class, hand_over, confident}`) and passes the contract's `AiReplyClassification`. Nothing here is used unless `AI_PROVIDER=mock` is set on
 * purpose (a production build refuses it). It holds no personal data and keeps no text.
 *
 * THE RULES (first match wins, on the lower-case text):
 *   1. a booking or confirmation  -> MEETING_CONFIRMED
 *   2. "not interested", "no thanks", "already have", "not a fit"  -> NOT_INTERESTED
 *   3. "not now", "maybe later", "next quarter", "busy", "get back to you"  -> NOT_NOW
 *   4. "interested", "sounds good", "tell me more", "let's talk", "send details"  -> INTERESTED
 *   5. a question mark, or "how", "what", "when", "can you", "does it"  -> QUESTION
 *   6. an out-of-office, "wrong person", "forwarded"  -> OTHER, confident
 *   7. anything else  -> OTHER, not confident (so a person reads it)
 * The mock never adds a hand-over reason: the code's rules add theirs (lib/domain/reply-rules.ts).
 */
import type { AiReplyClassification, ReplyClass } from "../contracts/replies";
import type { ReplyClassifier } from "./reply-classify";

const has = (text: string, words: readonly string[]): boolean => words.some((w) => text.includes(w));

export function mockClassify(text: string): AiReplyClassification {
  const t = text.toLowerCase();
  const answer = (cls: ReplyClass, confident = true): AiReplyClassification => ({ class: cls, hand_over: [], confident });
  if (has(t, ["booked", "scheduled for", "calendar invite", "see you then", "confirmed for", "looking forward to our call"])) return answer("MEETING_CONFIRMED");
  if (has(t, ["not interested", "no thanks", "no thank you", "already have", "not a fit", "we are good", "no need"])) return answer("NOT_INTERESTED");
  if (has(t, ["not now", "maybe later", "next quarter", "next year", "busy", "get back to you", "after the holidays", "in spring"])) return answer("NOT_NOW");
  if (has(t, ["interested", "sounds good", "sounds great", "tell me more", "let's talk", "lets talk", "send details", "send me the details", "more info"])) return answer("INTERESTED");
  if (t.includes("?") || /\b(?:how|what|when|where|why|can you|could you|does it|do you)\b/.test(t)) return answer("QUESTION");
  if (has(t, ["out of office", "out-of-office", "wrong person", "not the right person", "forwarded", "forwarding"])) return answer("OTHER");
  return answer("OTHER", false);
}

export function createMockReplyClassifier(): ReplyClassifier {
  return { propose: async (input) => mockClassify(input.text) };
}
