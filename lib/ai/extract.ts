/**
 * Extraction for one page: injection scan (code) -> Claude proposal (validated) -> code-side verification.
 * Provider is chosen by AI_PROVIDER (`mock` default). Schema failure: one retry, then ExtractionError("SCHEMA_FAILED")
 * which the pipeline maps to NEEDS_RESOLUTION (integration.md).
 */
import { ExtractionProposal, type Finding } from "../contracts/research";
import { detectInjection, type ResearchWarning } from "../research/injection";
import { verifyExtraction } from "../research/verify";
import { AiError, createAnthropicExtractor, type Extractor } from "./client";
import { createMockExtractor, FIXTURE_PROPOSALS } from "./mock";

export type AiProvider = "mock" | "anthropic";

export function resolveProvider(env: Record<string, string | undefined>): AiProvider {
  const p = (env.AI_PROVIDER ?? "mock").trim().toLowerCase();
  if (p === "mock" || p === "anthropic") return p;
  throw new Error(`Unknown AI_PROVIDER "${p}" (expected mock or anthropic)`);
}

/** Env is injected (Deno and Node differ). `anthropic` needs ANTHROPIC_API_KEY. */
export function createExtractor(env: Record<string, string | undefined>): Extractor {
  if (resolveProvider(env) === "mock") return createMockExtractor(FIXTURE_PROPOSALS as Record<string, never>);
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is required when AI_PROVIDER=anthropic");
  return createAnthropicExtractor({ apiKey });
}

export class ExtractionError extends Error {
  constructor(
    readonly code: "SCHEMA_FAILED" | "AI_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "ExtractionError";
  }
}

export interface ExtractPageInput {
  extractor: Extractor;
  page: { url: string; markdown: string; retrievedAt: string };
  company: { name: string };
  icp: { criteria: readonly string[]; freshness_months: number };
  now: Date;
  newId?: () => string;
}

export interface ExtractPageResult {
  findings: Finding[];
  warnings: ResearchWarning[];
}

export async function extractPage(i: ExtractPageInput): Promise<ExtractPageResult> {
  const warnings: ResearchWarning[] = [];
  const codeHits = detectInjection(i.page.markdown);

  const promptInput = {
    pageUrl: i.page.url,
    pageText: i.page.markdown,
    companyName: i.company.name,
    criteria: i.icp.criteria,
    today: i.now.toISOString().slice(0, 10),
  };

  let proposal: ExtractionProposal | null = null;
  for (let attempt = 0; attempt < 2 && !proposal; attempt++) {
    let raw: unknown;
    try {
      raw = await i.extractor.extract(promptInput);
    } catch (e) {
      if (e instanceof AiError && (e.code === "INVALID_JSON" || e.code === "NO_OUTPUT")) continue; // same as a schema failure
      throw new ExtractionError("AI_UNAVAILABLE", e instanceof AiError ? `${e.code}: ${e.message}` : "AI request failed");
    }
    const parsed = ExtractionProposal.safeParse(raw);
    if (parsed.success) proposal = parsed.data;
  }
  if (!proposal) throw new ExtractionError("SCHEMA_FAILED", "Model output did not match the extraction schema after one retry");

  if (codeHits.length > 0 || proposal.injection_suspected) warnings.push({ code: "INJECTION_TEXT_DETECTED", url: i.page.url });

  const findings = verifyExtraction(proposal, {
    pageText: i.page.markdown,
    sourceUrl: i.page.url,
    retrievedAt: i.page.retrievedAt,
    now: i.now,
    freshnessMonths: i.icp.freshness_months,
    newId: i.newId,
  });
  return { findings, warnings };
}
