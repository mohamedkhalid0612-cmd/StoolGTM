# Security findings (WS-SEC)

> Findings WS-SEC could not or should not fix inside its own files. Severity: HIGH / MEDIUM / LOW. Status: OPEN until the coordinator decides.

## SEC-F01: Policies assume server code uses the session for user-facing reads · MEDIUM · OPEN
`service_role` bypasses RLS. Any API route that uses the secret key for a user's request must filter by `org_id` from the authenticated session and return 404 for other organizations (NFR-SEC-1/2). **Recommendation:** WS-BE reads/writes M1 tables with the user's session client where possible (so RLS is the second layer) and uses the secret key only for sign-up (creating the organization and first admin membership, writing `ORG_CREATED`) and invitations. QA acceptance AC30 should assert both layers.

## SEC-F02: No protection against removing or demoting the last active admin · MEDIUM · OPEN
Policies let an admin update/delete memberships of their own organization, including their own. An organization could be left with no admin (self lock-out; not a cross-tenant leak). **Recommendation:** WS-BE enforces "at least one active admin" in `lib/domain` (and the coordinator may ask WS-SEC for a database trigger in a later sec migration).

## SEC-F03: Audit rows of deleted test or cancelled organizations stay (org_id becomes NULL) · LOW · ACCEPTED BY DESIGN
`audit_events` is append-only, so rows cannot be deleted; deleting an organization or user nulls `org_id`/`actor` (the only allowed update). The live test writes only a handful of rows tagged `details.test_run`. **Recommendation:** the account-deletion policy (PRD FR-ORG cancellation, M7) decides retention of audit rows; do not add a delete path without an owner decision.

## SEC-F04: Non-admins cannot read audit events, although FR-LOG-4 says "others see their own items" · LOW · OPEN
The brief for M1 makes the audit log admin-only in the database. **Recommendation:** if the UI needs "my activity", serve it through an API route (server filters `actor = session user`) or add a policy `actor = auth.uid()` in a later sec migration after a coordinator decision.

## SEC-F05: Live tests not run by WS-SEC · INFO
WS-SEC has no credentials by design. `tests/security/rls.test.ts` is correct by review and skips cleanly without them. The coordinator must apply the sec M1 migrations to the dev project (owner confirmation) and run it; see the PR description.

## SEC-F06: Column grants couple to column names · LOW · OPEN
`grant update (name)` on `organizations` and `update (roles, status)` on `memberships` follow the M0 schema. If WS-BE renames those columns in its block, the sec migration fails at apply time (visible, not silent). **Recommendation:** BE tells the coordinator before renaming; new editable columns require a sec grant.

## SEC-F07: CSV and spreadsheet formula injection · MEDIUM · RULE DEFINED (applies from M2 import; enforced at export)
**Finding.** Imported cells (company name, notes, contact role, email) can start with `=`, `+`, `-`, `@`, a tab or a carriage return, for example `=HYPERLINK("http://evil.example","x")`. Stored as text they are harmless. The risk appears when data leaves the product in CSV or XLSX (export in M5 and later, any "download list" feature): Excel, LibreOffice and Google Sheets run such a cell as a formula (data exfiltration, link to a hostile site, DDE command in older Excel).
**Rule (FR-IMP-7, NFR-SEC-1).**
1. **Import:** store the value exactly as given. Do not strip, rewrite or reject a row only because a cell starts with one of these characters (legitimate names such as `-Bar Ltd` or `+44 Tools` exist). The value is DATA: never evaluated, never used as an instruction, never rendered as HTML (React text only; notes shown as plain text).
2. **Export:** every string cell written to a CSV or spreadsheet passes through `neutralizeCell` / `toSafeCsvCell` (`lib/security/csv.ts`): a cell whose first visible character is `=`, `+`, `-`, `@`, or that starts with a tab or CR gets a leading `'`. Numbers are written as numbers, not strings. Quoting follows RFC 4180.
3. **No formula engine:** we never open a user file with a spreadsheet library that evaluates formulas; papaparse only splits text.
4. **Database:** nothing to change; the CHECK constraints do not interpret content.
**Evidence:** `tests/security/csv-injection.test.ts` (helper, round trip through papaparse, hostile import row).
**Owner action:** WS-BE (and any future export code, M5) must call `toSafeCsvCell` for every exported text cell. Today M2 has no export, so no code path is exposed yet. WS-QA includes formula cells in the import fixture and asserts they are stored unchanged and shown as text.

## SEC-F08: Gate decisions are the server's, but a session can still create or hold companies · LOW · OPEN
Policies allow admin and researcher to insert companies (manual entry) and admin and reviewer to change `status` and `hold_reason` with a session client. The database limits the starting status of an insert and the columns of an update, but it cannot re-run the suppression, client and duplicate gates. **Recommendation:** WS-BE performs all M2 writes that depend on gates (import, manual entry, suppression upload) with the service client after checking the session role in code, and uses the session client only for reads, so RLS is the second layer. Same note as SEC-F01.

## SEC-F09: `freemail_domains` readable by every signed-in user · INFO · ACCEPTED BY DESIGN
The list is public knowledge (common free-mail providers) and has no `org_id`. Readable by `authenticated` only; no write for users; anon sees nothing.

## SEC-F10: M2 live tests not run by WS-SEC · INFO
`tests/security/rls-m2.test.ts` skips without credentials. The coordinator applies the sec M2 migrations (after the BE migrations, including the `freemail_domains` seed) and runs it. Until then the live behaviour of the M2 policies is UNVERIFIED.

## SEC-F11: M3 live tests not run by WS-SEC · INFO
`tests/security/rls-m3.test.ts`, `queue-m3.test.ts` and `routes-m3.test.ts` skip without credentials (the routes suite also needs `APP_BASE_URL`). The coordinator applies the ai and sec M3 migrations after the owner says yes, then runs them. `queue-m3.test.ts` skips cleanly while the AI migration is not applied. Until then the live behaviour of the M3 policies, the consistency trigger and the queue closure is UNVERIFIED.

## SEC-F12: Run log is readable by every role of the organization, FR-LOG-4 says "others see their own items" · LOW · OPEN (decision)
The M1 placeholder said "admin reads all, others read own runs". The M3 brief (and the contract header) say members read their organization's rows. The M3 run log holds URLs (host and path), HTTP status and robots decisions, never page text (FR-LOG-5, scan rule S12, trigger size cap), and the run itself is visible to all roles, so the policy is `org_id = current_org_id()` with no role test. **Recommendation:** accept for M3. If the coordinator wants admin-only log detail, a later sec migration can add `private.has_role('admin')` to the policy; the UI would then show non-admins the run message only.

## SEC-F13: Queue, cron and wake-up path: reviewed, two items to confirm · MEDIUM · OPEN
Reviewed the WS-AI migration `20261126020000_ai_m3_research_queue.sql` (uncommitted in the AI worktree at review time). Good: every function is SECURITY DEFINER with an empty `search_path`, revoked from `public`, `anon` and `authenticated`, executable by `service_role` only (the wake function by nobody); the URL and secret come from the Vault; the queue message holds only the run id. To confirm before apply:
1. **Exposed schemas.** The migration revokes `pgmq` grants and relies on the Data API not exposing `pgmq`, `cron`, `net` and `vault`. On the cloud project "Exposed schemas" is a dashboard setting. Confirm it lists only `public` and `graphql_public`; `queue-m3.test.ts` proves it live (reads of `pgmq.q_research_jobs`, `cron.job`, `net.http_request_queue`, `vault.decrypted_secrets` as `anon` and `authenticated` must fail).
2. **Worker secret.** The cron job sends `x-worker-secret` through `net.http_post`. pg_net keeps its request and response rows in `net` (not exposed). The Edge Function must compare the header in constant time, answer 401 without it, never log or return it, and the Vault value and the function secret must be created by the coordinator, never written to a file. **The Edge Function code was not in any worktree at review time:** the offline review test in `sql-policies-m3.test.ts` runs automatically once `supabase/functions/**` exists and checks no literal keys, no `NEXT_PUBLIC_*`, the secret check (401 or 403), no secret in logs or responses, no wildcard CORS. Review of the function itself is OPEN until it merges.
3. Future queues (`draft_jobs`, M5) must repeat the `pgmq` revokes: they cover objects that exist when the migration runs.

## SEC-F14: `enqueue_research_run` does not check the organization and may queue one run twice · LOW · ACCEPTED BY DESIGN
The function is service-role only and checks that the run exists and is `QUEUED`; it does not take an organization id and does not deduplicate messages. A second message for the same run is harmless because `claimRun` only moves QUEUED to RESEARCHING once. The caller (WS-BE dispatcher) must pass only a run it created for the verified organization.

## SEC-F15: Server-only writes are protected by the server and, as a net, by a database trigger · INFO
`service_role` bypasses RLS, so isolation of research writes depends on the server using the verified organization id (SEC-F01, SEC-F08). Reviewed WS-BE `lib/server/run-store.ts`: every call carries the organization id and filters by it; no secret reaches a log. Sec M3 migration 3/3 adds a trigger so that a wrong organization id (run vs company, log line vs run, finding vs company or run) is refused by the database for every role. **Side effect to know about:** the trigger also caps a run-log line (event 100, url 2000, details 4000 characters). A log write that exceeds it raises an error, so WS-AI must keep `details` to counts, hosts and short reasons (the executor already truncates reasons to 200 characters).

## SEC-F16: Safety scan S12 (no page text in the run log) is a heuristic · LOW · ACCEPTED
S12 reads every `appendLog(...)`, `appendRunLog(...)` and insert into `run_log_entries` in non-test code and fails when the arguments name `markdown`, `html`, `rawHtml`, `content`, `body`, `text`, `snippet` or `pageText`, or read such a field from another object. It cannot follow a value through a helper function. Backstops: the 4000-character trigger cap, and WS-QA's fixture tests that read the log after a run on a fixture page with a known marker string.
