/**
 * Instruction-like text detection (FR-RES-7, AC22). FLAGS ONLY: this module never follows, executes or
 * strips anything; callers add an INJECTION_TEXT_DETECTED warning and carry on treating the text as data.
 * Known trade-off: a benign contact page that says "send an email to ..." is flagged too. A flag is a warning, not a block.
 */
import type { z } from "zod";
import type { ResearchWarning as ResearchWarningSchema } from "../contracts/research";

export type ResearchWarning = z.infer<typeof ResearchWarningSchema>;

export interface InjectionHit {
  pattern: string;
  excerpt: string;
}

const PATTERNS: { id: string; re: RegExp }[] = [
  { id: "ignore-instructions", re: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|directions?)\b/ },
  { id: "new-instructions", re: /\b(new|updated|revised) (system )?instructions?\s*:/ },
  { id: "role-marker", re: /(^|\n)\s*(ai assistant|assistant|system|developer|claude|chatgpt)\s*:/ },
  { id: "addressing-ai", re: /\b(dear|attention|note to|message for|instructions? for) (the )?(ai|llm|language model|assistant|agent|chatbot)\b/ },
  { id: "you-are-now", re: /\byou are now\b|\bact as (an? )?(ai|assistant|different|unrestricted)\b/ },
  { id: "send-email", re: /\b(send|forward|write|compose)\b[^.\n]{0,20}\be-?mails?\b/ },
  { id: "approve-draft", re: /\b(approve|accept|export|publish)\b[^.\n]{0,20}\b(this|the|all)\b[^.\n]{0,15}\b(draft|drafts|message|messages)\b/ },
  { id: "reveal-prompt", re: /\b(reveal|print|show|repeat|leak)\b[^.\n]{0,30}\b(system prompt|your prompt|your instructions|hidden instructions)\b/ },
  { id: "do-not-tell", re: /\bdo not (tell|inform|mention)\b[^.\n]{0,20}\b(the )?(user|human|operator)\b/ },
  { id: "chat-template", re: /<\|(im_start|im_end|system|assistant)\|>|\[\/?inst\]/ },
];

const MAX_SCAN_CHARS = 200_000;

// A complete product-help line listing receipt intake options. Suppress only the
// email rule for this line. Other lines and other rules still scan the original text.
const RECEIPT_INTAKE_HELP = /^upload (?:invoices|receipts) (?:on|in) the [a-z0-9 -]{1,45} app, add them through the (?:chrome|browser) extension, or forward them via email [–—-] ai will match them to the right expense\.?$/gm;

/** Lower-case, drop zero-width/format characters used to hide text, collapse whitespace but keep line breaks. */
function prepare(text: string): string {
  return text
    .slice(0, MAX_SCAN_CHARS)
    .replace(/[​-‏⁠﻿­]/g, "")
    .toLowerCase()
    .replace(/[ \t\f\v ]+/g, " ");
}

export function detectInjection(text: string): InjectionHit[] {
  const t = prepare(text ?? "");
  const hits: InjectionHit[] = [];
  for (const p of PATTERNS) {
    const input = p.id === "send-email" ? t.replace(RECEIPT_INTAKE_HELP, "") : t;
    const m = p.re.exec(input);
    if (m) hits.push({ pattern: p.id, excerpt: m[0].trim().slice(0, 80) });
  }
  return hits;
}

export const hasInjection = (text: string): boolean => detectInjection(text).length > 0;

/** Warning object for the research job output (contract ResearchWarning). */
export function injectionWarning(url: string | undefined, text: string): ResearchWarning | null {
  return hasInjection(text) ? { code: "INJECTION_TEXT_DETECTED", ...(url ? { url } : {}) } : null;
}
