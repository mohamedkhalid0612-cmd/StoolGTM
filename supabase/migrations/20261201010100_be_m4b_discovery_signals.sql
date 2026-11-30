-- M4b buying signals (WS-BE, owner request 2026-11-30): the signals chosen on the Find companies step belong to the discovery RUN, not to the ICP.
-- Two fixed words at most ('expansion', 'hiring'): no free text. Grants are unchanged (users SELECT only; the server writes with the service role).
alter table public.discovery_runs
  add column if not exists signals jsonb not null default '[]'::jsonb
  check (jsonb_typeof(signals) = 'array' and jsonb_array_length(signals) <= 2);
