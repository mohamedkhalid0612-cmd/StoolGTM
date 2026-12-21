/**
 * Anthropic SDK wrapper (PRD §7.6, integration.md "Anthropic Claude API"). The only file that talks to the SDK.
 *  - model `claude-opus-5-5`, effort `low` for extraction (set explicitly: this model defaults to medium);
 *  - the request carries NO tool definitions and no tool choice: the model can only return JSON (PRD §7.7);
 *  - structured output via `output_config.format` (JSON schema generated from the contract Zod schema), then
 *    validated again with Zod; code, not the model, decides what is verified;
 *  - a refusal or an unusable answer raises AiError; callers treat a schema failure like a validator failure (one retry, then NEEDS_RESOLUTION).
 * The API key is passed in by the caller (never read from process.env here: Deno has no process) and never logged.
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { ExtractionProposal } from "../contracts/research";
import { compatConfigFromEnv, createOpenAiCompatClient } from "./openai-compat";
import { EXTRACTION_SYSTEM_PROMPT, buildExtractionUserMessage, type ExtractionPromptInput } from "./prompts";

export const AI_MODEL = "claude-opus-5-5";
export const EXTRACTION_EFFORT = "low" as const;
export const EXTRACTION_MAX_TOKENS = 4000;

export class AiError extends Error {
  constructor(
    readonly code: "REFUSAL" | "TRUNCATED" | "NO_OUTPUT" | "INVALID_JSON" | "SCHEMA_MISMATCH" | "PROVIDER_ERROR",
    message: string,
  ) {
    super(message);
    this.name = "AiError";
  }
}

/** What extract.ts needs from any provider. Returns RAW (unvalidated) output so validation lives in one place. */
export interface Extractor {
  extract(input: ExtractionPromptInput): Promise<unknown>;
}

/** Everything the model may see about a company's pages in ONE request (development queue, kickoff decision 3). */
export interface BatchExtractionRequest {
  companyName: string;
  criteria: readonly string[];
  /** YYYY-MM-DD */
  today: string;
  pages: { pageUrl: string; pageText: string }[];
  /** Labels for the development task file only (never sent to a model). */
  meta?: { orgId: string; runId: string; domain: string };
}

export interface BatchExtractionControl {
  /** Checked while the extractor waits; true stops the wait (the run was cancelled). */
  isCancelled?: () => boolean | Promise<boolean>;
  /** Called once when the extractor starts waiting for an answer from a person or Claude Code (the run log shows `awaiting_ai`). */
  onAwaiting?: () => void;
}

/**
 * One request for all pages of a run. Returns RAW answers keyed by page URL (a page missing from the answer had nothing to extract).
 * Nothing here is trusted: the pipeline validates every answer and verifies every quote against the page text in code.
 * Throws ExtractionError("CANCELLED" | "AI_UNAVAILABLE" | "SCHEMA_FAILED").
 */
export interface BatchExtractor {
  extractBatch(req: BatchExtractionRequest, ctl?: BatchExtractionControl): Promise<Record<string, unknown>>;
}

/** Minimal SDK surface we use; lets tests inject a fake without a network. */
export interface MessagesClientLike {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> };
}

/**
 * The one place that decides who answers: a free OpenAI-compatible service when AI_COMPAT_BASE_URL and AI_COMPAT_MODEL are set (owner request 2026-12-20: no budget for the Claude API),
 * otherwise Claude. The environment is read here only when the runtime has one (Node); the Supabase Edge Function (Deno) has none and always gets Claude, as before.
 */
export function createMessagesClient(opts: { apiKey?: string; maxRetries?: number; timeout?: number }): MessagesClientLike {
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  const compat = env ? compatConfigFromEnv(env, opts.apiKey) : null;
  if (compat) return createOpenAiCompatClient({ ...compat, ...(opts.timeout ? { timeoutMs: opts.timeout } : {}), maxRetries: opts.maxRetries === 0 ? 0 : 3 }) as unknown as MessagesClientLike;
  return new Anthropic({ apiKey: opts.apiKey, maxRetries: opts.maxRetries ?? 2, ...(opts.timeout ? { timeout: opts.timeout } : {}) }) as unknown as MessagesClientLike;
}

/** JSON schema for the structured output, generated from the contract schema. */
export function extractionJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(ExtractionProposal, { io: "input" }) as Record<string, unknown>;
}

export function buildExtractionRequest(input: ExtractionPromptInput): Anthropic.MessageCreateParamsNonStreaming {
  return {
    model: AI_MODEL,
    max_tokens: EXTRACTION_MAX_TOKENS,
    system: EXTRACTION_SYSTEM_PROMPT,
    messages: [{ role: "user", content: buildExtractionUserMessage(input) }],
    output_config: { effort: EXTRACTION_EFFORT, format: { type: "json_schema", schema: extractionJsonSchema() } },
  };
}

export function createAnthropicExtractor(opts: { apiKey?: string; client?: MessagesClientLike }): Extractor {
  const client: MessagesClientLike = opts.client ?? createMessagesClient({ apiKey: opts.apiKey, maxRetries: 2 });
  return {
    async extract(input) {
      let msg: Anthropic.Message;
      try {
        msg = await client.messages.create(buildExtractionRequest(input));
      } catch (e) {
        // Message only; never include request headers or the key.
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
