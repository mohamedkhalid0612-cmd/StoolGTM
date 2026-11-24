// Edge Function `research-company` (Deno). Milestone 3 worker: ONE company per invocation.
//
//   pg_cron (research-worker-wake, every minute) --net.http_post--> this function --> public.research_queue_read (1 message)
//     --> executeRun(runId, store, deps) --> delete the message ONLY when the run is finished (or cannot be claimed any more).
//
// - Auth: deployed WITHOUT platform JWT verification (`supabase functions deploy research-company --no-verify-jwt`) because the new
//   secret keys are not JWTs; instead the caller must send header `x-worker-secret` equal to the function secret RESEARCH_WORKER_SECRET.
// - Secrets come from the function environment and are never logged or returned: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
//   (or SB_SECRET_KEY), FIRECRAWL_API_KEY, RESEARCH_WORKER_SECRET.
// - Page work stays lean for the 2 s CPU limit (RK28): Firecrawl returns markdown, no HTML parsing, no extraction in M3; waiting for the
//   1 request per second spacing is async I/O and does not count as CPU.
// - Not deployed by WS-AI. The coordinator deploys after the owner says yes.
import { createClient } from "@supabase/supabase-js";
import { createFirecrawlFetcher } from "../../../lib/research/fetch/firecrawl";
import { systemClock } from "../../../lib/research/rate-limit";
import { executeRun } from "../../../lib/research/run-executor";
import { createSupabaseRunStore } from "./store";

/** A message delivered this many times is a poison message: archive it instead of looping forever. */
const MAX_DELIVERIES = 8;
/** Visibility timeout: a message stays hidden this long while a run works (10 pages at 1/s plus retries fits easily) and is redelivered if the function dies. */
const VISIBILITY_SECONDS = 180;

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== "POST") return json(405, { error: "method not allowed" });

  const expected = Deno.env.get("RESEARCH_WORKER_SECRET") ?? "";
  const given = req.headers.get("x-worker-secret") ?? "";
  if (!expected || !safeEqual(expected, given)) return json(401, { error: "unauthorized" });

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SB_SECRET_KEY");
  if (!url || !key) return json(500, { error: "function is not configured" });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  // 1. Read ONE message. Nothing visible: nothing to do.
  const read = await db.rpc("research_queue_read", { p_vt_seconds: VISIBILITY_SECONDS, p_qty: 1 });
  if (read.error) return json(500, { error: "queue read failed" });
  const msg = (read.data as { msg_id: number; run_id: string; read_ct: number }[] | null)?.[0];
  if (!msg) return json(200, { processed: 0 });

  if (msg.read_ct > MAX_DELIVERIES) {
    await db.rpc("research_queue_archive", { p_msg_id: msg.msg_id });
    return json(200, { processed: 0, archived: true });
  }

  // 2. Dependencies: real Firecrawl (basic proxy) only. Fixture sites and AI_PROVIDER=mock belong to the in-app runner and tests, not to this function.
  const firecrawlKey = Deno.env.get("FIRECRAWL_API_KEY");
  if (!firecrawlKey) {
    // Misconfiguration is temporary for the run: leave the message, it is redelivered after the visibility timeout.
    return json(500, { error: "page reader is not configured" });
  }
  const store = createSupabaseRunStore(db);
  const deps = { fetchPage: createFirecrawlFetcher({ apiKey: firecrawlKey, fetch: fetch as never }), fetchRobots: fetch as never, clock: systemClock, retryUnreachable: true };

  // 3. Run it. A thrown error (database down) leaves the message in the queue: it is redelivered, nothing is lost (NFR-REL-3).
  let result;
  try {
    result = await executeRun(msg.run_id, store, deps);
  } catch {
    return json(500, { error: "run could not be completed; it will be retried" });
  }

  // 4. Delete the message only when the run is finished or cannot be claimed any more. A requeued run keeps its message: it comes back
  //    after the visibility timeout (a natural back-off) and the claim then succeeds again.
  if (result.kind !== "requeued") await db.rpc("research_queue_delete", { p_msg_id: msg.msg_id });
  return json(200, { processed: 1, outcome: result.kind });
});
