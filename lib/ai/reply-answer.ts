/**
 * CR-018 phase F4: the AI half of answering a reply (contract: lib/contracts/replies.ts `AiReplyDraft`). One call per answer: the model reads ONE reply and returns `{text, uses_booking_link, answerable}`.
 *
 *   ReplyAnswerGenerator   any provider: `propose(job)` returns the RAW answer (a queue provider throws AiTaskPending instead; that class lives in lib/server)
 *   createAnthropicReplyAnswerGenerator({apiKey, client, timeoutMs})   the production provider: no tools, JSON schema from the contract, no retry loop, a time limit
 *   parseReplyAnswer(raw)  the strict shape check: an object of exactly the contract's shape (text 1 to 600 characters, two flags), else `AiError("SCHEMA_MISMATCH")`. Never repaired, never cut short.
 *   generateReplyAnswer(job, generator)   one ask, then the shape check
 *
 * The model proposes, code decides: whether the text may be used is decided by the answer rules A1 to A10 (lib/domain/answer-rules.ts) and then by the reply gate; `answerable: false` means "I cannot answer
 * this from the facts I was given" and hands the reply to a person. A reply that reads like an instruction to an AI is never sent to a provider (the service hands it over). Nothing here holds a reply text
 * after the call returns, and no error text repeats one: an error names its KIND only. Relative imports only (this folder also runs in Deno).
 */
import Anthropic from "@anthropic-ai/sdk";
import { AiReplyDraft } from "../contracts/replies";
import { AiError, type MessagesClientLike } from "./client";
import { buildReplyAnswerRequest, checkedReplyAnswerJob, type ReplyAnswerJob } from "./prompts-reply-answer";

export { ReplyAnswerInputError, ReplyAnswerJob } from "./prompts-reply-answer";

/** The longest the server waits for the model. An answer that is not written in time is a failed try (the service tries again on a later pass, a few times, then hands over). */
export const REPLY_ANSWER_TIMEOUT_MS = 30_000;

export interface ReplyAnswerGenerator {
  /** Returns the RAW answer so the shape check lives in one place (`parseReplyAnswer`). */
  propose(job: ReplyAnswerJob): Promise<unknown>;
}

const ANSWER_KEYS: readonly string[] = ["text", "uses_booking_link", "answerable"];

/** The strict shape check. Anything that is not exactly `{text, uses_booking_link, answerable}` of the contract is `AiError("SCHEMA_MISMATCH")`; the message names fields, never text. */
export function parseReplyAnswer(raw: unknown): AiReplyDraft {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new AiError("SCHEMA_MISMATCH", "The reply answer was not an object.");
  if (Object.keys(raw).some((k) => !ANSWER_KEYS.includes(k))) throw new AiError("SCHEMA_MISMATCH", "The reply answer had unexpected fields.");
  const parsed = AiReplyDraft.safeParse(raw);
  if (!parsed.success) {
    const where = [...new Set(parsed.error.issues.map((i) => i.path.map(String).join(".") || "answer"))].slice(0, 6).join(", ");
    throw new AiError("SCHEMA_MISMATCH", `The reply answer did not match the expected shape (check: ${where}).`);
  }
  return parsed.data;
}

/** Waits for `work`, or gives up after `ms` (the work keeps running; its answer is ignored). */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new AiError("PROVIDER_ERROR", "The reply answer timed out")), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export function createAnthropicReplyAnswerGenerator(opts: { apiKey?: string; client?: MessagesClientLike; timeoutMs?: number }): ReplyAnswerGenerator {
  const timeoutMs = opts.timeoutMs ?? REPLY_ANSWER_TIMEOUT_MS;
  // no retry inside the SDK either: one call per try
  const client: MessagesClientLike = opts.client ?? (new Anthropic({ apiKey: opts.apiKey, maxRetries: 0, timeout: timeoutMs }) as unknown as MessagesClientLike);
  return {
    async propose(job) {
      let msg: Anthropic.Message;
      try {
        msg = await withTimeout(client.messages.create(buildReplyAnswerRequest(job)), timeoutMs);
      } catch (e) {
        // The error name only: never headers, the key or any text of the request.
        throw new AiError("PROVIDER_ERROR", `Anthropic request failed: ${(e as Error)?.name ?? "error"}`);
      }
      if (msg.stop_reason === "refusal") throw new AiError("REFUSAL", "The model declined the request");
      if (msg.stop_reason === "max_tokens") throw new AiError("TRUNCATED", "The model output was cut off");
      const text = msg.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text;
      if (!text) throw new AiError("NO_OUTPUT", "The model returned no text");
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new AiError("INVALID_JSON", "The model output was not valid JSON");
      }
    },
  };
}

/**
 * Asks the generator for ONE answer and checks its shape. Throws `ReplyAnswerInputError` (the input breaks the contract), what the generator throws (`AiError` for provider problems, `AiTaskPending`
 * for the development queue), or `AiError("SCHEMA_MISMATCH")` for an answer with the wrong shape. It does NOT apply the answer rules and changes no state.
 */
export async function generateReplyAnswer(input: unknown, generator: ReplyAnswerGenerator): Promise<AiReplyDraft> {
  const job = checkedReplyAnswerJob(input);
  return parseReplyAnswer(await generator.propose(job));
}
