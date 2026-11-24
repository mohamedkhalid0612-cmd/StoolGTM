import { describe, expect, it } from "vitest";
import { resolveRunDispatcher } from "./run-dispatch";
import { FakeStore } from "./fake-store";

/** Which dispatcher is chosen (M3): production enqueues; the in-process runner needs an explicit switch AND a development AI provider. */
describe("resolveRunDispatcher", () => {
  const store = new FakeStore();
  const isQueue = (d: object) => !("idle" in d); // the in-process dispatcher has idle(), the queue dispatcher does not

  it("production uses the queue", () => {
    expect(isQueue(resolveRunDispatcher(store, { NODE_ENV: "production", AI_PROVIDER: "anthropic" }))).toBe(true);
  });
  it("development uses the in-process runner", () => {
    expect(isQueue(resolveRunDispatcher(store, { NODE_ENV: "development" }))).toBe(false);
  });
  it("RUN_DISPATCHER=inprocess works with a development AI provider, even in a production build", () => {
    expect(isQueue(resolveRunDispatcher(store, { NODE_ENV: "production", AI_PROVIDER: "mock", RUN_DISPATCHER: "inprocess" }))).toBe(false);
    expect(isQueue(resolveRunDispatcher(store, { NODE_ENV: "production", AI_PROVIDER: "claude-code", RUN_DISPATCHER: "inprocess" }))).toBe(false);
  });
  it("RUN_DISPATCHER=inprocess is ignored with the production AI provider or no provider (the queue cannot be switched off by accident)", () => {
    expect(isQueue(resolveRunDispatcher(store, { NODE_ENV: "production", AI_PROVIDER: "anthropic", RUN_DISPATCHER: "inprocess" }))).toBe(true);
    expect(isQueue(resolveRunDispatcher(store, { NODE_ENV: "production", RUN_DISPATCHER: "inprocess" }))).toBe(true);
  });
});
