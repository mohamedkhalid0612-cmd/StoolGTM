import { describe, expect, it } from "vitest";
import { resolveRunDeps } from "./execute-run";
import { resolveIcpDeps } from "./icp-deps";

/** Mock readers in a production build need an explicit switch (live-test servers); a plain production build never uses them. */
describe("development providers in a production build", () => {
  const ctx = { orgId: "o", userId: "u", website: "brightpath.example" };

  it("research readers: mock is refused in production, allowed with STOOL_ALLOW_DEV_PROVIDERS=1", () => {
    // Without the switch and without a Firecrawl key, a production build reports "not set up" instead of faking readers.
    expect(() => resolveRunDeps({ NODE_ENV: "production", AI_PROVIDER: "mock" })).toThrowError(/not set up/);
    const deps = resolveRunDeps({ NODE_ENV: "production", AI_PROVIDER: "mock", STOOL_ALLOW_DEV_PROVIDERS: "1" });
    expect(typeof deps.fetchPage).toBe("function");
  });

  it("ICP generation: mock is refused in production, allowed with the switch", () => {
    expect(() => resolveIcpDeps(ctx, { NODE_ENV: "production", AI_PROVIDER: "mock" })).toThrowError(/not set up/);
    expect(resolveIcpDeps(ctx, { NODE_ENV: "production", AI_PROVIDER: "mock", STOOL_ALLOW_DEV_PROVIDERS: "1" }).generator).toBeTruthy();
  });

  it("the switch never turns on the production AI path by itself", () => {
    expect(() => resolveIcpDeps(ctx, { NODE_ENV: "production", AI_PROVIDER: "anthropic", STOOL_ALLOW_DEV_PROVIDERS: "1" })).toThrowError(/not set up/);
  });
});
