import { describe, expect, it } from "vitest";
import { layaEstimatorFromEnv } from "./laya-client";

const ok = (p: unknown) => (async () => new Response(JSON.stringify({ probability: p }))) as unknown as typeof fetch;
describe("layaEstimatorFromEnv", () => {
  it("is off without LAYA_PROVIDER=http and a local URL", () => {
    expect(layaEstimatorFromEnv({})).toBeUndefined();
    expect(layaEstimatorFromEnv({ LAYA_PROVIDER: "http" })).toBeUndefined();
    expect(layaEstimatorFromEnv({ LAYA_PROVIDER: "http", LAYA_URL: "https://evil.example" })).toBeUndefined();
  });
  it("returns the probability, and null for a bad answer or a failure", async () => {
    const env = { LAYA_PROVIDER: "http", LAYA_URL: "http://127.0.0.1:8765" };
    expect(await layaEstimatorFromEnv(env, ok(0.7))!.estimate("x")).toBe(0.7);
    expect(await layaEstimatorFromEnv(env, ok(7))!.estimate("x")).toBeNull();
    expect(await layaEstimatorFromEnv(env, (async () => { throw new Error("down"); }) as unknown as typeof fetch)!.estimate("x")).toBeNull();
  });
});
