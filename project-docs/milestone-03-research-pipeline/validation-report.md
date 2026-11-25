# M3: Research Pipeline: Validation Report

> Status: **RUN** on merged `main` (commit `6a9e820` plus the Node 22 and M3 integration fixes), 2026-11-24.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES | 2026-11-24; audited 2026-11-25 | **APPROVED by the owner, 2026-11-25** ("approve M3") |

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

## Green Gate audit (2026-11-25, coordinator)

Each exit criterion in `milestone.md` was re-checked independently on current `main` (commit `78739ee`), not copied from the session reports or the first M3 validation above.

| Exit criterion | Result | How checked (this audit) |
|----------------|--------|--------------------------|
| AC11 to AC14 and AC33 PASS on fixtures | PASS | Fresh full live run on the migrated dev database, Node 22: 38 files passed, 2 skipped (the two opt-in real-service tests); 432 tests passed, 6 skipped, 0 failed (815 s) |
| 0 stealth or auto-proxy calls (scan and test) | PASS | Search of non-test code: the only proxy value is `basic` (`lib/research/fetch/firecrawl.ts`); no `/crawl`, `/map`, `/search` or `/extract` anywhere in `lib` or `supabase/functions`; safety scan S1 to S12 clean; live proxy test passes |
| Real Firecrawl test PASS or BLOCKED | PASS (2026-11-24 run, see above) | `firecrawl.dev`: 10 pages, basic proxy, own domain only, at least 0.9 s between requests, RESEARCHED |
| Regression suite passes | PASS | M1 and M2 suites in the same live run; 732 offline tests |
| Database rules (my own SQL, each rolled back) | PASS | Second active run for a company refused (`research_runs_one_active`); `pages_fetched` 11 refused; `attempts` 4 refused; run or log row whose organization differs from its company or run refused (`m3_check_org_consistency`); an oversized log line (page text stuffed in `details`) refused; a VERIFIED finding without a snippet refused (`verified_has_provenance`); a 301-character snippet refused; a normal run and log entry accepted |
| Permissions | PASS | `authenticated` has SELECT only on the four research tables, `anon` nothing; queue and counter functions executable by `service_role` only; cron job `research-worker-wake` exists and is a no-op without Vault secrets (0 secrets) |
| Page text is not stored (FR-RES-6, FR-LOG-5) | PASS | No code path writes page markdown to the database; `findings` has 0 rows (extraction is M4); no run-log row exceeds a small size |
| Edge Function code review | PASS (code only) | Requires a worker secret header; keys come from the function environment only; no Claude tools; one company per invocation. Not deployed, so not run |
| Dependencies and secrets | PASS | `npm audit` 0 vulnerabilities; safety scan S1 clean |
| Documentation and traceability | PASS | 0 M3 requirement rows still NOT RUN |
| No test data left behind | PASS | 0 `test_` and 0 `audit_tmp` organizations after the runs |

### Audit findings

1. No new defect was found. The four integration problems found on 2026-11-24 stay fixed and logged (ERR-CO-028 to ERR-CO-031).
2. **Still not proven:** the production queue path (enqueue, pg_cron wake, deployed Edge Function). FR-RES-8 stays PARTIAL; NFR-PERF-4 and NFR-REL-3 with the real queue stay unmeasured (M3-I1, M3-I4).
3. The security advisor still reports the non-blocking `pg_net`-in-`public` warning (M3-I2); the fix needs the owner's yes.
4. The research screens have not had a manual, keyboard-only or screen-reader pass (M3-I5).
5. No CRITICAL or HIGH defect is open.

### Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES, unchanged. Moving to 🟢 needs the production queue path deployed and run once and the manual accessibility passes. None of that blocks M4, which builds on the same executor. The owner approves the gate.

## Update 2026-11-25 (after approval)

- The security advisor warning for `pg_net` in the `public` schema is fixed with the owner's yes: migration `20261126030300_sec_m3_pg_net_schema.sql` (dry run first) moved the extension to `extensions`; the advisor now reports "No issues found" and the cron job is intact (M3-I2 resolved).
- Still open and carried forward: production queue path not deployed or run (M3-I1), throughput and outage behaviour unmeasured (M3-I4), manual accessibility passes (M3-I5), CI does not run live suites (M3-I6).
