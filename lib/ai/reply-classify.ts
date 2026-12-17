/**
 * CR-018 phase F3: the AI half of reading a reply (contract: lib/contracts/replies.ts). One call per reply: the model reads ONE reply text and returns `{class, hand_over, confident}`.
 *
 *   ReplyClassifier        any provider: `propose({text})` returns the RAW answer (a queue provider throws AiTaskPending instead; that class lives in lib/server)
 *   createAnthropicReplyClassifier({apiKey, client, timeoutMs})   the production provider: no tools, JSON schema from the contract, no retry loop, a time limit
 *   parseReplyClassification(raw)   the strict shape check: an object of exactly the contract's shape, or null. Never repaired.
 *   classifyReply(classifier, text) one ask; null for ANY failure (provider error, refusal, cut-off, not JSON, wrong shape, time out) and for a reply that tries to instruct an AI (it is not sent
 *                                   anywhere: a person reads it). The caller turns null into "hand over, AI unsure".
 *
 * The model proposes, code decides: the answer is only a proposal that `decideClass` (lib/domain/reply-rules.ts) checks, and the stop rules of the code win. Nothing here holds a reply text after
 * the call returns, and no error text repeats one: an error names its KIND only. Relative imports only (this folder also runs in Deno).
 */
import Anthropic from "@anthropic-ai/sdk";
import { AiReplyClassification } from "../contracts/replies";
import { detectInjection } from "../research/injection";
import { AiError, type MessagesClientLike } from "./client";
import { buildReplyClassifyRequest } from "./prompts-reply-classify";

/** The longest the server waits for the model. A reply that is not classified in time is handed to a person. */
export const REPLY_CLASSIFY_TIMEOUT_MS = 20_000;

export interface ReplyClassifier {
  /** Returns the RAW answer so the shape check lives in one place (`parseReplyClassification`). */
  propose(input: { text: string }): Promise<unknown>;
}

/** The strict shape check. Anything that is not exactly `{class, hand_over, confident}` of the contract is null. */
export function parseReplyClassification(raw: unknown): AiReplyClassification | null {
  const parsed = AiReplyClassification.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** Waits for `work`, or gives up after `ms` (the work keeps running; its answer is ignored). */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new AiError("PROVIDER_ERROR", "The reply classification timed out")), ms);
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

export function createAnthropicReplyClassifier(opts: { apiKey?: string; client?: MessagesClientLike; timeoutMs?: number }): ReplyClassifier {
  const timeoutMs = opts.timeoutMs ?? REPLY_CLASSIFY_TIMEOUT_MS;
  // no retry inside the SDK either: one call per reply
  const client: MessagesClientLike = opts.client ?? (new Anthropic({ apiKey: opts.apiKey, maxRetries: 0, timeout: timeoutMs }) as unknown as MessagesClientLike);
  return {
    async propose(input) {
      let msg: Anthropic.Message;
      try {
        msg = await withTimeout(client.messages.create(buildReplyClassifyRequest(input.text)), timeoutMs);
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
 * Asks the classifier once. Returns the checked answer or null; never throws except for a queue provider's AiTaskPending, which the caller handles (`rethrow` lets it through).
 * A reply that looks like an instruction to an AI is not sent to any provider: null, so a person reads it.
 */
export async function classifyReply(classifier: ReplyClassifier, text: string, rethrow: (e: unknown) => boolean = () => false): Promise<AiReplyClassification | null> {
  if (detectInjection(text).length > 0) return null;
  try {
    return parseReplyClassification(await classifier.propose({ text }));
  } catch (e) {
    if (rethrow(e)) throw e;
    return null;
  }
}
