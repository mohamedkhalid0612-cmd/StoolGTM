# M3: Research Pipeline: Implementation Report

> Status: **NOT STARTED**. Completed after implementation, from real PRs and commits only.

| Section | Content |
|---------|---------|
| What was implemented | |
| PRs merged (links) | |
| Files / components changed | |
| Architecture changes | |
| Deviations from plan (with change request IDs) | |
| Technical decisions made | |
| Problems encountered (link `../errors-log.md` IDs) | |
| Resolutions | |
| Remaining issues (link `issues.md`) | |

## Coordinator section (2026-11-24)

- **Delivered:** portable run executor (`lib/research/run-executor.ts`) and pipeline with extraction skipped (M4); `research-company` Edge Function code and the `research_jobs` queue with service-role-only functions and a cron wake job; research routes (start with ICP, gate, one-active-run, cap and audit rules; cancel; retry); server `RunStorePort` and dispatchers (in-process for development, queue for production); RLS, grants and consistency guard for the research tables; safety scan S12 plus S2 and S4 hardening; research panel, progress polling and run-log screens; acceptance suites AC11 to AC14, AC33 and the research halves of AC02, AC08 to AC10, AC19.
- **PRs merged:** #13 WS-AI `04b9918`, #12 WS-BE `072ea2f`, #15 WS-SEC `9651aff`, #14 WS-QA `01d1292`, #16 WS-FE `4fd5b09`, #17 WS-AI (log fidelity) `fdababc`. Coordinator work: join of backend and executor with integration tests, enqueue argument fix (ERR-CO-028), live-test server switches (ERR-CO-029), live page counter (ERR-CO-031), Node 22.
- **Migrations applied to the dev project (owner approval 2026-11-24):** `20261126010000_be_m3_run_support`, `20261126020000_ai_m3_research_queue`, `20261126030000_sec_m3_rls_policies`, `20261126030100_sec_m3_grants`, `20261126030200_sec_m3_consistency_guard`.
- **Not deployed:** the Edge Function. In development and live tests, runs execute in the app process (`RUN_DISPATCHER=inprocess`).
