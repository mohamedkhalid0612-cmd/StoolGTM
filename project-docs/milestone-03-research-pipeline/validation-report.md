# M3: Research Pipeline: Validation Report

> Status: **RUN** on merged `main` (commit `6a9e820` plus the Node 22 and M3 integration fixes), 2026-11-24.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES (recommended) | 2026-11-24 | Pending |

## Checklist

| Check | Result | Evidence |
|-------|--------|----------|
| Planned vs implemented identical? Differences explained | | |
| All requirements in `milestone.md` covered | | |
| Acceptance criteria pass | | |
| Required tests pass (counts: PASS / FAIL / BLOCKED / NOT RUN) | | |
| Regression suite passes | | |
| Integrations working (or BLOCKED only for missing keys) | | |
| Database behaving correctly; data integrity | | |
| Permissions and organization isolation correct | | |
| Edge cases and error states handled | | |
| Responsive layouts and accessibility (where screens exist) | | |
| Logs useful; no secrets or page text in logs | | |
| Security acceptable (safety scans) | | |
| Earlier functionality not broken | | |
| Documentation matches implementation | | |
| Technical debt introduced (logged in `issues.md`) | | |
| Risks for future milestones | | |

## Audit against the exit criteria (coordinator, 2026-11-24)

| Exit criterion | Result | Evidence |
|----------------|--------|----------|
| AC11 to AC14 and AC33 PASS on fixtures | PASS | Live run on the migrated dev database: 432 passed, 0 failed; AC33 includes the mid-run cancel with a slowed mock |
| 0 stealth or auto-proxy calls (scan and test) | PASS | Safety scan rules S2 and S12 (453 files, S1 to S12); live proxy test; the real run used the basic proxy |
| Real Firecrawl test PASS or BLOCKED | PASS | `firecrawl.dev`: 10 pages, own domain only, at least 0.9 s between requests, robots logged first, RESEARCHED, no page text in the log |
| Regression suite passes | PASS | M1 and M2 suites in the same live run; 732 offline tests |
| Database | PASS | RLS on the four research tables with one read-only policy each; `authenticated` has SELECT only; `anon` has nothing; queue functions executable by `service_role` only (anon false, authenticated false); queue `research_jobs` and cron job `research-worker-wake` exist; `research_runs_one_active` index; attempts 0 to 3 and pages 0 to 10 constraints; `verified_has_provenance` constraint |
| Security advisor | WARN (not blocking) | `pg_net` is installed in the `public` schema; a one-line follow-up migration is proposed, needs the owner's yes |
| Documentation and traceability | PASS | M3 requirement rows updated in `requirements-traceability.md` |
| No test data left behind | PASS | 0 `test_` organizations after the runs |

### Findings of the audit and the live run

1. Two integration bugs and two log and progress gaps were found only by live runs and fixed (ERR-CO-028 to ERR-CO-031). Offline tests alone would have passed all four.
2. **Not proven:** the production path (enqueue, pg_cron wake, Edge Function `research-company`) has not run, because the function is not deployed and the Vault secrets do not exist. FR-RES-8 is PARTIAL: one company per run from a queue is built and unit-tested, but only the in-process runner is verified live.
3. NFR-PERF-4 (throughput) and NFR-REL-3 (outage with the real queue) are not measured.
4. The cron job `research-worker-wake` runs every minute and is a no-op until the Vault secrets exist.
5. The research screens have only been used against mock data and by the owner informally; no keyboard-only or screen-reader pass yet.
6. No CRITICAL or HIGH defect is open.

### Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES. Reaching 🟢 needs the production queue path deployed and run once, plus the manual accessibility passes. None of that blocks M4 (Claude extraction and scoring), which builds on the same executor. The owner approves the gate.
