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

## 2026-12-14

- M5 live run (owner's yes): 23 files, 255 passed, 0 failed, 1 skipped (opt-in). The first run had 31 failed cases and two setup stops, all test fixtures or expectations (ERR-QA-021 to ERR-QA-024), fixed in test code only; no product fault. `NFR-PERF-3` test added. M5 issues M5-I1 and M5-I2 closed, M5-I7 to M5-I11 opened; M5 validation report drafted, gate not decided. `draft-v2`/`draft-v3` committed to local main (`af997ae`), implementation report and issue list (`3da2682`); nothing pushed.
- CR-013 row corrected (it is built and in `main`). CR-015 (outreach workspace, approved as a plan by the owner) and CR-016 (LinkedIn cookie automation, proposed and not built) recorded, with `cr015-kickoff.md`, the `milestone-05b-outreach` folder and new requirement rows. No code, no migration.
- Qualified lead score on the Discover shortlist (CR-017, formula v1): criteria matched x Laya reachability per company and an average for the kept companies, advisory only. The owner keeps it for now; the formula will be improved later when the owner says. In practice mode a labelled mock Laya estimate fills it; with the real Laya service it reads the real estimate.
- Live regression of the earlier milestones (owner's yes): 121 files, **1,612 passed, 0 failed, 40 skipped** (35 CR-014 layer-2 cases, 3 real-site suites, 2 CR-008 cases: opt-in by design). Two test-side faults fixed (ERR-QA-026: a 55-request test had the 30 s limit; ERR-QA-027: a seed that threw silently skipped two `rls-cr012` cases). No product fault. M5-I11 closed, M5-I12 opened; evidence in `milestone-05-drafting-approval/evidence/regression-2026-12-14.md`. M5 gate: only the usability check is open.
