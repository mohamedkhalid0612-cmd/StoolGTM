# M0: Foundation & Contracts (no UI)

> Status: **COMPLETE (🟡)** · Gate: 🟡 PASS WITH NON-BLOCKING ISSUES (see `validation-report.md`); push + GitHub CI pending (M0-I1)

## Goal

Give every workstream a shared, conflict-free starting point: repository, scaffold, CI, shared contracts, database schema draft and verified answers to the riskiest technical questions. No screens and no product features.

## Scope

**In scope**
- Git repository initialised and pushed to the owner's GitHub repo (D-08)
- Next.js + TypeScript scaffold (empty pages only), Supabase CLI project
- Root configs: TypeScript, ESLint, Prettier, Vitest; single dependency install (D-12 provisional: npm)
- CI workflow: install, lint, typecheck, unit tests, safety scan
- `lib/contracts`: Zod schemas and enums for statuses, labels, draft segments, research job input/output (PRD §7.7), canonical email regex (P-09)
- Schema draft migration covering PRD §7.8 entities (no RLS yet, no data)
- Spikes SP-01 to SP-04 (`architecture.md` §7)
- `.env.example` with variable names only
- Folder skeleton matching the ownership map in `coordination.md`

**Out of scope**
- Any screen, component or styling (UI gate)
- Business logic beyond contracts
- Real third-party calls (no keys)

## Requirements

| ID | Priority | Requirement (PRD v2.2) | Acceptance cases |
|----|----------|------------------------|------------------|
| NFR-SEC-5 | P0 | Secrets (Supabase service key, Claude key, Firecrawl key, mailbox tokens if P1) only in server-side environment variables; never in the browser, code, logs or documents | — |

**User stories:** None

## Work by area and workstream

| Area | Workstream | Tasks |
|------|-----------|-------|
| Coordinator | Coordinator | Repo init, scaffold, configs, CI, contracts, `.env.example`, folder skeleton<br>Run spikes SP-01–SP-04 on Supabase local; record results<br>Write M0 validation report |
| Frontend | WS-FE | None (UI gate) |
| Backend | WS-BE | None (coordinator lands the schema draft) |
| Database | WS-BE | Schema draft migration `*_be_000_schema_draft.sql` (coordinator writes; WS-BE owns afterwards) |
| Integration | WS-AI | Spike SP-02: `@anthropic-ai/sdk` and `fetch` to a mocked Firecrawl endpoint inside a Deno Edge Function |
| Security | WS-SEC | `.gitignore` for env files; CI secret scan; safety-scan script skeleton |
| Migration | — | Not applicable |

## Architecture involved

See `../architecture.md`. Contracts in `lib/contracts` are the interface between workstreams; any contract change goes through a coordinator PR first.

## Assets

- AS-14 synthetic data (exists)

## Dependencies

- D-08 GitHub URL

**Inputs:** PRD v2.2, project-docs · **Outputs:** Pushed repo with green CI, `lib/contracts` merged, Spike results in `architecture.md`

## Acceptance criteria

| AC | Story | Category | Expected result (PRD §13.10) |
|----|-------|----------|-----------------------------|
| — | — | — | No PRD acceptance cases; see exit criteria |

## Exit criteria (Green Gate)

- CI green on `main`
- Contracts merged and documented
- Spike results recorded with real output (or BLOCKED with reason)
- No product screens exist
- Validation report written
- Regression suite from earlier milestones passes
- Documentation and `../requirements-traceability.md` updated
- `validation-report.md` completed with evidence

## Risks

- AN-07/AN-08 spikes fail → change request for the fallback runtime
- GitHub URL late → work stays local

## Open questions

- D-12 package manager (npm provisional)

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defects open; `implementation-report.md`, `validation-report.md` and `issues.md` complete; coordinator records the Green Gate result and the owner approves it.
