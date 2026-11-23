# M1: Identity, Organizations & App Shell

> Status: **BUILT AND AUDITED** · Gate: 🟡 PASS WITH NON-BLOCKING ISSUES (awaiting owner approval)

## Goal

Users can sign up, belong to one organization with roles, and set the ICP, inside an app shell built from the approved design direction, with organization isolation enforced in code and database from the first record.

## Scope

**In scope**
- Supabase Auth sign-up/login/logout; organization created on sign-up (first user = Admin)
- Members and roles screen; invitations (dev email per D-10)
- RLS baseline on all organization tables; 404 for other organizations' IDs
- Design system tokens and components from the approved UI prompt + reference (style only)
- App shell: navigation, empty states, status badge component, ProvenanceBadge component
- ICP form with versions and history

**Out of scope**
- Import, research, drafts (later milestones)
- Billing, SSO, multi-org users

## Requirements

| ID | Priority | Requirement (PRD v2.2) | Acceptance cases |
|----|----------|------------------------|------------------|
| FR-ORG-1 | P0 | Users sign up, log in and belong to exactly one organization | — |
| FR-ORG-2 | P0 | Admins invite members and assign roles (Admin, Researcher, Reviewer; several allowed) | — |
| FR-REC-1 | P0 | Every record belongs to one organization; every read and write is filtered by it | AC30, AC31 |
| FR-ICP-1 | P0 | Admin fills an ICP form: industries, countries, employee range, signals, exclusions, freshness limit (default 12 months) | — |
| FR-ICP-2 | P0 | Each criterion is stored as a testable rule mapped to one scoring criterion | — |
| FR-ICP-3 | P0 | Saving creates a new ICP version; scores record the version used | AC01 |
| FR-ICP-4 | P0 | Research cannot start without a saved ICP | AC02 |
| NFR-SEC-1 | P0 | Every query filtered by organization in code **and** by Supabase Row-Level Security | — |
| NFR-SEC-2 | P0 | Another organization's record returns 404, logged `CROSS_ORG_ACCESS_DENIED` | — |
| NFR-SEC-3 | P0 | Role checks on every privileged action | — |
| NFR-SEC-6 | P0 | HTTPS only; Supabase Auth sessions expire; passwords handled only by Supabase Auth | — |
| NFR-A11Y-1 | P0 | Meet **WCAG 2.2 AA** for all screens | — |
| NFR-A11Y-2 | P0 | Full keyboard operation, including approve/reject and source links | — |
| NFR-A11Y-3 | P0 | Screen-reader labels on badges (for example "AI guess, not verified"), never colour alone | — |
| NFR-A11Y-4 | P0 | Contrast ratio ≥ 4.5:1 for text | — |
| NFR-UX-1 | P0 | New Admin completes setup (ICP + lists) in ≤ 20 minutes without help | — |

**User stories:** US01 (As an admin, I set up an ICP), US13 (Human approval), US14 (**Unauthorized organization access**)

## Work by area and workstream

| Area | Workstream | Tasks |
|------|-----------|-------|
| Frontend | WS-FE | Design tokens, layout shell, navigation, sign-in/up, members, ICP form + history, badges, empty/loading/error states, keyboard and screen-reader support |
| Backend | WS-BE | `/api/icp`, org and membership routes, role guard (`requireRole`), versioned ICP storage |
| Database | WS-BE | Tables for organizations, users/memberships, ICP versions (from the schema draft) |
| Integration | WS-AI | Supabase Auth; invitation email (D-10) |
| Security | WS-SEC | RLS policies for M1 tables; insert-only audit for role changes and ICP saves; cross-org 404 tests |
| QA | WS-QA | AC01, AC02, AC27, AC30 acceptance suites; forecast: expired session, unauthorized URLs, narrow viewport |
| AI pipeline | WS-AI | May start library work ahead (robots, domain checks, Firecrawl wrapper, extraction schema) against contracts and mocks |
| Migration | — | Not applicable |

## Architecture involved

See `../architecture.md`. Contracts in `lib/contracts` are the interface between workstreams; any contract change goes through a coordinator PR first.

## Assets

- AS-01 UI design prompt
- AS-02 reference (style only)
- AS-03 product name
- AS-04 logo
- AS-05 favicon
- AS-06 colours
- AS-07 font

## Dependencies

- M0 🟢
- D-06, D-07, D-11 answered

**Inputs:** Approved design direction, Contracts · **Outputs:** Working sign-up → organization → roles → ICP flow

## Acceptance criteria

| AC | Story | Category | Expected result (PRD §13.10) |
|----|-------|----------|-----------------------------|
| AC01 | US01 | ICP | Save X8 → ICP v1; research enabled. Editing → v2; old scores keep `icp_version: 1` |
| AC02 | US01 | ICP | Start research → refused "Set up an ICP first" |
| AC27 | US13 | Approval | 403; state unchanged |
| AC30 | US14 | **Unauthorized org access** | 404 on every request; no data in body |

## Exit criteria (Green Gate)

- AC01, AC02, AC27, AC30 PASS with evidence
- RLS tests pass for every M1 table
- axe-core: no serious violations on M1 screens
- No UI element copies the reference's brand, logos or claims
- Regression suite from earlier milestones passes
- Documentation and `../requirements-traceability.md` updated
- `validation-report.md` completed with evidence

## Risks

- Design prompt late (hard gate)
- RLS mistakes (RK03)

## Open questions

- D-09 merge owner
- D-10 email provider
- F8 self-approval (affects role UI)

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defects open; `implementation-report.md`, `validation-report.md` and `issues.md` complete; coordinator records the Green Gate result and the owner approves it.
