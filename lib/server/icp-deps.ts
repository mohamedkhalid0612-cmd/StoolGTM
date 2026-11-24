/**
 * Chooses the real or mock dependencies for automatic ICP creation (CR-003), from environment variables.
 *
 *  - AI_PROVIDER=anthropic  needs ANTHROPIC_API_KEY and FIRECRAWL_API_KEY. Real website reading and real Claude.
 *  - AI_PROVIDER=mock       development only, never in production. Answers only for the fixture site brightpath.example.
 *  - anything else          AI_NOT_CONFIGURED (503). We never invent an ICP when the AI is not set up.
 */
import { createAnthropicIcpGenerator } from "@/lib/ai/icp";
import { createMockIcpGenerator } from "@/lib/ai/icp-mock";
import { createFirecrawlFetcher } from "@/lib/research/fetch/firecrawl";
import { createMockPageFetcher, createMockRobotsFetch } from "@/lib/research/fetch/mock";
import type { Clock } from "@/lib/research/rate-limit";
import { ApiError } from "./errors";
import { assertPublicHost } from "./net-guard";
import type { IcpGenerationDeps } from "./icp-generation";

let override: IcpGenerationDeps | null = null;

/** Tests replace the dependencies (no network, no keys). */
export function setIcpDeps(d: IcpGenerationDeps | null): void {
  override = d;
}

const instantClock: Clock = { now: () => Date.now(), sleep: async () => {} };

export function resolveIcpDeps(env: Record<string, string | undefined> = process.env): IcpGenerationDeps {
  if (override) return override;
  const provider = (env.AI_PROVIDER ?? "").trim().toLowerCase();

  if (provider === "mock") {
    if (env.NODE_ENV === "production") throw new ApiError("AI_NOT_CONFIGURED", "Automatic ICP creation is not set up on this server yet.");
    return {
      fetch: createMockRobotsFetch(),
      fetchPage: createMockPageFetcher().fetchPage,
      generator: createMockIcpGenerator(),
      assertPublicHost: async () => {},
      clock: instantClock,
    };
  }

  if (provider === "anthropic" && env.ANTHROPIC_API_KEY && env.FIRECRAWL_API_KEY) {
    return {
      fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(10_000) }),
      fetchPage: createFirecrawlFetcher({ apiKey: env.FIRECRAWL_API_KEY, fetch: (input, init) => fetch(input, init as RequestInit) }),
      generator: createAnthropicIcpGenerator({ apiKey: env.ANTHROPIC_API_KEY }),
      assertPublicHost,
    };
  }

  throw new ApiError("AI_NOT_CONFIGURED", "Automatic ICP creation is not set up on this server yet. The administrator needs to add the AI and website reader keys.");
}
