# Coordination: Workstreams, Ownership and Merge Rules

> Goal: five sessions work **at the same time**, each raises PRs, and PRs merge **without major conflicts**. One coordinator session (the main session) owns shared files, reviews and merges, runs every Green Gate, and keeps the documents true.

## 1. Sessions

| Session | Role | Starts when |
|---------|------|-------------|
| **Coordinator** (main session) | Plans, owns shared files and contracts, reviews and merges PRs, runs Green Gates, maintains docs, decisions, traceability and the errors-log index | Now |
| **WS-FE Frontend** | Screens and components | M1, after the UI gate (D-06, D-07, D-11) |
| **WS-BE Backend API + DB** | API routes, domain rules, schema migrations, seeds | M1 kickoff (after M0 🟢 and the UI gate) |
| **WS-AI Research & AI pipeline** | Edge Functions, research and AI libraries, queue/cron migrations | M1 kickoff; works ahead on library code, merges under M3/M4 |
| **WS-SEC Security & compliance** | RLS, grants, audit rules, safety scans, security tests, privacy runbooks | M1 kickoff |
| **WS-QA Test infrastructure** | Acceptance suites, fixtures, mocks, end-to-end tests | M1 kickoff |

Every workstream session is started **by the coordinator** (the owner's request, 2026-11-23), in its **own git worktree and branch**, with a fresh brief (section 7). Sessions report back to the coordinator; the coordinator relays decisions and contract changes to them.

## 2. Folder ownership (the main conflict-prevention rule)

A session edits **only** the paths it owns. Anything else is requested from its owner.

| Path | Owner |
|------|-------|
| `project-docs/**` (except the security folder and each milestone's working notes) | Coordinator |
| `package.json`, lockfile, `tsconfig*.json`, ESLint/Prettier/Vitest root configs, `next.config.*` | Coordinator |
| `.github/workflows/**`, `.env.example`, `README.md` | Coordinator |
| `lib/contracts/**` (Zod schemas, enums, canonical regexes, shared types) | Coordinator |
| `supabase/config.toml` | Coordinator |
| `app/(ui)/**`, `app/(marketing)/**`, `app/layout.tsx`, `app/globals.css`, `components/**`, `styles/**`, `lib/ui/**`, `public/**` | WS-FE |
| `app/api/**`, `lib/server/**`, `lib/domain/**`, `supabase/seed.sql` | WS-BE |
| `supabase/migrations/*_be_*.sql` | WS-BE |
| `supabase/functions/**`, `lib/research/**`, `lib/ai/**` | WS-AI |
| `supabase/migrations/*_ai_*.sql` | WS-AI |
| `supabase/migrations/*_sec_*.sql`, `lib/security/**`, `tests/security/**`, `scripts/safety-scan/**`, `project-docs/security/**` | WS-SEC |
| `tests/acceptance/**`, `tests/fixtures/**`, `tests/e2e/**`, `tests/support/**` | WS-QA |
| Unit tests (`*.test.ts`) | The owner of the code next to them |
| `project-docs/milestone-NN-*/implementation-report.md` | Each workstream adds its own section; coordinator finalizes |
| `project-docs/errors-log.md` | Each workstream appends **only inside its own section** |

## 3. Shared-change rules

| Situation | Rule |
|-----------|------|
| A contract (schema, enum, shared type) must change | Ask the coordinator; the coordinator merges a small contracts PR **first**; dependent PRs rebase on it |
| A new npm dependency is needed | Ask the coordinator; the coordinator adds it in one PR (single lockfile owner). Never edit the lockfile in a workstream PR |
| A migration is needed | Add a **new file only**; never edit another workstream's migration or an already-merged migration |
| Another workstream's code needs a change | Open an issue or message the coordinator; do not edit their folder |
| A PRD requirement seems wrong or impossible | Stop that task; tell the coordinator; a change request is raised (`change-requests.md`) |
| An asset is missing | Mark the task BLOCKED; never create a substitute (`assets.md`) |

## 4. Migration naming

Supabase applies migrations in filename order, so each milestone gets a timestamp block and each workstream a tag:

```
supabase/migrations/<YYYYMMDDHHMMSS>_<tag>_<milestone>_<topic>.sql
tag:  be | ai | sec          milestone: m1 … m7
```

| Order inside a milestone | Tag | Typical content |
|--------------------------|-----|-----------------|
| 1st | `be` | Tables, columns, indexes, CHECK constraints |
| 2nd | `ai` | Queues, pg_cron schedules (depend on tables) |
| 3rd | `sec` | RLS policies, grants, insert-only audit (depend on tables) |

The coordinator assigns each milestone's timestamp block in its kickoff message (for example M2: `2026112500xxxx`), with `be` using the lowest numbers, then `ai`, then `sec`.

## 5. Branches, PRs and merging

| Rule | Detail |
|------|--------|
| Branch name | `ws/<fe|be|ai|sec|qa>/m<N>-<short-topic>`; coordinator uses `coord/m<N>-<topic>` |
| PR size | Small, one topic; reference requirement and AC IDs in the title or description |
| PR description | What changed, requirement IDs, tests added and their real output, screenshots for UI, errors-log IDs if any |
| Before merge | Rebase on `main`; CI green (lint, typecheck, unit, acceptance on fixtures, safety scan) |
| Who merges | Decision D-09 (recommended: coordinator, after CI and review) |
| Merge order within a milestone | Contracts → `be` migrations and code → `ai` migrations and code → `sec` migrations → FE → QA acceptance suites |
| Minor conflicts | Resolved by the PR author on rebase |
| Major conflict (two owners edited the same file) | Stop; coordinator decides which change lands; ownership rule is reinforced |
| Commit attribution | Commit messages end with the attribution line given in the session's instructions |

## 6. Milestone rhythm

1. **Kickoff (coordinator):** confirm the previous Green Gate; post the milestone brief, timestamp block and any contract PR to each session.
2. **Build (workstreams, in parallel):** small PRs; each workstream records errors in `errors-log.md` and notes in the milestone `implementation-report.md`.
3. **Integrate (coordinator):** merge in the order above; run the full suite on `main`.
4. **Green Gate (coordinator):** fill `validation-report.md` with evidence; 🟢 / 🟡 / 🔴; the owner approves.
5. **Next milestone** starts only after 🟢 or 🟡.

### Who does what in each milestone

| Milestone | WS-FE | WS-BE | WS-AI | WS-SEC | WS-QA |
|-----------|-------|-------|-------|--------|-------|
| M0 | — | — | — | — | — (coordinator alone) |
| M1 | Design system, shell, auth screens, members, ICP form | Org/role/ICP routes, role guard, M1 tables | Library work ahead (robots, domains, Firecrawl wrapper, extraction schema) | M1 RLS, audit rules, cross-org tests | AC01, AC02, AC27, AC30 suites; fixture sites skeleton |
| M2 | Import, summary, companies list, lists, holds | Normalize, gates, import/list/hold routes, M2 tables | Continue library work | M2 RLS, audit for imports | AC03–AC10, AC19–AC21, AC31; CSV fixtures |
| M3 | Research progress, run log, cancel | Research/cancel routes, caps check | Queues, cron, `research-company`, Firecrawl | Proxy/endpoint safety scan | AC11–AC14, AC33; failure fixtures |
| M4 | Company detail, badges, score card, resolution tasks | Labels, scoring, resolution routes | Claude extraction, prompts, mock | Injection tests; "no tools" scan | AC15–AC18, AC24 |
| M5 | Approval queue and view, copy/export, consent dialog | Validator, states, approval/export routes | `write-draft` function | No-bulk-approve and export-scope checks | AC22, AC23, AC25, AC26, AC28; e2e approval |
| M6 | Audit log, usage, cancellation; accessibility fixes | Caps, usage, audit, cancellation routes | Cost metrics in run log | Full safety scans, processor register, DSR runbook | AC29, AC32, AC34, AC35; regression, performance |
| M7 | Production build review | Health check, env config | Real-key verification | Staging secrets and RLS check | Staging acceptance, smoke, e2e worked example |

## 7. Session brief template (used to start each workstream session)

```
You are <WS-NAME> for the GTM Research Agent MVP, working under the coordinator session.
Source of truth: docs/prd/gtm-mvp-prd-v2.md (PRD v2.2) and project-docs/ (read README.md first).
Current milestone: project-docs/milestone-NN-<slug>/milestone.md and test.md.
You own ONLY: <paths from coordination.md §2>. Do not edit anything else; ask the coordinator instead.
Contracts: import from lib/contracts; request changes from the coordinator.
Dependencies: request new packages from the coordinator; never edit the lockfile.
Migrations: new files only, named per coordination.md §4, inside timestamp block <block>.
Branch: ws/<stream>/m<N>-<topic>. Small PRs with requirement/AC IDs and real test output.
Never invent assets, providers or business rules; if something is missing, mark the task BLOCKED and tell the coordinator.
Never claim a test passes without real output.
Record every error you hit and fix in project-docs/errors-log.md, inside your own section only.
Hard rules from the PRD: no tools for Claude; Firecrawl /scrape with basic proxy only; robots.txt first;
own domain only; ≤10 pages; 1 request/second; no automated LinkedIn; no email guessing; no bulk approve.
Done means: your part of the milestone's exit criteria passes in CI; report back to the coordinator with PR links.
```

## 8. Communication

| From → To | How |
|-----------|-----|
| Coordinator → workstream | Messages to that session (kickoff, decisions, contract changes, review notes) |
| Workstream → coordinator | End-of-turn reports and PR links; blocking questions immediately |
| Workstream → owner | Never directly for decisions; the coordinator raises decisions in `decisions.md` |
