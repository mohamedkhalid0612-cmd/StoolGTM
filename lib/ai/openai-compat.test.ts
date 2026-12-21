import { afterEach, describe, expect, it } from "vitest";
import { createMessagesClient } from "./client";
import { CompatHttpError, compatConfigFromEnv, createOpenAiCompatClient, isSafeBaseUrl } from "./openai-compat";

const ok = (content: string, finish = "stop") =>
  new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }], usage: { prompt_tokens: 7, completion_tokens: 3 } }), { status: 200, headers: { "content-type": "application/json" } });

function rig(responses: Response[]) {
  const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
  const sleeps: number[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next;
  }) as unknown as typeof fetch;
  const client = createOpenAiCompatClient({ baseUrl: "https://api.example.test/v1/", apiKey: "k-secret", model: "free-model", fetch: fetchFn, sleep: async (ms) => void sleeps.push(ms), maxRetries: 3 });
  return { client, calls, sleeps };
}

const params = { model: "claude-opus-5-5", max_tokens: 500, system: "Be exact.", messages: [{ role: "user" as const, content: "Hello" }], output_config: { effort: "low", format: { type: "json_schema", schema: { type: "object", properties: { a: { type: "string" } } } } } } as never;

describe("a free OpenAI-compatible service behind the Claude-shaped client (owner request 2026-12-20)", () => {
  it("sends the instructions, the schema and the key, and returns a Claude-shaped answer", async () => {
    const { client, calls } = rig([ok('{"a":"x"}')]);
    const msg = await client.messages.create(params);
    expect(calls[0]!.url).toBe("https://api.example.test/v1/chat/completions");
    expect(calls[0]!.headers.authorization).toBe("Bearer k-secret");
    expect(calls[0]!.body).toMatchObject({ model: "free-model", max_tokens: 500, response_format: { type: "json_object" } });
    const system = (calls[0]!.body.messages as { role: string; content: string }[])[0]!;
    expect(system.role).toBe("system");
    expect(system.content).toContain("Be exact.");
    expect(system.content).toContain('"properties"');
    expect((calls[0]!.body.messages as unknown[])[1]).toEqual({ role: "user", content: "Hello" });
    expect(msg.content).toEqual([expect.objectContaining({ type: "text", text: '{"a":"x"}' })]);
    expect(msg.stop_reason).toBe("end_turn");
  });
  it("sends no response_format at all in none mode, but keeps the schema in the instructions", async () => {
    const calls: Record<string, unknown>[] = [];
    const fetchFn = (async (_u: string, init: RequestInit) => {
      calls.push(JSON.parse(String(init.body)));
      return ok("{}");
    }) as unknown as typeof fetch;
    await createOpenAiCompatClient({ baseUrl: "https://x.test/v1", apiKey: "k", model: "m", jsonMode: "none", fetch: fetchFn }).messages.create(params);
    expect(calls[0]).not.toHaveProperty("response_format");
    expect(JSON.stringify(calls[0])).toContain("JSON Schema");
    expect(compatConfigFromEnv({ AI_COMPAT_BASE_URL: "https://x.test/v1", AI_COMPAT_MODEL: "m", AI_COMPAT_JSON_MODE: "none" }, "k")).toMatchObject({ jsonMode: "none" });
  });
  it("takes a code fence off the answer and maps length and content_filter", async () => {
    const a = await rig([ok('```json\n{"a":"x"}\n```')]).client.messages.create(params);
    expect((a.content[0] as { text: string }).text).toBe('{"a":"x"}');
    expect((await rig([ok("{", "length")]).client.messages.create(params)).stop_reason).toBe("max_tokens");
    expect((await rig([ok("", "content_filter")]).client.messages.create(params)).stop_reason).toBe("refusal");
    expect((await rig([ok("")]).client.messages.create(params)).content).toEqual([]);
  });
  it("retries a 429 after the wait the service asks for, then succeeds", async () => {
    const { client, calls, sleeps } = rig([new Response("busy", { status: 429, headers: { "retry-after": "2" } }), new Response("busy", { status: 503 }), ok("{}")]);
    await client.messages.create(params);
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([2000, 2000]);
  });
  it("fails with the status only, never the response text, and does not retry a 400", async () => {
    const { client, calls } = rig([new Response("SECRET PROMPT ECHO", { status: 400 })]);
    const error = await client.messages.create(params).catch((e) => e as Error);
    expect(error).toBeInstanceOf(CompatHttpError);
    expect((error as Error).message).toBe("HTTP 400");
    expect(String((error as Error).message)).not.toContain("SECRET");
    expect(calls).toHaveLength(1);
  });
  it("gives up after the retries on a service that keeps failing", async () => {
    const { client, calls } = rig([503, 503, 503, 503, 503].map((s) => new Response("", { status: s })));
    await expect(client.messages.create(params)).rejects.toMatchObject({ status: 503 });
    expect(calls).toHaveLength(4);
  });
});

describe("settings from the environment", () => {
  afterEach(() => {
    delete process.env.AI_COMPAT_BASE_URL;
    delete process.env.AI_COMPAT_MODEL;
    delete process.env.AI_COMPAT_API_KEY;
  });
  it("is off unless address and model are both set; the key falls back to the caller's key", () => {
    expect(compatConfigFromEnv({}, "k")).toBeNull();
    expect(compatConfigFromEnv({ AI_COMPAT_BASE_URL: "https://x.test/v1" }, "k")).toBeNull();
    expect(compatConfigFromEnv({ AI_COMPAT_BASE_URL: "https://x.test/v1", AI_COMPAT_MODEL: "m" }, "caller-key")).toMatchObject({ apiKey: "caller-key", model: "m", jsonMode: "object" });
    expect(compatConfigFromEnv({ AI_COMPAT_BASE_URL: "https://x.test/v1", AI_COMPAT_MODEL: "m", AI_COMPAT_API_KEY: "own", AI_COMPAT_JSON_MODE: "schema" }, "caller-key")).toMatchObject({ apiKey: "own", jsonMode: "schema" });
  });
  it("refuses a plain-http address that is not this computer, and a missing key", () => {
    expect(isSafeBaseUrl("http://example.com/v1")).toBe(false);
    expect(isSafeBaseUrl("http://localhost:11434/v1")).toBe(true);
    expect(isSafeBaseUrl("not a url")).toBe(false);
    expect(() => compatConfigFromEnv({ AI_COMPAT_BASE_URL: "http://example.com/v1", AI_COMPAT_MODEL: "m" }, "k")).toThrow();
    expect(() => compatConfigFromEnv({ AI_COMPAT_BASE_URL: "https://x.test/v1", AI_COMPAT_MODEL: "m" })).toThrow();
    expect(compatConfigFromEnv({ AI_COMPAT_BASE_URL: "http://localhost:11434/v1", AI_COMPAT_MODEL: "m" })).toMatchObject({ apiKey: "" });
  });
  it("createMessagesClient uses the free service when it is set up, and Claude otherwise", () => {
    const claude = createMessagesClient({ apiKey: "sk-ant-test" });
    expect(claude.messages.create).toBeTypeOf("function");
    process.env.AI_COMPAT_BASE_URL = "https://x.test/v1";
    process.env.AI_COMPAT_MODEL = "m";
    const compat = createMessagesClient({ apiKey: "free-key" });
    expect(compat).not.toBe(claude);
    expect(Object.keys(compat)).toEqual(["messages"]);
  });
});
