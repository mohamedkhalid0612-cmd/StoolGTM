/**
 * Extraction for one page: injection scan (code) -> Claude proposal (validated) -> code-side verification.
 * Provider is chosen by AI_PROVIDER (`mock` default). Schema failure: one retry, then ExtractionError("SCHEMA_FAILED")
 * which the pipeline maps to NEEDS_RESOLUTION (integration.md).
 */
import { ExtractionProposal, Finding } from "../contracts/research";
import { detectInjection, type ResearchWarning } from "../research/injection";
import { verifyExtraction } from "../research/verify";
import { AiError, createAnthropicExtractor, type Extractor } from "./client";
import { createMockExtractor, EMPTY_PROPOSAL, FIXTURE_PROPOSALS } from "./mock";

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
    readonly code: "SCHEMA_FAILED" | "AI_UNAVAILABLE" | "CANCELLED",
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
  return verifyProposal(i, proposal);
}

type VerifyPageInput = Pick<ExtractPageInput, "page" | "icp" | "now" | "newId">;

/** Code-side checks shared by every provider: injection flag, then every quote must be on the page (else AI_HYPOTHESIS), staleness. */
function verifyProposal(i: VerifyPageInput, proposal: ExtractionProposal): ExtractPageResult {
  const warnings: ResearchWarning[] = [];
  const flagged = detectInjection(i.page.markdown).length > 0 || proposal.injection_suspected;
  if (flagged) warnings.push({ code: "INJECTION_TEXT_DETECTED", url: i.page.url });
  const verified = verifyExtraction(proposal, {
    pageText: i.page.markdown,
    sourceUrl: i.page.url,
    retrievedAt: i.page.retrievedAt,
    now: i.now,
    freshnessMonths: i.icp.freshness_months,
    newId: i.newId,
  });
  // M4-I11: nothing from a flagged page is verified. Its facts stay visible as "AI guess, not verified" and never decide a score.
  const findings = flagged
    ? verified.map((f) => (f.label === "VERIFIED_SOURCE" || f.label === "STALE" ? Finding.parse({ id: f.id, claim: f.claim, ...(f.field ? { field: f.field } : {}), label: "AI_HYPOTHESIS" }) : f))
    : verified;
  return { findings, warnings };
}

/**
 * Verifies ONE raw per-page answer from a batch extractor (development queue). The answer is untrusted: it is validated against the
 * schema and every quote is checked against the page text, exactly as for a single-page call. An invalid answer throws SCHEMA_FAILED.
 * A missing answer (undefined) means the model found nothing on that page.
 */
export function verifyPageAnswer(i: VerifyPageInput, raw: unknown): ExtractPageResult {
  const parsed = ExtractionProposal.safeParse(raw === undefined ? EMPTY_PROPOSAL : raw);
  if (!parsed.success) throw new ExtractionError("SCHEMA_FAILED", "Model answer for a page did not match the extraction schema");
  return verifyProposal(i, parsed.data);
}
