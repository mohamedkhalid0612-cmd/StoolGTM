# RLS and grants matrix (WS-SEC, Milestones 1 and 2)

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

## Remaining tables (deny-by-default placeholders until their milestone)

RLS enabled, **no policy, and no privilege for `authenticated`** (revoked in `…030200_sec_m1_grants_review.sql`). Only `service_role` can touch them. Each later milestone adds a `sec` migration with its grants and policies and extends this matrix.

| Table | Planned user access (when its milestone arrives) | Arrives | Now (all roles incl. anon) |
|-------|--------------------------------------------------|---------|-----|
| `research_runs` | Admin, Researcher queue/cancel; all read own org; status changes by server | M3 | 🕓 ⛔ |
| `run_log_entries` | Admin read all; others read own runs (FR-LOG-4); inserts by server only | M3 | 🕓 ⛔ |
| `findings` | All read own org; writes by server only | M3 | 🕓 ⛔ |
| `scores` | All read own org; writes by server only | M3/M4 | 🕓 ⛔ |
| `drafts` | All read own org; Admin, Reviewer edit/approve/reject/revoke; writes of generated text by server | M5 | 🕓 ⛔ |

## Rules for every future table

1. A migration that creates a table enables RLS in the same file (safety scan S7).
2. A `sec` migration adds **explicit grants** (ERR-CO-009: default privileges are revoked) and **org-scoped policies** `to authenticated` using `private.current_org_id()`; no `to anon` and no `using (true)` unless the statement carries a `-- allow-public` comment reviewed by the coordinator (S8).
3. `SECURITY DEFINER` functions set `search_path` (S9) and live in `private`.
4. Write actions that the PRD restricts to roles add `private.has_role(...)`.
5. The live test `tests/security/rls.test.ts` is extended with the new table (select, insert, update, delete across organizations; anon).
6. Server code using `service_role` filters by `org_id` and takes it from the authenticated session or a trusted job record, never from the request body (PRD §7.9).
