/**
 * The seam between the offers backend and the AI half of M4d (CR-007). From environment variables it chooses how offers are drafted:
 *
 *  - AI_PROVIDER=claude-code  DEVELOPMENT ONLY. The AI step is a task in the local file queue (.dev-ai/, kind "offers"); Claude Code answers when asked.
 *  - AI_PROVIDER=mock         development and tests only (production builds refuse it unless STOOL_ALLOW_DEV_PROVIDERS=1).
 *  - AI_PROVIDER=anthropic    PRODUCTION. Needs ANTHROPIC_API_KEY (paid use only after the owner's approval): AI_NOT_CONFIGURED otherwise.
 *  - anything else            AI_NOT_CONFIGURED (503). We never invent offers when the AI is not set up.
 *
 * Everything after the AI answer (grounding, labels, guarantee check, saving, audit) is the same code in every mode (offers-service.ts).
 * Joined 2026-11-26: `generateOffers`, `finalizeOffersAnswer` and `checkOffer` of lib/ai are the real AI half (the stand-in moved to offers-testkit.ts, tests only).
 */
import { randomUUID } from "node:crypto";
import { AiTaskPending } from "@/lib/ai/icp";
import { checkOffer, explainProblems, type CheckOptions } from "@/lib/ai/offer-guard";
import { OffersProposal, buildOffersTaskFields, cleanIcpForOffers, createAnthropicOffersGenerator, finalizeOffersAnswer, generateOffers, type KeptOffer, type OffersGenerator, type OffersPromptInput } from "@/lib/ai/offers";
import { createMockOffersGenerator } from "@/lib/ai/offers-mock";
import type { IcpInput, IcpProfile, Offer, OfferKind } from "@/lib/contracts";
import type { OfferIcpInput } from "@/lib/domain/offers";
import { createTask, DevQueueDisabledError, queueRoot } from "./dev-ai-queue";
import { ApiError } from "./errors";

/** One proposed offer before the server saves it: no id, status or timestamps. Labels and flags in it are never trusted. */
export type OfferBody = Record<string, unknown> & { kind: OfferKind };

export type OfferCheck = { ok: true } | { ok: false; reason: string };

export interface OffersAiInput {
  icp_version: number;
  criteria: IcpInput;
  profile: IcpProfile;
  kinds: OfferKind[];
  today: string;
  /** The offers that are NOT regenerated, so a regenerated one differs from them. */
  keep?: KeptOffer[];
}

export interface OffersAiResult {
  offers: OfferBody[];
  warnings: string[];
}

export interface OffersAi {
  /** Drafts the offers of `input.kinds`. Throws AiTaskPending when the development queue took the task. */
  generate(input: OffersAiInput): Promise<OffersAiResult>;
  /** Checks one answer that came back through the development queue. Never throws for a bad answer: a kind that fails the guard gets the safe template. */
  verify(raw: unknown, input: OffersAiInput): OffersAiResult;
  /** The guarantee-safety check. `source: "user"` for an edit (pricing may be typed by the user). */
  check(offer: Offer, icp: OfferIcpInput, opts?: CheckOptions): OfferCheck;
}

let override: OffersAi | null = null;

/** Tests replace the AI half (no queue, no keys). */
export function setOffersAi(a: OffersAi | null): void {
  override = a;
}

/** Who is asking: the development queue stores it in the task so the answer is saved for the right organization. */
export interface OffersRequestContext {
  orgId: string;
  userId: string;
  icpVersion: number;
  kinds: OfferKind[];
}

const promptOf = (input: OffersAiInput): OffersPromptInput => ({
  icp: { version: input.icp_version, criteria: input.criteria, profile: input.profile },
  kinds: input.kinds,
  ...(input.keep && input.keep.length > 0 ? { keep: input.keep } : {}),
  today: input.today,
});

/** The real AI half around any generator (mock, development queue or Anthropic): asking, verifying and the guarantee check are WS-AI's code. */
function aiAround(generator: OffersGenerator): OffersAi {
  return {
    async generate(input) {
      const g = await generateOffers(promptOf(input), generator);
      return { offers: g.offers as unknown as OfferBody[], warnings: g.warnings };
    },
    verify(raw, input) {
      // A file that is not an answer at all (wrong shape, a requested kind missing) is sent back with the reason, so the developer rewrites it;
      // an answer that is well formed but unsafe is handled by WS-AI's code (the safe template replaces the unsafe kind).
      const shape = OffersProposal.safeParse(raw);
      if (!shape.success) throw new Error('The answer must be {"offers": [...]} in the format the task describes');
      for (const k of input.kinds) if (!shape.data.offers.some((o) => o.kind === k)) throw new Error(`The offer of kind ${k} is missing`);
      const g = finalizeOffersAnswer(raw, promptOf(input));
      return { offers: g.offers as unknown as OfferBody[], warnings: g.warnings };
    },
    check(offer, icp, opts) {
      // the same cleaned ICP the generator was given: an item that looked like an instruction is not a basis for an offer
      const cleaned = cleanIcpForOffers({ version: icp.icp_version, criteria: icp.criteria, profile: icp.profile }).icp;
      const r = checkOffer(offer, { icp: cleaned }, opts);
      return r.ok ? { ok: true } : { ok: false, reason: explainProblems(r.problems) };
    },
  };
}

/** A generator that never answers directly: it writes a task for Claude Code and reports "pending" (CR-004). */
function queueGenerator(ctx: OffersRequestContext, root: string): OffersGenerator {
  return {
    async propose(input) {
      const id = randomUUID();
      const fields = buildOffersTaskFields(input);
      createTask(root, {
        id,
        org_id: ctx.orgId,
        user_id: ctx.userId,
        website: "",
        domain: "",
        warnings: [],
        ...fields,
        // The queue keeps only what it needs to show and to finish the task; the answer is verified later against the ICP read from the database.
        input: { siteDomain: "", pages: [], today: input.today },
        offers: { icp_version: ctx.icpVersion, kinds: ctx.kinds },
      });
      throw new AiTaskPending(id);
    },
  };
}

export function resolveOffersAi(ctx: OffersRequestContext, env: Record<string, string | undefined> = process.env): OffersAi {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const production = env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1";
  const notSetUp = new ApiError("AI_NOT_CONFIGURED", "Drafting offers is not set up on this server yet.");

  if (provider === "mock") {
    if (production) throw notSetUp;
    return aiAround(createMockOffersGenerator("safe"));
  }
  if (provider === "claude-code") {
    if (production) throw notSetUp;
    try {
      return aiAround(queueGenerator(ctx, queueRoot(env)));
    } catch (e) {
      if (e instanceof DevQueueDisabledError) throw notSetUp;
      throw e;
    }
  }
  if (provider === "anthropic" && env.ANTHROPIC_API_KEY) return aiAround(createAnthropicOffersGenerator({ apiKey: env.ANTHROPIC_API_KEY }));
  throw notSetUp;
}
