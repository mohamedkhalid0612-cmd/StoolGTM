-- CR-018 phase F2 (WS-BE-1): the companion's settings get three more limits. Contract: lib/contracts/linkedin.ts (LINKEDIN_LIMIT_DEFAULTS and LINKEDIN_LIMIT_CEILINGS: search_daily, search_hourly,
-- reply_check_daily). Design: project-docs/cr018-kickoff.md "F2 to F4 design addendum".
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after 20261217020000_be_cr018_tasks_find_reply.sql. Three NEW columns on `linkedin_settings`, each with
-- the default of the contract, so every existing row stays valid and an organization that never saved a value gets the default (15 searches a day, 3 an hour, 40 conversation reads a day). A person
-- can lower them to 0 (switched off) and raise them up to the ceiling (30, 6, 100) and no further: the same check, the same shape as every other limit of the table.
-- NOT checked here (code only, lib/server/linkedin-settings-service.ts, companion-claim-service.ts): the role of the caller; that the limits are counted again inside linkedin_claim_task (20261217022000).
-- ASSUMPTIONS (coordinator, please check): public.linkedin_settings exists with the columns of 20261215150000_be_cr016_linkedin_tables.sql. Idempotent: add column if not exists.

alter table public.linkedin_settings add column if not exists search_daily integer not null default 15 check (search_daily between 0 and 30);
alter table public.linkedin_settings add column if not exists search_hourly integer not null default 3 check (search_hourly between 0 and 6);
alter table public.linkedin_settings add column if not exists reply_check_daily integer not null default 40 check (reply_check_daily between 0 and 100);
