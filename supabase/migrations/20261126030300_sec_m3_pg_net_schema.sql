-- M3 follow-up (coordinator, owner approved 2026-11-25): move the pg_net extension out of the public schema.
-- The Supabase security advisor warns when an extension lives in `public` (lint 0014_extension_in_public).
-- pg_net is not relocatable, so it is dropped and created again in the `extensions` schema. Nothing depends on it yet:
-- `public.research_wake_worker()` calls `net.http_post` at run time (the `net` schema is owned by the extension and is
-- recreated with it), and the cron job is a no-op until the Vault secrets exist (M3-I1).
drop extension if exists pg_net;
create extension if not exists pg_net with schema extensions;
