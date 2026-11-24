/**
 * LIVE tests for the research queue (WS-SEC M3; NFR-SEC-1, SP-03). Proves, through the Data API (PostgREST), that
 * `anon` and `authenticated` can neither call the service-role-only queue functions nor read the queue, the cron
 * tables, the pg_net tables or the Vault. The functions come from the WS-AI migration `*_ai_m3_*.sql`.
 *
 * NEEDS COORDINATOR RUN: skipped unless NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and
 * SUPABASE_SECRET_KEY are set. When the credentials exist but the AI migration is NOT applied yet, every test
 * skips cleanly (a probe with the service role finds the function missing). Run it after BOTH the ai and sec M3
 * migrations are applied. Data: one organization test_<runid>_Q, one user, one company, one QUEUED run; all deleted in afterAll.
 */
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SECRET = process.env.SUPABASE_SECRET_KEY;
const live = Boolean(URL && ANON && SECRET);

if (!live) {
  console.warn("[queue-m3.test] SKIPPED: set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY and SUPABASE_SECRET_KEY to run the live queue tests.");
}

const runId = randomUUID().replace(/-/g, "").slice(0, 8);
const PASSWORD = `Pw!${randomUUID()}`;
const opts = { auth: { persistSession: false, autoRefreshToken: false } } as const;
const NOT_FOUND = new Set(["PGRST202", "42883", "404"]); // function does not exist (migration not applied)

let service: SupabaseClient;
let anon: SupabaseClient;
let user: SupabaseClient;
let orgId = "";
let userId = "";
let queuedRunId = "";
let applied = false;
const enqueued: number[] = [];

describe.skipIf(!live)("research queue: closed to anon and authenticated (live)", () => {
  beforeAll(async () => {
    service = createClient(URL!, SECRET!, opts);
    anon = createClient(URL!, ANON!, opts);
    // Probe: does the WS-AI migration exist? A call with a random id must fail with "run is not queued", not "function not found".
    const probe = await service.rpc("enqueue_research_run", { p_run_id: randomUUID() });
    applied = Boolean(probe.error) && !NOT_FOUND.has(String(probe.error?.code));
    if (!applied) {
      console.warn("[queue-m3.test] SKIPPED: public.enqueue_research_run does not exist yet (the ai M3 migration is not applied).");
      return;
    }
    const o = await service.from("organizations").insert({ name: `test_${runId}_Q` }).select("id").single();
    if (o.error) throw new Error(`org: ${o.error.message}`);
    orgId = o.data.id;
    const email = `test_${runId}_queue@example.com`;
    const u = await service.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (u.error || !u.data.user) throw new Error(`createUser: ${u.error?.message}`);
    userId = u.data.user.id;
    await service.from("memberships").insert({ org_id: orgId, user_id: userId, roles: ["admin"], status: "active" });
    user = createClient(URL!, ANON!, opts);
    const s = await user.auth.signInWithPassword({ email, password: PASSWORD });
    if (s.error) throw new Error(`sign-in: ${s.error.message}`);
    const c = await service.from("companies").insert({ org_id: orgId, name: `test_${runId} q`, domain_normalized: `q-${runId}.example`, country: "GB", source_of_record: "test", collected_on: "2026-11-01" }).select("id").single();
    if (c.error) throw new Error(`company: ${c.error.message}`);
    const r = await service.from("research_runs").insert({ org_id: orgId, company_id: c.data.id }).select("id").single();
    if (r.error) throw new Error(`run: ${r.error.message}`);
    queuedRunId = r.data.id;
  }, 120_000);

  afterAll(async () => {
    if (!service) return;
    for (const id of enqueued) await service.rpc("research_queue_delete", { p_msg_id: id });
    if (orgId) await service.from("organizations").delete().eq("id", orgId).like("name", `test_${runId}_%`);
    if (userId) await service.auth.admin.deleteUser(userId);
  }, 120_000);

  const callers = () => [["anon", anon], ["authenticated", user]] as const;

  it("anon and authenticated cannot call enqueue_research_run, even for a real QUEUED run", async (ctx) => {
    if (!applied) return ctx.skip();
    for (const [who, client] of callers()) {
      const r = await client.rpc("enqueue_research_run", { p_run_id: queuedRunId });
      expect(r.error, `${who} must be refused`).not.toBeNull();
      expect(r.data, who).toBeNull();
      expect(String(r.error?.code), `${who}: refused, not 'not found'`).not.toBe("P0001");
    }
  });

  it("anon and authenticated cannot call the worker functions or the wake function", async (ctx) => {
    if (!applied) return ctx.skip();
    const calls: [string, Record<string, unknown>][] = [
      ["research_queue_read", { p_vt_seconds: 30, p_qty: 1 }],
      ["research_queue_delete", { p_msg_id: 1 }],
      ["research_queue_archive", { p_msg_id: 1 }],
      ["research_wake_worker", {}],
    ];
    for (const [who, client] of callers()) {
      for (const [fn, args] of calls) {
        const r = await client.rpc(fn, args);
        expect(r.error, `${who} ${fn}`).not.toBeNull();
        expect(r.data, `${who} ${fn}`).toBeNull();
      }
    }
  });

  it("the service role CAN enqueue the run (the function works) and the message is removable", async (ctx) => {
    if (!applied) return ctx.skip();
    const r = await service.rpc("enqueue_research_run", { p_run_id: queuedRunId });
    expect(r.error).toBeNull();
    expect(typeof r.data === "number" || typeof r.data === "string").toBe(true);
    enqueued.push(Number(r.data));
    // not a QUEUED run any more -> refused even for the server
    await service.from("research_runs").update({ status: "CANCELLED" }).eq("id", queuedRunId);
    expect((await service.rpc("enqueue_research_run", { p_run_id: queuedRunId })).error).not.toBeNull();
  });

  it("anon and authenticated cannot read the queue table, the cron jobs, the pg_net queue or the Vault through the Data API", async (ctx) => {
    if (!applied) return ctx.skip();
    const targets: [string, string][] = [
      ["pgmq", "q_research_jobs"], ["pgmq", "a_research_jobs"], ["pgmq", "meta"],
      ["cron", "job"], ["cron", "job_run_details"],
      ["net", "http_request_queue"], ["net", "_http_response"],
      ["vault", "decrypted_secrets"], ["vault", "secrets"],
    ];
    for (const [who, client] of callers()) {
      for (const [schema, table] of targets) {
        const r = await client.schema(schema).from(table).select("*").limit(1);
        expect(r.error, `${who} ${schema}.${table} must be refused or not exposed`).not.toBeNull();
        expect(r.data ?? [], `${who} ${schema}.${table}`).toEqual([]);
      }
    }
  });

  it("the queue functions are not in the public schema's table list for users either (no table named like the queue)", async (ctx) => {
    if (!applied) return ctx.skip();
    for (const [who, client] of callers()) {
      const r = await client.from("research_jobs").select("*").limit(1);
      expect(r.error, who).not.toBeNull();
    }
  });
});
