/**
 * A free (or any other) AI service behind the same door as Claude. Owner request 2026-12-20: no budget for the Claude API, so the app must be able to use a free tier.
 *
 * Every AI file of the app builds a Claude-style request (`messages.create({ model, system, messages, max_tokens, output_config })`) and reads a Claude-style answer (`content[0].text`,
 * `stop_reason`). This file keeps that shape and talks to any service that offers the common "OpenAI-compatible" chat API (Groq, Google Gemini's compatibility endpoint, OpenRouter, Mistral,
 * a local Ollama ...), so none of the callers changes:
 *   request  -> POST {baseUrl}/chat/completions   (the JSON schema is sent in the instructions and as `response_format`)
 *   answer   -> a Claude-style message with one text block; `finish_reason: length` is `max_tokens`, `content_filter` is `refusal`
 * Nothing here trusts the model: callers still parse the JSON, validate it with Zod and verify every quote in code. A weaker model fails those checks more often; that is a quality limit, not a
 * safety one.
 *
 * Rules: the key is passed in and never logged; an error carries the HTTP status only (never the body, which can echo the prompt); a 429 or 5xx is retried with a wait (free tiers rate-limit);
 * a plain-http address is refused unless it is this computer (the key would travel in the clear). Pure of globals: `fetch` and `sleep` are injectable for tests.
 */
import type Anthropic from "@anthropic-ai/sdk";

/** What the callers need from a client (the same shape as the SDK's `messages.create`). */
export interface CompatMessagesClient {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> };
}

export interface CompatConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** "object" (default): ask for any JSON object and put the schema in the instructions (works on every service). "schema": also send the schema as `response_format` (strict services). "none": send no `response_format` at all, only the instructions (services that reject the field, such as some NVIDIA NIM models). */
  jsonMode?: "object" | "schema" | "none";
  timeoutMs?: number;
  maxRetries?: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

/** Thrown for a failed call. The message is the status only: the response body may repeat the prompt. */
export class CompatHttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
    this.name = "CompatHttpError";
  }
}

const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_RETRIES = 3;
const MAX_WAIT_MS = 30_000;
const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

/** True for https, and for http only when the service runs on this computer. */
export function isSafeBaseUrl(value: string): boolean {
  try {
    const u = new URL(value);
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/**
 * The settings of the free service from the environment, or null when none is set up (then Claude is used). `AI_COMPAT_BASE_URL` and `AI_COMPAT_MODEL` switch it on;
 * the key is `AI_COMPAT_API_KEY`, or the key the caller already holds (ANTHROPIC_API_KEY) when that one is not set. Throws on an unsafe address so the key is never sent in the clear.
 */
export function compatConfigFromEnv(env: Record<string, string | undefined>, fallbackKey?: string): CompatConfig | null {
  const baseUrl = env.AI_COMPAT_BASE_URL?.trim();
  const model = env.AI_COMPAT_MODEL?.trim();
  if (!baseUrl || !model) return null;
  if (!isSafeBaseUrl(baseUrl)) throw new Error("AI_COMPAT_BASE_URL must be an https address (http only for this computer)");
  const apiKey = env.AI_COMPAT_API_KEY?.trim() || fallbackKey?.trim() || "";
  if (!apiKey && !/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(baseUrl)) throw new Error("AI_COMPAT_API_KEY is required for AI_COMPAT_BASE_URL");
  return { baseUrl, model, apiKey, jsonMode: ((m) => (m === "schema" || m === "none" ? m : "object"))(env.AI_COMPAT_JSON_MODE?.trim().toLowerCase()) };
}

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (b && typeof b === "object" && "text" in b && typeof (b as { text: unknown }).text === "string" ? (b as { text: string }).text : "")).join("");
  return "";
};

/** Models like to wrap JSON in a code fence; callers parse the text as JSON, so the fence is taken off. */
const unfence = (text: string): string => text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();

const retryAfterMs = (res: Response, attempt: number): number => {
  const header = Number(res.headers.get("retry-after"));
  const wait = Number.isFinite(header) && header > 0 ? header * 1000 : 1000 * 2 ** attempt;
  return Math.min(wait, MAX_WAIT_MS);
};

export function createOpenAiCompatClient(cfg: CompatConfig): CompatMessagesClient {
  const doFetch = cfg.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const sleep = cfg.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const endpoint = `${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const retries = cfg.maxRetries ?? DEFAULT_RETRIES;

  return {
    messages: {
      async create(params) {
        const schema = (params as { output_config?: { format?: { schema?: unknown } } }).output_config?.format?.schema;
        const instructions = [textOf(params.system), schema ? `Answer with ONE JSON object and nothing else (no prose, no code fence). It must match this JSON Schema:\n${JSON.stringify(schema)}` : ""]
          .filter(Boolean)
          .join("\n\n");
        const body: Record<string, unknown> = {
          model: cfg.model,
          max_tokens: params.max_tokens,
          temperature: 0.2,
          messages: [
            ...(instructions ? [{ role: "system", content: instructions }] : []),
            ...params.messages.map((m) => ({ role: m.role, content: textOf(m.content) })),
          ],
        };
        if (schema && cfg.jsonMode !== "none") {
          body.response_format = cfg.jsonMode === "schema" ? { type: "json_schema", json_schema: { name: "answer", schema, strict: false } } : { type: "json_object" };
        }

        for (let attempt = 0; ; attempt++) {
          let res: Response;
          try {
            res = await doFetch(endpoint, {
              method: "POST",
              headers: { "content-type": "application/json", ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}) },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS),
            });
          } catch (e) {
            if (attempt < retries) {
              await sleep(Math.min(1000 * 2 ** attempt, MAX_WAIT_MS));
              continue;
            }
            const err = new Error("request failed");
            err.name = (e as Error)?.name === "TimeoutError" ? "TimeoutError" : "FetchError";
            throw err;
          }
          if (res.ok) {
            const json = (await res.json().catch(() => null)) as { choices?: { message?: { content?: unknown }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } } | null;
            const choice = json?.choices?.[0];
            const text = unfence(textOf(choice?.message?.content));
            const finish = choice?.finish_reason;
            return {
              id: "compat",
              type: "message",
              role: "assistant",
              model: cfg.model,
              content: text ? [{ type: "text", text, citations: null }] : [],
              stop_reason: finish === "length" ? "max_tokens" : finish === "content_filter" ? "refusal" : "end_turn",
              stop_sequence: null,
              usage: { input_tokens: json?.usage?.prompt_tokens ?? 0, output_tokens: json?.usage?.completion_tokens ?? 0 },
            } as unknown as Anthropic.Message;
          }
          if (RETRYABLE.has(res.status) && attempt < retries) {
            await sleep(retryAfterMs(res, attempt));
            continue;
          }
          throw new CompatHttpError(res.status);
        }
      },
    },
  };
}
