// M0 spike function (SP-01, SP-02). Temporary: deployed to the dev project for the spike and deleted afterwards.
// SP-02: can the Claude SDK (npm:) load and run in the Edge runtime, and can fetch reach the web?
// SP-01: does a run that mimics one company's research (10 pages at 1 request/second + one AI call) fit in one invocation?
// No secrets used; the Claude call goes to a reserved, unreachable host on purpose (no API key, no cost).
import Anthropic from "npm:@anthropic-ai/sdk@1.12.0";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const pages = Math.min(Number(url.searchParams.get("pages") ?? "10"), 10);
  const aiDelayMs = Math.min(Number(url.searchParams.get("ai_ms") ?? "5000"), 30000);
  const started = Date.now();
  const result: Record<string, unknown> = {};

  // SP-02a: the SDK loads and builds a client
  try {
    const client = new Anthropic({ apiKey: "spike-no-key", baseURL: "https://spike.invalid", maxRetries: 0, timeout: 3000 });
    result.sdk_loaded = typeof client.messages?.create === "function";
    // SP-02b: an actual SDK request path runs (expected to fail with a connection error, proving the code path executes)
    try {
      await client.messages.create({ model: "claude-opus-5-5", max_tokens: 1, messages: [{ role: "user", content: "spike" }] });
      result.sdk_request = "unexpected success";
    } catch (e) {
      result.sdk_request = `ran; failed as expected: ${(e as Error).constructor.name}`;
    }
  } catch (e) {
    result.sdk_loaded = false;
    result.sdk_error = String(e);
  }

  // SP-02c: outbound fetch works (IANA example domain, one request)
  try {
    const r = await fetch("https://example.com/", { method: "HEAD" });
    result.fetch_status = r.status;
  } catch (e) {
    result.fetch_error = String(e);
  }

  // SP-01: simulate one company's research: N pages at 1 request/second, then one AI call
  for (let i = 0; i < pages; i++) await sleep(1000);
  await sleep(aiDelayMs);
  result.simulated_pages = pages;
  result.simulated_ai_ms = aiDelayMs;
  result.total_ms = Date.now() - started;

  return new Response(JSON.stringify(result), { headers: { "Content-Type": "application/json" } });
});
