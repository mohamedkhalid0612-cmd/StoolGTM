# Changelog

| Date | Milestone | Change | By |
|------|-----------|--------|----|
| 2026-11-23 | M0 → M1 | Token fixed; 8 commits pushed to `origin/main`; CI #1 green (owner-confirmed); M0 test T-M0-02 closed; M0 Green Gate 🟡 with non-blocking issues. Five M1 workstream sessions launched by the coordinator (P-20) | Coordinator |
| 2026-11-23 | M0 | Spikes SP-01–SP-03 PASS on the dev project (Edge runtime, timing, Claude SDK, fetch, queue redelivery, pg_cron); security advisor clean; Deno code excluded from Node checks; M0 test results, implementation, issues and validation reports written: **M0 🟡** (push/CI pending token fix) | Coordinator |
| 2026-11-23 | M0 | Schema draft + grants migrations applied to the Supabase dev project (owner-confirmed); verification and spike SP-04 7/7 PASS. UI prompt received: `design-direction.md`, CR-002 (landing page M1b), decisions P-14 to P-18 | Coordinator |
| 2026-11-23 | M0 | Next.js 16.4.6 scaffold (placeholder page only); dependencies installed (0 vulnerabilities); `lib/contracts` with 18 passing tests; Supabase initialised (`project_id = stoolgtm`); schema draft migration with RLS enabled deny-by-default; safety scan S1–S6 (verified to catch planted violations); CI workflow; README; `.gitattributes` (LF). Git initialised and staged; **not yet committed or pushed** (waiting for commit email and private repo) | Coordinator |
| 2026-11-23 | Planning | Added `.env.example` (names only), local `.env` (git-ignored) and `.gitignore`; Supabase variables switched to the new publishable/secret key names | Coordinator |
| 2026-11-23 | Planning | Created `project-docs/`: roadmap, architecture, integrations, decisions, change requests, traceability, risks, assets, testing strategy, coordination model, errors log, and folders for milestones M0–M7 | Coordinator |

## 2026-11-24

- M1 Green Gate approved (🟡) by the owner. CR-003 (automatic ICP from the website) and CR-004 (development AI queue) merged. Milestone 2 started.
- M2 Green Gate approved (🟡) by the owner. M3 contracts (`lib/contracts/run.ts`) and kickoff pack added. Milestone 3 started.

## 2026-11-25

- M3 Green Gate approved (🟡) by the owner. `pg_net` moved to the `extensions` schema (security advisor clean). Node 22 in CI and `engines`.
- M4 contracts (`lib/contracts/evidence.ts`, `RunStorePort.saveFindings` and `saveScore`) and kickoff pack added. Milestone 4 started.

## 2026-12-08

- CR-012 (bento redesign) recorded for gate G4: change request, `cr012-kickoff.md`, `cr012-page-choices.md` (195 choices approved as drawn at G3; four confirmed at G4), `design-direction.md` §2 "Deep Teal & Jade", decisions P-41 to P-43. Nothing is built yet; the build starts after the owner approves the CR text.
- CR-012 approved by the owner at gate G4 (P-44): the text and G4-1 to G4-11 as recommended. Build (G5) started with the contracts PR.
- CR-012 contracts review (P-45): `GET /api/insights/ask` for the question count, a nullable `discovery_runs.finished_at` (owner's answers), and three corrections to the data assumptions (retried research runs, offer selections, releases of automatic holds).
- CR-012 test tooling (P-46): mock builds show pages at once so Lighthouse measures the app; the tab icon will be a white "S" on Deep Teal, drawn in code and added with the new app shell.
