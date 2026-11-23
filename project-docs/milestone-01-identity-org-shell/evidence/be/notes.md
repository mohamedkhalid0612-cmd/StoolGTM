# WS-BE M1 evidence notes (backend API + database)

Branch `ws/be/m1-api`. All tests run offline against an in-memory store (`lib/server/fake-store.ts`); nothing here touched the cloud database. Integration against Supabase (RLS, real invitations) is for the coordinator and WS-QA after WS-SEC policies are merged.

## Routes

Guard: `lib/server/auth.ts` (`requireAuthenticated`, `requireUser`, `requireRole`). Organization id always comes from the session membership. "Client" = which Supabase client does the work: **user** = `@supabase/ssr` with the caller session (RLS applies), **service** = secret key (server only, bypasses RLS).

| Route | Roles | Success | Tables touched (client) | Audit action |
|-------|-------|---------|-------------------------|--------------|
| `POST /api/org` | any signed-in user without an organization | 201 `MeResponse` | `memberships` (service, check), `organizations` (service, insert), `memberships` (service, insert admin), `audit_events` | `ORG_CREATED` |
| `GET /api/me` | any member | 200 `MeResponse`; 404 `ORG_NOT_FOUND` without organization | `memberships` + `organizations` (user); invited to active: `memberships` (service) | none |
| `GET /api/members` | admin | 200 `MemberList` (active and invited) | `memberships` (user); emails via `auth.admin.getUserById` (service) | none |
| `POST /api/members/invite` | admin | 201 `Member` (status `invited`) | `auth` invite email (service, D-10), `memberships` (service, select and upsert) | `MEMBER_INVITED` |
| `PATCH /api/members/[userId]` | admin | 200 `Member` | `memberships` (user, select and update) | `ROLES_CHANGED` |
| `DELETE /api/members/[userId]` | admin | 204 (sets `status = removed`; row kept) | `memberships` (user, update) | `MEMBER_REMOVED` |
| `GET /api/icp` | all roles | 200 `IcpState` | `icp_versions` (user, select) | none |
| `POST /api/icp` | admin | 201 `IcpVersion` (always `max + 1`) | `icp_versions` (user, select and insert) | `ICP_SAVED` |

Errors: `{error:{code,message,fields?}}` per the contract. 401 `UNAUTHENTICATED`; 403 `FORBIDDEN` (wrong role in own org, audited `ROLE_DENIED`); 404 `NOT_FOUND` for another organization or unknown/malformed ids (cross-org also audited `CROSS_ORG_ACCESS_DENIED`); 404 `ORG_NOT_FOUND` when the user has no active membership (never joined, or removed: access ends on the next request); 400 `VALIDATION_FAILED` with per-field messages; 409 `CONFLICT`; 500 `INTERNAL` (no details leaked).

## Rules implemented beyond the route table
- Last-admin invariant: demoting or removing the only active admin returns 409 `CONFLICT`.
- One organization per user: `POST /api/org` and invitations return 409 when the user already has a non-removed membership (DB partial unique index is the second layer).
- Invited member becomes `active` on first authenticated request.
- ICP version race: unique `(org_id, version)` violation triggers up to 3 retries, then 409.
- Audit details never contain emails or secrets (roles, version numbers, ids only).

## Database
- **No new migration and no new table.** All tables used already exist in `20261123000100_be_m0_schema_draft.sql` (`organizations`, `memberships`, `icp_versions`, `audit_events`). No grants needed beyond `20261123000200_sec_m0_grants.sql`.
- WS-SEC policies the user-session client needs (otherwise these calls return no rows or are denied once RLS has policies): `memberships` select own row (`user_id = auth.uid()`) and select/update by admins of the same org; `organizations` select for members of that org; `icp_versions` select for members, insert for admins of that org; `audit_events` is written with the service role only.
- `supabase/seed.sql` not created: demo users need Auth accounts, which a SQL seed cannot create; left to QA fixtures.

## Known limits
- Looking up an existing Auth user by email pages through `auth.admin.listUsers` (max 4000 users): fine for dev, replace with a SQL helper before the pilot.
- Audit writes are best-effort (failure is logged, the action is not rolled back). If the owner wants audit-or-fail, say so.
- Removed users keep a valid Auth session but every API call returns 404 `ORG_NOT_FOUND`.

## Tests (`npm run test`)
`lib/domain/domain.test.ts` (roles, last-admin, guard decision, ICP numbering) and `lib/server/api.test.ts` (route-level: 401/403/404 matrix on every route, ROLE_DENIED and CROSS_ORG_ACCESS_DENIED audits, org creation, invites, role updates, immediate removal, ICP versioning and retry, validation field messages, safe 500).
