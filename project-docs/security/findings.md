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
