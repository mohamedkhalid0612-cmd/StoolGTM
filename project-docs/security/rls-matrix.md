# RLS and grants matrix (WS-SEC, Milestones 1 to 5)

> Owner: WS-SEC. Requirements: NFR-SEC-1, NFR-SEC-2, NFR-SEC-3, FR-REC-1, FR-LOG-1, FR-LOG-4, AC30. Migrations: `supabase/migrations/20261124030000` to `…0300_sec_m1_*.sql`.
> Offline proof: `tests/security/sql-policies.test.ts`. Live proof (needs credentials, coordinator runs it): `tests/security/rls.test.ts`.

## How isolation works

| Layer | Mechanism |
|-------|-----------|
| Roles | `anon` has **no** privilege on any application table. `authenticated` has only the privileges in the matrix. `service_role` (server and Edge Functions only) bypasses RLS by design, so every server query must still filter by `org_id` in code (NFR-SEC-1). |
| Org identity | `private.current_org_id()`: the organization of the calling user's **active** membership (null if not signed in, invited, removed, or the organization is deleted). The `private` schema is not exposed by the Data API. |
| Role identity | `private.has_role('admin' \| 'researcher' \| 'reviewer')`: true when the caller holds that role in their active organization. |
| Deny by default | RLS is enabled on all 18 tables. A table without a policy returns no rows and accepts no writes for users. |
| Defense in depth | Column-level `UPDATE` grants (organizations: `name` only; memberships: `roles`, `status` only), no `UPDATE`/`DELETE` on immutable tables, and triggers that block audit changes for every role. |
| Removal | A removed member loses access immediately: `current_org_id()` returns null the moment `memberships.status` leaves `active`. |

Legend: ✅ allowed (policy exists) · ⛔ denied (no policy or no privilege) · 🕓 later milestone (denied now) · "own org" = rows whose `org_id` equals the caller's `current_org_id()`.

## M1 tables (implemented now)

| Table | Operation | Admin | Researcher | Reviewer | Anon | Notes |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `organizations` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Created and cancelled by the server only. |
| | UPDATE | ✅ own org, column `name` only | ⛔ | ⛔ | ⛔ | `caps`, `status`, `send_after_approval` (F1), `cancel_requested_at` are server-owned; blocked by column grants. |
| `memberships` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | Roster is visible to members (members screen). |
| | INSERT / UPDATE / DELETE | ✅ own org (FR-ORG-2) | ⛔ | ⛔ | ⛔ | UPDATE limited to columns `roles`, `status`: a row can never move to another org or user. |
| `icp_versions` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | All members read the ICP. |
| | INSERT | ✅ own org, `created_by` = caller | ⛔ | ⛔ | ⛔ | FR-ICP-3: each save is a new version. |
| | UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Versions are immutable (no policy, no privilege). |
| `audit_events` | SELECT | ✅ own org (FR-LOG-4) | ⛔ | ⛔ | ⛔ | Non-admins see none directly; "own items" views go through the API. |
| | INSERT | ✅ own org, `actor` = caller | ✅ same | ✅ same | ⛔ | FR-LOG-1. Cannot forge another actor or organization. |
| | UPDATE / DELETE / TRUNCATE | ⛔ | ⛔ | ⛔ | ⛔ | Also ⛔ for `service_role`: privilege revoked **and** trigger raises. One allowed transition: FK `ON DELETE SET NULL` of `org_id`/`actor`. |
| `usage_counters` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only (caps are counted by the server, FR-CAP-3). |

## M2 tables (implemented in Milestone 2, WS-SEC)

> Migrations: `20261125030000_sec_m2_rls_policies.sql`, `…030100_sec_m2_grants.sql`, `…030200_sec_m2_attestation_guard.sql`. Source of the roles: route table in `lib/contracts/company.ts`. Offline proof: `tests/security/sql-policies-m2.test.ts`. Live proof (coordinator runs it): `tests/security/rls-m2.test.ts`.
> Principle: the server (`service_role`) performs the gate logic and writes import jobs and rows; the policies below are the second layer for anything done with a user's session. Every user-created row must belong to the caller's organization.

| Table | Operation | Admin | Researcher | Reviewer | Anon | Notes |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `import_jobs` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | Another organization's id returns 404 at the API. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only. A trigger keeps `org_id`, `attested_by`, `attested_at`, `created_at` immutable and blocks deletes even for `service_role` (attestation is evidence, FR-IMP-4). Rows vanish only with their organization (cascade). |
| `import_rows` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only, one row at a time. |
| `companies` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT | ✅ own org | ✅ own org | ⛔ | ⛔ | Manual entry. Starting status limited to `IMPORTED`, `ON_HOLD`, `DUPLICATE`, `SUPPRESSED`, `BLOCKED_EXISTING_CLIENT`: a user cannot create a company that claims to be researched. |
| | UPDATE | ✅ own org | ⛔ | ✅ own org | ⛔ | Hold and release only. Column grant: `status`, `hold_reason`, `notes`, `updated_at`. `org_id`, `domain_normalized`, `company_number`, `country` and the provenance columns never change through a session. |
| | DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Users never delete companies (no policy, no privilege). |
| `contacts` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT | ✅ own org | ✅ own org | ⛔ | ⛔ | The company must be visible to the caller, so a contact can never attach to another organization's company. |
| | UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Corrected by a new import. |
| `freemail_domains` | SELECT | ✅ signed in | ✅ signed in | ✅ signed in | ⛔ | Reference list without `org_id`. Policy `to authenticated using ((select auth.uid()) is not null)`: not `-- allow-public`, no always-true condition. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only (seeded by a BE migration). |
| `suppression_entries` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT | ✅ own org, `added_by` = caller | ⛔ | ⛔ | ⛔ | FR-SUP-1. |
| | DELETE | ✅ own org | ⛔ | ⛔ | ⛔ | Entries are added or removed, never edited (no UPDATE). |
| `client_entries` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT / DELETE | ✅ own org | ⛔ | ⛔ | ⛔ | No UPDATE. |
| `holds` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT | ✅ own org | ⛔ | ✅ own org | ⛔ | Reason must be `MANUAL`, `placed_by` = caller, company in the caller's organization. Automatic holds (`PERSONAL_DATA_RISK`, `REGION_RULES_UNKNOWN`) come from the server only. |
| | UPDATE (release) | ✅ own org | ⛔ | ✅ own org | ⛔ | Only an open hold; column grant `released_by`, `released_at`; `released_by` = caller. |
| | DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Holds are history. |

Database rules proved by direct tests (live, as the server): `unique (org_id, domain_normalized)` (FR-DUP-1), `companies_org_company_number` partial unique index (FR-DUP-3), the `contacts.email` CHECK, lower-case CHECKs on list values, and the unique entry per organization.

## M3 tables (implemented in Milestone 3, WS-SEC)

> Migrations: `20261126030000_sec_m3_rls_policies.sql`, `…030100_sec_m3_grants.sql`, `…030200_sec_m3_consistency_guard.sql`. Source of "who writes what": the header of `lib/contracts/run.ts` (ERR-CO-025). Offline proof: `tests/security/sql-policies-m3.test.ts`, `tests/security/safety-scan-m3.test.ts`. Live proof (coordinator runs them): `tests/security/rls-m3.test.ts` (tables), `tests/security/queue-m3.test.ts` (queue), `tests/security/routes-m3.test.ts` (routes, needs the running app).
> Principle: **users read, the server writes.** Starting, cancelling and retrying a run are server routes that check the role in code (admin, researcher) and write with the service role, organization id from the verified session or the claimed run. There is **no insert, update or delete policy** on any of these tables and `authenticated` holds `SELECT` only, so a user session cannot write them even by calling the Data API directly.

| Table | Operation | Admin | Researcher | Reviewer | Anon | Notes |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `research_runs` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | Another organization's run is 404 at `/api/runs/[id]`. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only (start, claim, status, `cancel_requested`, counters of pages and attempts). The role check for start, cancel and retry (admin, researcher) is in the route. |
| `run_log_entries` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | All roles read the log of their organization's runs. It holds URLs, status and robots decisions, never page text (FR-LOG-5), so the PRD's "others see their own items" (FR-LOG-4) is not applied here: see SEC-F12. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only. A trigger caps a line (event 100, url 2000, details 4000 characters) as a last backstop for FR-LOG-5. |
| `findings` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only (M4 extraction). Database CHECKs: `verified_has_provenance` (FR-PRV-2), snippet at most 300 characters (FR-RES-6). |
| `usage_counters` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | Policy from sec M1; grants restated in sec M3. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only (`increment_usage_counter` is executable by `service_role` only). |

**Defence in depth for server writes.** The service role bypasses RLS, and a foreign key only proves a row exists, not that it belongs to the same organization. Trigger `private.m3_check_org_consistency()` (SECURITY DEFINER, empty `search_path`, not executable by API roles) makes the database refuse, for every role: a run whose `org_id` differs from its company's; a log line whose `org_id` differs from its run's; a finding whose `org_id` differs from its company's, or whose run belongs to another organization or company.

**Database rules proved by direct tests (live, as the server):** one active run per company (`research_runs_one_active`, FR-DUP-5), `attempts` 0 to 3 (NFR-REL-2), `pages_fetched` 0 to 10 (FR-RES-1), the nine run statuses, `verified_has_provenance`, the six finding labels, `robots_decision` three values, usage counters non-negative with a known metric and one row per organization, period and metric.

### Research queue (WS-AI migration `*_ai_m3_*.sql`, reviewed by WS-SEC)

| Object | Who may use it | Reviewed |
|--------|----------------|----------|
| `public.enqueue_research_run(uuid)`, `public.research_queue_read(int, int)`, `public.research_queue_delete(bigint)`, `public.research_queue_archive(bigint)` | `service_role` only (revoked from `public`, `anon`, `authenticated`; SECURITY DEFINER with empty `search_path`) | Offline test `sql-policies-m3.test.ts` reads the AI migration; live test `queue-m3.test.ts` calls each as `anon` and `authenticated` and expects a refusal |
| `public.research_wake_worker()` (the cron target) | nobody through the API; runs inside the database as the cron job owner. Reads the worker URL and secret from the Vault, calls `net.http_post` once, at most 3 times per tick | Offline test (no `anon`/`authenticated` grant, no literal URL or secret); live test |
| schemas `pgmq`, `cron`, `net`, `vault` | not exposed by the Data API; grants on `pgmq` revoked from `anon` and `authenticated` | Live test: `schema(...).from(...)` as `anon` and `authenticated` is refused for the queue table, `cron.job`, the pg_net queue and the Vault |
| Edge Function `research-company` | called by the database with the header `x-worker-secret` (function secret `RESEARCH_WORKER_SECRET`); uses the service role from its environment | Offline review test runs when `supabase/functions/**` exists: no literal keys, no `NEXT_PUBLIC_*`, the secret is checked (401 or 403), nothing secret is logged or returned, no wildcard CORS |

## M4 tables (implemented in Milestone 4, WS-SEC)

> Migrations: `20261127030000_sec_m4_rls_policies.sql`, `…030100_sec_m4_grants.sql`, `…030200_sec_m4_consistency_guard.sql`. Source of "who writes what": the header of `lib/contracts/evidence.ts` (ERR-CO-025). Offline proof: `tests/security/sql-policies-m4.test.ts`, `injection-m4.test.ts`, `safety-scan-m4.test.ts`. Live proof (coordinator runs them): `tests/security/rls-m4.test.ts` (tables, direct SQL rules), `tests/security/routes-m4.test.ts` (routes, needs the running app).
> Principle: **users read, the server writes.** The extraction (executor) writes findings and the score; the **conflict resolution** route (`POST /api/companies/[id]/resolution`) checks the role (admin or reviewer) in code, takes the organization id from the verified session, and writes with the service role: it marks the chosen finding `CHOSEN`, the other `REJECTED`, saves the new score and writes the audit event. The database therefore needs **no user write grant and no insert, update or delete policy** for the resolution, and `authenticated` holds `SELECT` only on both tables, table-level, so a column WS-BE adds later (`findings.resolution`; `scores.run_id`, `status`, `reason`, `usable_facts`) cannot carry a user write privilege.

| Table | Operation | Admin | Researcher | Reviewer | Anon | Notes |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `findings` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | Policy from sec M3, restated in sec M4. Includes the `resolution` column. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only (service role). Database CHECKs: `verified_has_provenance` (FR-PRV-2), snippet at most 300 characters (FR-RES-6), six label values, five signal types, `resolution` null, `CHOSEN` or `REJECTED`. Trigger from sec M3 refuses a finding whose organization differs from its company's or run's. |
| `scores` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | New policy `scores_select_own_org`. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only. One current row per company (`scores_one_per_company`, WS-BE). Trigger `private.m4_check_scores_consistency()` (SECURITY DEFINER, empty `search_path`, not executable by API roles): `org_id` must equal the company's organization, `run_id` (when set) must belong to the same organization and company, criteria at most 20000 characters of JSON, summary 2000, reason 300: a score holds ids and one-sentence explanations, not page text. |

**Functions (WS-BE, reviewed by WS-SEC):** `public.replace_company_findings(uuid, uuid, uuid, jsonb, boolean)` and `public.apply_conflict_resolution(uuid, uuid, uuid, uuid[])` are `SECURITY INVOKER` with an empty `search_path`, revoked from `public`, `anon` and `authenticated`, executable by `service_role` only. Both take the organization id as a parameter and filter by it; the caller (server) passes the verified organization id, never a value from the request body. The first checks that the run belongs to that organization and company before it deletes or inserts.

**Cross-organization routes:** `GET /api/companies/[id]/findings`, `GET /api/companies/[id]/score` and `POST /api/companies/[id]/resolution` answer 404 (the same body as for an id that does not exist) for another organization's company (NFR-SEC-2); proved live by `routes-m4.test.ts`. A researcher gets 403 on the resolution route, an anonymous caller 401.

**Database rules proved by direct tests (live, as the server):** `verified_has_provenance` (each of the three missing fields, and an update that strips one), snippet at most 300 characters (300 accepted, 301 refused), the six labels, the five signal types, `resolution` values, `scores.status` values, `scores.reason` at most 300 characters, `usable_facts` not negative, one score per company, the score consistency trigger.

## M4c: icp_versions new columns (CR-007, WS-SEC)

> Migrations: `20261128030000_sec_m4c_icp_grants.sql`, `…030100_sec_m4c_icp_guard.sql`. Source of "who writes what": `lib/contracts/icp.ts` and `m4c-kickoff.md` decision 1 (labels are set by the server). Offline proof: `tests/security/sql-policies-m4c.test.ts`, `icp-m4c.test.ts`, `icp-prompt-m4c.test.ts`. Live proof (coordinator runs it): `tests/security/rls-m4c.test.ts`.
> **Finding fixed:** sec M1 gave `authenticated` table-level INSERT on `icp_versions` (admin policy). Columns added by M4c (`profile`, `analysis`, `complete`) would have been covered, so an admin could have written `VERIFIED_ON_SITE` with a made-up quote through the Data API and bypassed the server's relabelling. Sec M4c replaces it with a column-level INSERT on the pre-M4c columns only.

| Table | Operation | Admin | Researcher | Reviewer | Anon | Notes |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `icp_versions` | SELECT (all columns) | ✅ own org | ✅ own org | ✅ own org | ⛔ | Unchanged policy; covers `profile`, `analysis`, `complete`. |
| | INSERT `org_id, version, criteria, freshness_months, created_by, source, evidence` | ✅ own org, `created_by` = caller | ⛔ | ⛔ | ⛔ | Manual-criteria path kept. |
| | INSERT `profile`, `analysis`, `complete` | ⛔ | ⛔ | ⛔ | ⛔ | Server only (service role, organization id from the verified session). No column privilege. |
| | UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Immutable. |

**Guard trigger** `private.m4c_check_icp_versions()` (SECURITY DEFINER, empty `search_path`, not executable by API roles, `before insert`): every profile item is `VERIFIED_ON_SITE` or `FROM_YOU` (no AI label); a verified item and a verified customer type have a quote and a page; quotes and item texts at most 300 characters; offering at most 10 items, other lists at most 6; `profile` and `analysis` objects of at most 60000 characters; `complete = true` needs a customer industry and a country. It reads the new columns through `to_jsonb(new)`, so it works before and after the WS-BE columns exist.

**Cross-organization:** `base_version` is read inside the caller's organization; another organization's version number answers 404 with the same body as a number that exists nowhere (proved offline against the fake store once WS-BE is merged, live in `rls-m4c.test.ts`).

## M4d: offers and offer_selections (CR-007 stage 2, WS-SEC)

> Migrations: `20261129030000_sec_m4d_offers_grants.sql`, `…030100_sec_m4d_offers_guard.sql` (after the WS-BE table migration `20261129010000_be_m4d_offers.sql`). Source of "who writes what": `lib/contracts/offers.ts` and `m4d-kickoff.md` decisions 4, 10, 11. Offline proof: `tests/security/sql-policies-m4d.test.ts`, `offers-m4d.test.ts`. Live proof (coordinator runs it): `tests/security/rls-m4d.test.ts`.
> Principle: **users read, the server writes.** The label (`GUARANTEE_LABEL`) and `requires_approval` sit inside `offers.content` and are set by the server. If a user could write `offers`, they could store a guarantee without approval or with another label. So `authenticated` holds SELECT only, table level, and there is no insert, update or delete policy.

| Table | Operation | Admin | Researcher | Reviewer | Anon | Notes |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `offers` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | Policy `offers_select_own_org` (WS-BE). |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server only (service role, organization id from the verified session). Admin-only generate, edit and select are enforced in the routes (403). |
| `offer_selections` | SELECT | ✅ own org | ✅ own org | ✅ own org | ⛔ | Policy `offer_selections_select_own_org` (WS-BE). |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Server inserts only; the service role has no UPDATE or DELETE (insert-only history). |

**Guard triggers (SECURITY DEFINER, empty `search_path`, not executable by API roles):** `private.m4d_check_offers()` (before insert or update on `offers`): kind is one of the three; content is an object of at most 20000 characters and, when it names a kind, the same one; NO_BRAINER_A and NO_BRAINER_B need `risk_reversal` with `requires_approval = true` (boolean), the fixed label and 1 to 6 non-empty conditions (a regular offer that carries a risk reversal follows the same rule). `private.m4d_check_offer_selections()` (before insert): the offer id must exist for the same organization and ICP version (`offer_id` is not a foreign key because a regenerate replaces the row). Wording rules (revenue, rankings, unlimited liability, invented numbers) are checked in code by `lib/ai/offer-guard.ts`, not in SQL.

**Both migrations are safe if the tables do not exist** (each statement sits behind `to_regclass`) and idempotent; re-run them after the BE migration if they ran first. Order in the repo already puts BE before SEC.

## CR-012: notification_cursors and notification_reads, the bell's read state (WS-SEC)

> Migrations: `20261208030000_sec_cr012_notifications_grants.sql`, `…030100_sec_cr012_notifications_guard.sql` (after the WS-BE table migration `20261208010100_be_cr012_notifications.sql`). Source: `cr012-kickoff.md` decisions 3 and 4, plan 4.3 and 4.6, AC68, `lib/contracts/notifications.ts`. Offline proof: `tests/security/sql-policies-cr012.test.ts`, `tests/security/notifications-cr012.test.ts`, `lib/server/cr012-notifications-api.test.ts`. Live proof (coordinator runs it): `tests/security/rls-cr012.test.ts`.
> Principle: **server only, one person in one organization.** Read state is personal (decision 4) and the routes are open to every role, so no user session needs the tables: `authenticated` and `anon` hold no privilege and there is no policy (deny by default). The routes use the service role and take the organization and the person from the verified session; every query filters by both. Events themselves are not stored: they are read from the business tables, which keep their own policies above.

| Table | Operation | Admin | Researcher | Reviewer | Anon | Service role (server only) |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `notification_cursors` (`org_id`, `user_id`, `read_all_at`) | SELECT / INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE. No DELETE: the cursor only moves forward (the store's update is conditional on `read_all_at` < the new time); rows go with the organization or the person (cascade). |
| `notification_reads` (`org_id`, `user_id`, `event_key`, `event_at`, `read_at`) | SELECT / INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE, DELETE (mark all as read prunes the reads it covers). |

**Guard trigger** `private.cr012_check_notification_owner()` (SECURITY DEFINER, empty `search_path`, not executable by API roles, `before insert or update` on both tables), so even a server bug cannot store read state for the wrong person: the person must hold an **active** membership of the row's organization (a member of another organization, an invited or removed member, or no person is refused); `org_id` and `user_id` never change on update; on `notification_reads` the key is `kind:uuid` with one of the ten kinds of `NOTIFICATION_KINDS` (the tenth, `follow_up_due`, was added by `20261215050000_sec_cr015_bell_follow_up_guard.sql`, which replaced the function; the original file lists nine) and a lower-case uuid (the contract's `NotificationKey`; the offline test compares the two lists). It reads the row through `to_jsonb(new)`.

**Cross-organization:** `POST /api/notifications/read` with a key that names another organization's row (any of the ten kinds; the kind names the table, `follow_up_due` names `outreach_messages`) answers 404 with the same body as an unknown key, writes nothing (not even the batch's good keys) and audits `CROSS_ORG_ACCESS_DENIED` with target type `notification` and the key only (no name). The list reads only the caller's organization; a body naming `org_id` or `user_id` is refused (400), a query naming them is ignored. The bell never reads the audit log (admins only, FR-LOG-4).

**Both migrations are safe if the tables do not exist** (each statement sits behind `to_regclass`) and idempotent; re-run them after the BE migration if they ran first.

## M5: drafts (WS-SEC)

> Migration: `20261210030000_sec_m5_drafts_guard.sql` (one file: deny-by-default grants and the guard trigger, no policy; after the WS-BE column migration in block `20261210010000`). **Written, not applied**: the coordinator applies it after the owner's yes (dry run first). Source of "who writes what": `lib/contracts/draft.ts` and `m5-kickoff.md` decisions 8 to 13. Offline proof: `tests/security/sql-policies-m5.test.ts`, `drafts-m5.test.ts`. Live proof (coordinator runs it after the migrations are applied and WS-BE and WS-FE are merged): `tests/security/rls-m5.test.ts`. Review: `m5-security-review.md`.
> Principle: **the server reads and writes, a signed-in user does neither** (coordinator ruling 18a, 2026-12-10; the first draft of this migration gave members a read policy and it was removed). A draft is the text a Reviewer approves and a person later sends from their own mailbox, and the row names who asked for it and who approved it. Every read goes through the routes (all roles may read the queue and a draft; the API applies the role and never returns a user id), approve, reject, revoke, edit, copy and export are role checks in the routes (Reviewer or Admin; a Researcher gets 403 and a `ROLE_DENIED` audit row), generating a draft is Researcher or Admin only (PRD §5.2), and every read and write uses the service role with the organization id from the verified session. The database has **no policy** on `drafts`, grants nothing to `anon` or `authenticated`, and keeps row level security on, so no member, not even an Admin, can read or change a draft through the Data API.

| Table | Operation | Admin | Researcher | Reviewer | Anon | Service role (server only) |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `drafts` | SELECT | ⛔ | ⛔ | ⛔ | ⛔ | SELECT. No policy exists, so a Data API read answers nothing (or a permission error); the routes read for every role. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE, DELETE (the 12 month retention delete of NFR-PRIV-2 needs DELETE; no TRUNCATE, REFERENCES or TRIGGER). |

**Guard trigger** `private.m5_check_drafts()` (SECURITY DEFINER, empty `search_path`, not executable by API roles, `before insert or update`, reads the row through `to_jsonb(new)` and `to_jsonb(old)`), so even a server bug cannot store what must never exist:

| Rule | What the database refuses | Source |
|------|---------------------------|--------|
| (c) No SENT | The state `SENT`, on insert and on update, from every state. | P1, F1 off, AC29 |
| (a) State machine | A state move that `DRAFT_TRANSITIONS` does not allow. The trigger holds the table as `v_moves` (one `FROM>TO` per edge); the offline test compares it with the contract in both directions and over all 144 pairs. A new row may only start in a production state (`GENERATING`, `VALIDATING`, `REGENERATING`, `EDITED`, `DRAFT_READY`, `NEEDS_RESOLUTION`), never in `APPROVED`, `EXPORTED`, `REJECTED`, `REVOKED`, `VOIDED` or `SENT`. | FR-APR-1, decision 8 |
| (b) Approved text is fixed | A change of `subject`, `segments` or `evidence` once the draft is `APPROVED`, `EXPORTED` or `REJECTED` (also in the statement that moves it there), and after `REVOKED`, `VOIDED` or `NEEDS_RESOLUTION`. An edit is a new row (version n+1). | FR-APR-1, AC64 |
| Approval record | An `APPROVED` or `EXPORTED` draft always has `approved_by` and `approved_at`. Entering `APPROVED` needs an **active** reviewer or admin of the draft's own organization as approver. | FR-LOG-3, P7, AC27 |
| Germany | Entering `APPROVED` for a company whose country is `DE` needs `consent_confirmed_by` and `consent_confirmed_at`. | F5, AC28 |
| Rejection | `REJECTED` needs a reason of at least 3 characters (the contract's `RejectDraftInput`). | decision 9 |
| Ready means checked | `DRAFT_READY` needs `validator_result.passed = true`. | FR-DRF-4, AC25 |
| Own organization | A new draft belongs to a company of its own organization; a recorded requester is an active member of it. `id`, `org_id`, `company_id`, `version` and `created_at` never change; `requested_by` never changes once set. | P8, F8 |

Not in SQL (code only): the wording rules V1 to V6, that cited facts exist, that the validator result belongs to the text beside it (an edit creates a new row that is checked again), the Germany country beyond `companies.country`, rate limits, and deletes. No draft text appears in any guard message (names of states and columns only).

## CR-014: draft_persona_scores (WS-SEC)

> Migrations: the table comes from `20261211010000_be_cr014_draft_persona_scores.sql` (WS-BE: RLS on, no policy, no grant to `anon` or `authenticated`) and the guard from `20261211030000_sec_cr014_persona_scores_guard.sql` (WS-SEC, one file, sorts after it). **Applied to the cloud dev project on 2026-12-11** after the owner's separate yes (the dry run listed exactly these two files; afterwards the dry run reports "up to date"). First live run of `tests/security/rls-cr014.test.ts`: 20 passed, 5 skipped (the 5 route tests need a running app server and are run separately). Read-only check afterwards: 0 rows in the table, `draft_persona_scores_guard` present, row security on.
> Principle (same as drafts, ruling 18a): **the server reads and writes, a signed-in user does neither.** A scoring holds what AI "readers" said about a draft: an AI hypothesis, advisory only, never a gate. Every read goes through the server routes (roles applied, organization id from the verified session).

| Table | Operation | Admin | Researcher | Reviewer | Anon | Service role (server only) |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `draft_persona_scores` | SELECT | ⛔ | ⛔ | ⛔ | ⛔ | SELECT. No policy exists, so a Data API read answers nothing (or a permission error); the routes read for every role. |
| | INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE, DELETE, but the guard below refuses a hand DELETE (only a cascade from the draft or the organization removes a row). |

**Guard trigger** `private.cr014_check_persona_scores()` (SECURITY DEFINER, fixed `search_path`, `before insert or update or delete`, reads the row through `to_jsonb(new)` and `to_jsonb(old)`):

| Rule | What the database refuses |
|------|---------------------------|
| Starts PENDING | An insert that is not PENDING with no result, no failure and no scored time; an attempt outside 1 to 3. |
| Own draft and version | A draft that does not exist, belongs to another organization, or whose version differs from `draft_version`; a draft not in DRAFT_READY, EDITED or APPROVED; a draft with a newer version (only the newest is scored). |
| Real requester | A `requested_by` who is not an active member of the row's organization. |
| Final rows | Any state move except PENDING to READY or PENDING to FAILED; any change to a READY or FAILED row; a change of `id`, `org_id`, `draft_id`, `draft_version`, `attempt`, `automatic` or `created_at` ever. |
| Result shape | `result` present and shaped like `PersonaScoreResult` exactly when READY; `failure` present exactly when FAILED. |
| No hand delete | A DELETE while the draft and the organization exist and it is not part of a cascade (a hand delete would reset the three-scorings-per-version limit, which is counted from the rows). |

Not in SQL (code only): that the numbers were computed by `computePersonaResult` (SQL checks shape and ranges, not arithmetic or the band thresholds), the caller's role, the rate limit beyond the hard cap, the wording of the failure text and of the persona comments. Tests: `tests/security/cr014-sql-guard.test.ts` (offline), `tests/security/rls-cr014.test.ts` (live, needs credentials and the applied migrations).

## CR-015: outreach_messages, campaigns and campaign_companies (WS-BE and WS-SEC)

> Migrations (all applied to the development project on the owner's yes, 2026-12-15): `20261215010000_be_cr015_outreach_messages.sql`, `20261215030000_sec_cr015_outreach_guard.sql`, `20261215050000_sec_cr015_bell_follow_up_guard.sql` (replaces the bell guard function: ten kinds), `20261215070000_be_cr015_campaigns.sql`, `20261215090000_sec_cr015_campaigns_guard.sql` (replaces the outreach guard function with one added campaign rule). Principle: **server only.** Row level security is on, there is no policy, and no table privilege goes to `anon`, `authenticated` or `public`; every read and write is made by the server with the service role and the organization id from the verified session (as for `drafts`, ERR-CO-025).

| Table | Operation | Admin | Researcher | Reviewer | Anon | Service role (server only) |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `outreach_messages` | SELECT / INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE, DELETE. Guard: an EXPORTED draft of the same organization and company; identity columns never change; a campaign of the same organization, set only at insert, afterwards only to null (the foreign key's ON DELETE SET NULL) |
| `campaigns` | SELECT / INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE, DELETE. Guard: channel and status lists, a new campaign is ACTIVE, ARCHIVED is final, an archived campaign keeps its channel, identity columns never change; name 1 to 80 trimmed characters without control characters, unique per organization ignoring case |
| `campaign_companies` | SELECT / INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE, DELETE. Guard: campaign and company of the row's organization, a new member only into an ACTIVE campaign (the campaign row is locked FOR SHARE), a removal is final and never from an archived campaign, `active` only goes true to false; a partial unique index keeps a company in at most ONE active campaign; an AFTER trigger frees the members in the same transaction when a campaign is archived |

**Routes** (checked live, `tests/security/rls-cr015.test.ts`, `rls-cr015-campaigns.test.ts`, `rls-cr012.test.ts`): reads open to every role of the organization, writes to Reviewer and Admin (a Researcher gets 403 and exactly one ROLE_DENIED audit row); a cross-organization id on any of these routes answers 404 with the body of an unknown id and is audited CROSS_ORG_ACCESS_DENIED in the caller's log only; a bulk add with one foreign company id writes nothing. Audit rows carry ids, counts and what changed, never a message, a campaign name or a company name.

### CR-015 phase D: `drafts` follow-up columns (WS-BE and WS-SEC)

> Migrations applied to the development project on the owner's yes, 2026-12-15: `20261215110000_be_cr015_followup_drafts.sql` (columns `sequence smallint not null default 1` and `parent_draft_id uuid` referencing `drafts(id)` with no cascade; checks `drafts_sequence_chk` and `drafts_follow_up_chk`; partial index `drafts_parent_draft_idx`; unique key `drafts_company_sequence_version_key (company_id, sequence, version)` replacing `drafts_company_id_version_key`; `edit_draft_version` re-created so the newest-version check and the copy are per sequence) and `20261215130000_sec_cr015_followup_guard.sql` (a new `create or replace` of `private.m5_check_drafts()`, the applied M5 body plus one block between `-- >>> CR-015 phase D` markers; trigger `drafts_m5_guard` restated identically). The table keeps its M5 posture: row security on, no policy, service role only (see the M5 section). Read back on 2026-12-15: both functions have an empty search path, no execute grant to PUBLIC, anon or authenticated; the 11 existing drafts are all sequence 1.

| Rule (guard, INSERT) | Effect |
|------|--------|
| `sequence` is 1 or 2 | any other value refused |
| A first message (sequence 1) has no parent | refused otherwise |
| A follow-up (sequence 2) has a parent of the same organization and company, sequence 1, state EXPORTED, with an outreach record (marked sent) whose outcome is empty or NO_REPLY | each missing part refused |
| UPDATE | `sequence` and `parent_draft_id` never change |

Checked live in `tests/security/rls-cr015-followup.test.ts` (18 cases: the Data API cannot write, every guard refusal, the catalog read-back, two simultaneous follow-up requests give 201 and 409 with no duplicate version).

## CR-016 phase E1: the LinkedIn companion's six tables and one column (WS-BE and WS-SEC)

> Migrations applied to the development project on the owner's yes, 2026-12-15 (read back afterwards): `20261215150000_be_cr016_linkedin_tables.sql` (six tables, `outreach_messages.source` with two checks, the claim and pairing functions), `20261215170000_sec_cr016_linkedin_guard.sql` (five guard functions and triggers, the outreach guard restated with one marked block) and `20261215190000_be_cr016_claim_clock_fix.sql` (replaces the claim function so that every recorded claim counts). Row security is ON for all six tables with NO policy; privileges go to `service_role` only; the guard functions are `security definer` with an empty search path and no execute grant to anyone; the two public functions are `security invoker`, empty search path, execute for `service_role` only (revoked from public, anon and authenticated).

| Table | Operation | Admin | Researcher | Reviewer | Anon | Service role (server only) |
|-------|-----------|:-----:|:----------:|:--------:|:----:|-------|
| `outreach_contacts` | SELECT / INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE, DELETE. Guard: a new contact is NOT_CONNECTED with no request date, company of the row's organization, at most 10 per company (company row locked), identity columns never change, only the listed state moves, a move needs a connection time that is not earlier than the old one, the request date never goes back (unless the profile link changed in the same statement) |
| `companion_devices` | SELECT / INSERT / UPDATE | ⛔ | ⛔ | ⛔ | ⛔ | SELECT, INSERT, UPDATE (no delete: a device is revoked, never deleted; its tasks and the organization cascade). Guard: not revoked at insert, identity columns and the token hash never change, a revoked device never comes back. Only the SHA-256 of the token is stored |
| `companion_pairings` | SELECT / INSERT / UPDATE / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | Guard: unused at insert, identity columns never change, a used code stays used. Only the hash of the code is stored |
| `companion_pairing_failures` | SELECT / INSERT / DELETE | ⛔ | ⛔ | ⛔ | ⛔ | One time per wrong code and nothing else; 300 in 10 minutes lock pairing for everyone with the answer of a wrong code; purged after a day |
| `linkedin_settings` | SELECT / INSERT / UPDATE | ⛔ | ⛔ | ⛔ | ⛔ | One row per organization (key `org_id`). Guard: known time zone, limits inside the ceilings, window start before end, pause reasons |
| `linkedin_tasks` | SELECT / INSERT / UPDATE | ⛔ | ⛔ | ⛔ | ⛔ | Guard: every state move of the contract's table and no other, an ended task is immutable, a MESSAGE needs an APPROVED draft of the same version, company and organization and a CONNECTED contact (or WAITING), a claim needs an active device of the same organization, a really claimed MESSAGE never goes back to QUEUED (a rehearsal claim may). Unique indexes: one live MESSAGE per draft (also after DELIVERY_UNKNOWN), one open CONNECT and one open CHECK per contact, one CLAIMED task per device. Tasks cascade with company, contact, draft, device and organization |
| `outreach_messages.source` | column | read like the table | | | | `person` or `companion` (check); never changes; a companion row needs a CLAIMED, non-rehearsal MESSAGE task of the same draft and organization at insert; a companion row is always a LinkedIn row |

**Functions:** `public.linkedin_claim_task` (one transaction per claim: locks the settings row then the task row, counts the day, week, hour and last claim of ANY time, refuses over a limit, and either claims or records a rehearsal) and `public.companion_pair_device` (uses a code once, creates the device with the token hash, counts wrong codes). Both are callable by the service role only; checked live that anonymous, signed-in users and the other organization cannot call them.

**Routes** (checked live, `tests/acceptance/CR016-E03.test.ts`): Admin and Reviewer manage contacts and tasks, a Researcher reads settings and usage only, only an Admin changes settings, pauses or resumes, switches the kill switch, creates pairing codes and revokes devices; a cross-organization id on any route answers 404 with the body of an unknown id and one audit row. The four companion routes accept only a device token and no dashboard route accepts one; a missing, malformed, unknown or revoked token gets one and the same 401 with no audit row.

Checked live in `tests/security/rls-cr016.test.ts` (40 cases): the Data API cannot read or write any of the six tables or call the two functions (anonymous, each role, the other organization), every guard refusal, the four unique indexes, the outreach guard, pairing (once, expiry, the 300 lock and its answer), two simultaneous claims over several rounds (never two for a limit of 1, also when the second call carries an earlier time), foreign-key cascades (a company or organization with claimed and delivery-unknown tasks deletes), and the database-catalog read-back.

## Remaining tables

None. CR-014 adds a 19th, `draft_persona_scores` (server-only, applied to the dev project on 2026-12-11). With M5 every one of the 18 tables has its grants, its read policy where users need one (`drafts` needs none: the server reads it), and its server-only write rule. Tables added later follow the rules below.

## Rules for every future table

1. A migration that creates a table enables RLS in the same file (safety scan S7).
2. A `sec` migration adds **explicit grants** (ERR-CO-009: default privileges are revoked) and **org-scoped policies** `to authenticated` using `private.current_org_id()`; no `to anon` and no `using (true)` unless the statement carries a `-- allow-public` comment reviewed by the coordinator (S8).
3. `SECURITY DEFINER` functions set `search_path` (S9) and live in `private`.
4. Write actions that the PRD restricts to roles add `private.has_role(...)`.
5. The live test `tests/security/rls.test.ts` is extended with the new table (select, insert, update, delete across organizations; anon).
6. Server code using `service_role` filters by `org_id` and takes it from the authenticated session or a trusted job record, never from the request body (PRD §7.9).
