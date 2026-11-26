/**
 * Chooses the real, development-queue or mock dependencies for automatic ICP creation (CR-003, CR-004), from environment variables.
 *
 *  - AI_PROVIDER=anthropic    PRODUCTION path. Needs ANTHROPIC_API_KEY and FIRECRAWL_API_KEY. Real website reading, real Claude, one call.
 *  - AI_PROVIDER=claude-code  DEVELOPMENT ONLY (never in production). Real website reading (FIRECRAWL_API_KEY), but the AI step is a task
 *                             in the local queue (.dev-ai/) that Claude Code processes when the developer asks. No paid AI call.
 *  - AI_PROVIDER=mock         development and tests only. Answers only for the fixture site brightpath.example, offline.
 *  - anything else            AI_NOT_CONFIGURED (503). We never invent an ICP when the AI is not set up.
 *
 * Everything after the AI answer (verification, saving, audit) is the same code in every mode.
 */
import { randomUUID } from "node:crypto";
import { AiTaskPending, ICP_PROMPT_VERSION, buildIcpUserMessage, createAnthropicIcpGenerator, ICP_SYSTEM_PROMPT, icpJsonSchema, type IcpGenerator } from "@/lib/ai/icp";
import { createMockIcpGenerator } from "@/lib/ai/icp-mock";
import { createFirecrawlFetcher } from "@/lib/research/fetch/firecrawl";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import type { Clock } from "@/lib/research/rate-limit";
import { createTask, DevQueueDisabledError, queueRoot, type IcpTaskContext } from "./dev-ai-queue";
import { ApiError } from "./errors";
import { assertPublicHost } from "./net-guard";
import type { IcpGenerationDeps } from "./icp-generation";

let override: IcpGenerationDeps | null = null;

/** Tests replace the dependencies (no network, no keys). */
export function setIcpDeps(d: IcpGenerationDeps | null): void {
  override = d;
}

const instantClock: Clock = { now: () => Date.now(), sleep: async () => {} };

/** Who is asking: the development queue stores it in the task so the result is saved for the right organization. */
export interface IcpRequestContext {
  orgId: string;
  userId: string;
  website: string;
  /** CR-007: stored in the task so the finished answer is joined with the user's items and the base version. */
  finalize?: IcpTaskContext;
}

/** A generator that never answers directly: it writes a task for Claude Code and reports "pending" (CR-004). */
export function createQueueIcpGenerator(ctx: IcpRequestContext, root: string): IcpGenerator {
  return {
    async propose(input) {
      const id = randomUUID();
      createTask(root, {
        id,
        kind: "icp",
        prompt_version: ICP_PROMPT_VERSION,
        org_id: ctx.orgId,
        user_id: ctx.userId,
        website: ctx.website,
        domain: input.siteDomain,
        system: ICP_SYSTEM_PROMPT,
        user_message: buildIcpUserMessage(input),
        response_schema: icpJsonSchema(),
        input: { siteDomain: input.siteDomain, pages: [...input.pages], today: input.today },
        pages_read: input.pages.length,
        warnings: [],
        ...(ctx.finalize ? { context: ctx.finalize } : {}),
      });
      throw new AiTaskPending(id);
    },
  };
}

function realReaders(env: Record<string, string | undefined>) {
  const key = env.FIRECRAWL_API_KEY;
  if (!key) throw new ApiError("AI_NOT_CONFIGURED", "Reading websites is not set up on this server yet. The administrator needs to add the website reader key.");
  return {
    fetch: ((input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) })) as IcpGenerationDeps["fetch"],
    fetchPage: createFirecrawlFetcher({ apiKey: key, fetch: (input, init) => fetch(input, init as RequestInit) }),
    assertPublicHost,
  };
}

export function resolveIcpDeps(ctx: IcpRequestContext, env: Record<string, string | undefined> = process.env): IcpGenerationDeps {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  // Development providers (mock, claude-code) are refused in a production build unless a live-test server sets STOOL_ALLOW_DEV_PROVIDERS=1 on purpose.
  const production = env.NODE_ENV === "production" && env.STOOL_ALLOW_DEV_PROVIDERS !== "1";

  if (provider === "mock") {
    if (production) throw new ApiError("AI_NOT_CONFIGURED", "Automatic ICP creation is not set up on this server yet.");
    return {
      fetch: createMockRobotsFetch(),
      fetchPage: createMockPageFetcher().fetchPage,
      generator: createMockIcpGenerator(),
      assertPublicHost: async () => {},
      clock: instantClock,
    };
  }

  if (provider === "claude-code") {
    if (production) throw new ApiError("AI_NOT_CONFIGURED", "Automatic ICP creation is not set up on this server yet.");
    try {
      return { ...realReaders(env), generator: createQueueIcpGenerator(ctx, queueRoot(env)) };
    } catch (e) {
      if (e instanceof DevQueueDisabledError) throw new ApiError("AI_NOT_CONFIGURED", "Automatic ICP creation is not set up on this server yet.");
      throw e;
    }
  }

  if (provider === "anthropic" && env.ANTHROPIC_API_KEY && env.FIRECRAWL_API_KEY) {
    return { ...realReaders(env), generator: createAnthropicIcpGenerator({ apiKey: env.ANTHROPIC_API_KEY }) };
  }

  throw new ApiError("AI_NOT_CONFIGURED", "Automatic ICP creation is not set up on this server yet. The administrator needs to add the AI and website reader keys.");
}
