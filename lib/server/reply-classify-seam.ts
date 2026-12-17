/**
 * CR-018 phase F3: the AI half of reading a reply, chosen from environment variables exactly like persona scoring (persona-ai.ts) and drafts (draft-ai.ts):
 *
 *  - AI_PROVIDER=claude-code  DEVELOPMENT ONLY. The AI step is a task in the local file queue (.dev-ai/, kind "reply_classify"); Claude Code answers when asked. The task holds the reply text, so it is
 *                             removed from the task file the moment the answer is read (`forgetTaskText`).
 *  - AI_PROVIDER=mock         development and tests only (the keyword mock of lib/ai/reply-classify-mock.ts).
 *  - AI_PROVIDER=anthropic    PRODUCTION. Needs ANTHROPIC_API_KEY (paid use only after the owner's approval). No retry loop, a time limit, no tools.
 *  - anything else            not set up: the answer is "none", and the reply is handed to a person (AI_UNSURE). We never invent a class when the AI is not set up.
 *
 * `askReplyClassifier({id, text}, ctx)` asks ONCE and returns `{kind: "answer", answer}` (the strict shape or null for any failure, a time out or a reply that tries to instruct an AI) or
 * `{kind: "pending"}` (the development queue took the task; the same call later reads its answer). It writes nothing to the database, logs nothing and holds no text after it returns. The class
 * is decided by `decideClass` (lib/domain/reply-rules.ts), where the code's stop rules win. Privacy: the reply text leaves the server only to the AI provider named above.
 */
import { createHash } from "node:crypto";
import type { AiReplyClassification } from "@/lib/contracts";
import { AiTaskPending } from "@/lib/ai/icp";
import { buildReplyClassifyTaskFields } from "@/lib/ai/prompts-reply-classify";
import { classifyReply, createAnthropicReplyClassifier, parseReplyClassification, type ReplyClassifier } from "@/lib/ai/reply-classify";
import { createMockReplyClassifier } from "@/lib/ai/reply-classify-mock";
import { detectInjection } from "@/lib/research/injection";
import { createTask, DevQueueDisabledError, forgetTaskText, queueRoot, readResult, readTask, rejectResult, updateTask } from "./dev-ai-queue";
import { notFound } from "./errors";

/** The organization the ask is for: a development-queue task carries it, and a task of another organization is never read. */
export interface ReplyAskContext {
  org: { id: string };
}

export type ReplyAsk = { kind: "answer"; answer: AiReplyClassification | null } | { kind: "pending" };

/** What a test (or a caller that has its own provider) may put in place of the provider chosen by AI_PROVIDER. */
export interface ReplyAi {
  ask(reply: { id: string; text: string }, ctx: ReplyAskContext): Promise<ReplyAsk>;
}

let override: ReplyAi | null = null;
/** Tests replace the AI half (no queue, no keys, no network). */
export function setReplyAi(a: ReplyAi | null): void {
  override = a;
}

/** The development-queue task id of a reply: a fixed UUID derived from the reply's id, so the same reply always finds its own task. */
export function replyTaskId(replyId: string): string {
  const h = createHash("sha256").update(`reply_classify:${replyId}`, "utf8").digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const around = (classifier: ReplyClassifier): ReplyAi => ({
  async ask(reply) {
    return { kind: "answer", answer: await classifyReply(classifier, reply.text) };
  },
});

/** The development queue: the first ask writes a task and is pending; a later ask reads the answer Claude Code wrote, removes the reply text from the task and returns the answer. */
function queueAi(root: string): ReplyAi {
  return {
    async ask(reply, ctx) {
      if (detectInjection(reply.text).length > 0) return { kind: "answer", answer: null }; // never written to the queue: a person reads it
      const id = replyTaskId(reply.id);
      const task = readTask(root, id);
      if (task && task.org_id !== ctx.org.id) throw notFound(); // another organization's task is never read (the caller turns this into "no answer")
      if (task) {
        let raw: unknown | null;
        try {
          raw = readResult(root, id);
        } catch {
          rejectResult(root, id, "The answer file is not valid JSON.");
          return { kind: "pending" };
        }
        if (raw === null) return { kind: "pending" };
        const answer = parseReplyClassification(raw);
        if (answer === null) {
          rejectResult(root, id, "The answer did not match the expected shape.");
          return (readTask(root, id)?.attempts ?? 0) >= 2 ? { kind: "answer", answer: null } : { kind: "pending" };
        }
        forgetTaskText(root, id, "(reply text removed)");
        updateTask(root, id, { status: "done" });
        return { kind: "answer", answer };
      }
      createTask(root, { id, org_id: ctx.org.id, user_id: "automatic", website: "reply", domain: "reply", warnings: [], ...buildReplyClassifyTaskFields(reply.text), input: { siteDomain: "reply", pages: [], today: new Date().toISOString().slice(0, 10) } });
      return { kind: "pending" };
    },
  };
}

/**
 * The AI half for the server's environment, or null when the AI is not set up (the reply is then handed to a person). Development providers are refused in production unless
 * STOOL_ALLOW_DEV_PROVIDERS=1, exactly like the persona scorer.
 */
export function resolveReplyAi(env: Record<string, string | undefined> = process.env): ReplyAi | null {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const production = env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1";
  if (provider === "mock") return production ? null : around(createMockReplyClassifier());
  if (provider === "claude-code") {
    if (production) return null;
    try {
      return queueAi(queueRoot(env));
    } catch (e) {
      if (e instanceof DevQueueDisabledError) return null;
      throw e;
    }
  }
  if (provider === "anthropic" && env.ANTHROPIC_API_KEY) return around(createAnthropicReplyClassifier({ apiKey: env.ANTHROPIC_API_KEY }));
  return null;
}

/** One ask. Never throws: any failure of the provider is "no answer". */
export async function askReplyClassifier(reply: { id: string; text: string }, ctx: ReplyAskContext, env: Record<string, string | undefined> = process.env): Promise<ReplyAsk> {
  let ai: ReplyAi | null;
  try {
    ai = resolveReplyAi(env);
  } catch {
    return { kind: "answer", answer: null };
  }
  if (ai === null) return { kind: "answer", answer: null };
  try {
    return await ai.ask(reply, ctx);
  } catch (e) {
    if (e instanceof AiTaskPending) return { kind: "pending" };
    return { kind: "answer", answer: null };
  }
}
