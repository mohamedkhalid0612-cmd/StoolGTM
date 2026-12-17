-- Milestone 6 (WS-BE-3), privacy: the one table privilege the retention job lacks. NOT APPLIED by the worker: the coordinator applies it after the owner's yes (dry run first).
--
-- The retention job (lib/server/retention-service.ts through lib/server/privacy-store.ts) removes finished LinkedIn tasks older than 90 days. `linkedin_tasks` was granted select, insert and update only
-- (20261215150000 and 20261215170000: "the retention job removes rows" was left for M6). Every other table the job or the erase route deletes from already allows DELETE for the service role
-- (findings, drafts, run_log_entries, outreach_contacts, companies, organizations), and what hangs below a contact, a draft or a company goes by the foreign keys' own `on delete cascade`.
--
-- Nothing else changes: no table is created, no policy, no trigger, and `audit_events` stays insert and read only (this file does not mention it). A delete of a task is not guarded by the task trigger
-- (it fires before insert or update only). RLS stays on and no user (anon or authenticated) gets any privilege. Idempotent: GRANT can be repeated.
do $$
begin
  if to_regclass('public.linkedin_tasks') is not null then
    grant delete on public.linkedin_tasks to service_role;
  end if;
end
$$;
