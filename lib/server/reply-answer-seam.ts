/**
 * CR-018 phase F4: the AI half of answering a reply, chosen from environment variables exactly like the follow-up writer (draft-ai.ts) and the reply reader (reply-classify-seam.ts):
 *
 *  - AI_PROVIDER=claude-code  DEVELOPMENT ONLY. The AI step is a task in the local file queue (.dev-ai/, kind "reply_answer"); Claude Code answers when asked. The task holds the reply text, so it is
 *                             removed from the task file the moment the answer is read (`forgetTaskText`).
 *  - AI_PROVIDER=mock         development and tests only (lib/ai/reply-answer-mock.ts, deterministic).
 *  - AI_PROVIDER=anthropic    PRODUCTION. Needs ANTHROPIC_API_KEY (paid use only after the owner's approval). No retry loop, a time limit, no tools.
 *  - anything else            not set up: the answer is "none", and the reply is handed to a person after the allowed tries (AI_UNSURE). We never invent an answer when the AI is not set up.
 *
 * `askReplyAnswer({reply_id, job, ctx})` asks ONCE and returns `{kind: "answer", answer}` (the strict shape, or null for ANY failure: a provider error, a refusal, a cut-off, a wrong shape, a time out, an AI that
 * is not set up) or `{kind: "pending"}` (the development queue took the task; the same call later reads its answer). It writes nothing to the database, logs nothing and holds no text after it returns.
 * Whether the text may be used is decided by the answer rules (lib/domain/answer-rules.ts) and the reply gate, never here. Privacy: the reply text leaves the server only to the AI provider named above.
 */
import { createHash } from "node:crypto";
import { AiTaskPending } from "@/lib/ai/icp";
import { buildReplyAnswerTaskFields, type ReplyAnswerJob } from "@/lib/ai/prompts-reply-answer";
import { createAnthropicReplyAnswerGenerator, generateReplyAnswer, parseReplyAnswer, REPLY_ANSWER_TIMEOUT_MS, type ReplyAnswerGenerator } from "@/lib/ai/reply-answer";
import { createMockReplyAnswerGenerator } from "@/lib/ai/reply-answer-mock";
import type { AiReplyDraft } from "@/lib/contracts";
import { detectInjection } from "@/lib/research/injection";
import { createTask, DevQueueDisabledError, forgetTaskText, queueRoot, readResult, readTask, rejectResult, updateTask } from "./dev-ai-queue";
import { notFound } from "./errors";

/** The organization the ask is for: a development-queue task carries it, and a task of another organization is never read. */
export interface AskContext {
  org: { id: string };
}

export type AnswerAsk = { kind: "answer"; answer: AiReplyDraft | null } | { kind: "pending" };

/** What a test (or a caller that has its own provider) may put in place of the provider chosen by AI_PROVIDER. */
export interface ReplyAnswerAi {
  ask(a: { reply_id: string; job: ReplyAnswerJob; ctx: AskContext }): Promise<AnswerAsk>;
}

let override: ReplyAnswerAi | null = null;
/** Tests replace the AI half (no queue, no keys, no network). */
export function setReplyAnswerAi(a: ReplyAnswerAi | null): void {
  override = a;
}

/** The outer time limit of one ask (the Anthropic provider has its own, shorter one inside). */
let timeoutMs = REPLY_ANSWER_TIMEOUT_MS + 5_000;
/** Tests only: the outer time limit. `null` restores the default. */
export function setReplyAnswerTimeout(ms: number | null): void {
  timeoutMs = ms ?? REPLY_ANSWER_TIMEOUT_MS + 5_000;
}

/** The development-queue task id of a reply's answer: a fixed UUID derived from the reply's id, so the same reply always finds its own task. */
export function answerTaskId(replyId: string): string {
  const h = createHash("sha256").update(`reply_answer:${replyId}`, "utf8").digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const around = (generator: ReplyAnswerGenerator): ReplyAnswerAi => ({
  async ask({ job }) {
    return { kind: "answer", answer: await generateReplyAnswer(job, generator) };
  },
});

/** The development queue: the first ask writes a task and is pending; a later ask reads the answer Claude Code wrote, removes the reply text from the task and returns the answer. */
function queueAi(root: string): ReplyAnswerAi {
  return {
    async ask({ reply_id, job, ctx }) {
      const id = answerTaskId(reply_id);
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
        let answer: AiReplyDraft;
        try {
          answer = parseReplyAnswer(raw);
        } catch {
          rejectResult(root, id, "The answer did not match the expected shape.");
          return (readTask(root, id)?.attempts ?? 0) >= 2 ? { kind: "answer", answer: null } : { kind: "pending" };
        }
        forgetTaskText(root, id, "(reply text removed)");
        updateTask(root, id, { status: "done" });
        return { kind: "answer", answer };
      }
      createTask(root, { id, org_id: ctx.org.id, user_id: "automatic", website: "reply", domain: "reply", warnings: [], ...buildReplyAnswerTaskFields(job), input: { siteDomain: "reply", pages: [], today: new Date().toISOString().slice(0, 10) } });
      return { kind: "pending" };
    },
  };
}

/**
 * The AI half for the server's environment, or null when the AI is not set up. Development providers are refused in production unless STOOL_ALLOW_DEV_PROVIDERS=1, exactly like the persona scorer
 * and the reply reader.
 */
export function resolveReplyAnswerAi(env: Record<string, string | undefined> = process.env): ReplyAnswerAi | null {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const production = env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1";
  if (provider === "mock") return production ? null : around(createMockReplyAnswerGenerator());
  if (provider === "claude-code") {
    if (production) return null;
    try {
      return queueAi(queueRoot(env));
    } catch (e) {
      if (e instanceof DevQueueDisabledError) return null;
      throw e;
    }
  }
  if (provider === "anthropic" && env.ANTHROPIC_API_KEY) return around(createAnthropicReplyAnswerGenerator({ apiKey: env.ANTHROPIC_API_KEY }));
  return null;
}

/** Gives `work` the outer time limit: a provider that never answers is "no answer". The pending timer is cleared either way. */
function limited<T>(work: Promise<T>, ms: number): Promise<T | "timeout"> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve("timeout"), ms);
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

/** One ask. Never throws: any failure of the provider, and a time out, is "no answer". A reply that tries to instruct an AI is not sent to any provider and not written to the queue (a person reads it). */
export async function askReplyAnswer(a: { reply_id: string; job: ReplyAnswerJob; ctx: AskContext }, env: Record<string, string | undefined> = process.env): Promise<AnswerAsk> {
  if (detectInjection(a.job.reply_text).length > 0) return { kind: "answer", answer: null };
  let ai: ReplyAnswerAi | null;
  try {
    ai = resolveReplyAnswerAi(env);
  } catch {
    return { kind: "answer", answer: null };
  }
  if (ai === null) return { kind: "answer", answer: null };
  try {
    const result = await limited(ai.ask(a), timeoutMs);
    return result === "timeout" ? { kind: "answer", answer: null } : result;
  } catch (e) {
    if (e instanceof AiTaskPending) return { kind: "pending" };
    return { kind: "answer", answer: null };
  }
}
