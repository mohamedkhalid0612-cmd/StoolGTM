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

/** Minimal SDK surface we use; lets tests inject a fake without a network. */
export interface MessagesClientLike {
  messages: { create(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> };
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
  const client: MessagesClientLike = opts.client ?? (new Anthropic({ apiKey: opts.apiKey, maxRetries: 2 }) as unknown as MessagesClientLike);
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
