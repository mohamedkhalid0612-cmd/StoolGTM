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
