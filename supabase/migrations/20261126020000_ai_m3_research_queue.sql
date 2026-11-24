-- M3 (WS-AI): research queue, service-role-only queue functions, and the pg_cron job that wakes the worker.
-- Written by WS-AI. NOT applied by the author: only the coordinator applies migrations, after the owner says yes.
--
-- Names (WS-BE writes the production dispatcher against these):
--   queue            research_jobs                      (pgmq; message body is {"run_id": "<uuid>"} and nothing else: no page text, no secrets)
--   enqueue          public.enqueue_research_run(p_run_id uuid) returns bigint   -- the message id
--   worker reads     public.research_queue_read(p_vt_seconds int, p_qty int)
--   worker deletes   public.research_queue_delete(p_msg_id bigint)               -- only after the run ended or was requeued
--   worker archives  public.research_queue_archive(p_msg_id bigint)              -- poison messages (too many deliveries)
--   cron job         research-worker-wake  (every minute)  ->  public.research_wake_worker()
-- Every function is SECURITY DEFINER with a pinned search_path and is executable by service_role ONLY
-- (revoked from public, anon and authenticated), so the Data API cannot call it for a user session (NFR-SEC-1).
--
-- Design for the 2 s CPU limit (SP-01, RK28): one company per Edge Function invocation, markdown from Firecrawl (no HTML parsing),
-- no extraction in M3, waiting (1 request per second) is async I/O and does not count as CPU. The cron job wakes up to
-- 3 invocations per tick, one message each; the visibility timeout (vt) hides a message while it is being worked on and
-- redelivers it if the invocation dies (SP-03: PASS), so nothing is lost when Firecrawl or the function is down (NFR-REL-3).
--
-- Cron needs two Vault secrets before it does anything (it is a quiet no-op without them):
--   research_worker_url     e.g. https://<project-ref>.supabase.co/functions/v1/research-company
--   research_worker_secret  the same value as the function secret RESEARCH_WORKER_SECRET
-- Create them with vault.create_secret(...) once, as the coordinator. They are never written in a migration.

create extension if not exists pgmq;
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- ---------- queue ----------
do $$
begin
  if not exists (select 1 from pgmq.list_queues() where queue_name = 'research_jobs') then
    perform pgmq.create('research_jobs');
  end if;
end
$$;

-- The pgmq schema is not exposed through the Data API (config.toml exposes public and graphql_public only); also close the roles' grants.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on all tables in schema pgmq from anon';
    execute 'revoke all on all sequences in schema pgmq from anon';
    execute 'revoke all on all functions in schema pgmq from anon';
    execute 'revoke usage on schema pgmq from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on all tables in schema pgmq from authenticated';
    execute 'revoke all on all sequences in schema pgmq from authenticated';
    execute 'revoke all on all functions in schema pgmq from authenticated';
    execute 'revoke usage on schema pgmq from authenticated';
  end if;
end
$$;

-- ---------- enqueue (called by the server dispatcher, service role only) ----------
create or replace function public.enqueue_research_run(p_run_id uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_msg bigint;
begin
  if p_run_id is null then
    raise exception 'run id is required';
  end if;
  -- Only a run that exists and is waiting may be queued.
  if not exists (select 1 from public.research_runs r where r.id = p_run_id and r.status = 'QUEUED') then
    raise exception 'run is not queued';
  end if;
  select pgmq.send('research_jobs', jsonb_build_object('run_id', p_run_id)) into v_msg;
  return v_msg;
end
$$;

-- ---------- worker: read, delete, archive ----------
create or replace function public.research_queue_read(p_vt_seconds integer default 180, p_qty integer default 1)
returns table (msg_id bigint, run_id uuid, read_ct integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
    select m.msg_id, (m.message ->> 'run_id')::uuid, m.read_ct
    from pgmq.read('research_jobs', greatest(p_vt_seconds, 30), least(greatest(p_qty, 1), 3)) as m;
end
$$;

create or replace function public.research_queue_delete(p_msg_id bigint)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select pgmq.delete('research_jobs', p_msg_id);
$$;

create or replace function public.research_queue_archive(p_msg_id bigint)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select pgmq.archive('research_jobs', p_msg_id);
$$;

-- ---------- cron: wake the worker ----------
-- One HTTP call per waiting message, at most 3 per tick. The Edge Function reads ONE message per invocation.
create or replace function public.research_wake_worker()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_waiting integer;
  v_calls integer := 0;
begin
  select ds.decrypted_secret into v_url from vault.decrypted_secrets ds where ds.name = 'research_worker_url' limit 1;
  select ds.decrypted_secret into v_secret from vault.decrypted_secrets ds where ds.name = 'research_worker_secret' limit 1;
  if v_url is null or v_secret is null then
    return 0; -- not configured yet: do nothing, the messages stay queued
  end if;

  select count(*)::integer into v_waiting from pgmq.q_research_jobs q where q.vt <= clock_timestamp();
  for i in 1..least(v_waiting, 3) loop
    perform net.http_post(
      url := v_url,
      headers := jsonb_build_object('content-type', 'application/json', 'x-worker-secret', v_secret),
      body := '{}'::jsonb,
      timeout_milliseconds := 5000
    );
    v_calls := v_calls + 1;
  end loop;
  return v_calls;
end
$$;

-- ---------- privileges: service role only ----------
revoke all on function public.enqueue_research_run(uuid) from public, anon, authenticated;
revoke all on function public.research_queue_read(integer, integer) from public, anon, authenticated;
revoke all on function public.research_queue_delete(bigint) from public, anon, authenticated;
revoke all on function public.research_queue_archive(bigint) from public, anon, authenticated;
revoke all on function public.research_wake_worker() from public, anon, authenticated;

grant execute on function public.enqueue_research_run(uuid) to service_role;
grant execute on function public.research_queue_read(integer, integer) to service_role;
grant execute on function public.research_queue_delete(bigint) to service_role;
grant execute on function public.research_queue_archive(bigint) to service_role;
-- research_wake_worker runs inside the database as the cron job owner: no API role needs it.

-- ---------- cron schedule (re-running replaces the job with the same name) ----------
select cron.schedule('research-worker-wake', '* * * * *', $cron$select public.research_wake_worker();$cron$);
