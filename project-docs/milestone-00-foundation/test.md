# M0: Foundation & Contracts (no UI): Test Plan and Results

> Format and statuses: `../testing-strategy.md`. Results recorded 2026-11-23 with real command output (summarized in `validation-report.md`).

| Test ID | Requirement ID | Description | Preconditions | Steps | Expected result | Actual result | Status | Evidence | Notes |
|---------|----------------|-------------|---------------|-------|-----------------|---------------|--------|----------|-------|
| T-M0-01 | NFR-SEC-5 | No secrets committed | Repo initialised | `npm run safety-scan`; `git ls-files` check for `.env` | 0 findings; `.env` not tracked | 117 files, 0 findings; `.env` git-ignored and not in any commit; scan catches planted fake keys (Anthropic, GitHub) | PASS | Safety-scan output; negative tests 2026-11-23 | Rules S1–S6 |
| T-M0-02 | REQ-M0-CI | CI pipeline runs on GitHub | Scaffold pushed | Push to `main` / open a PR | Lint, typecheck, unit, safety scan, build, migrations all pass on GitHub | CI #1 on GitHub completed green (1m 56s) after the push; local `npm run check` + `npm run build` also exit 0 | PASS | Owner screenshot of GitHub Actions: CI #1 green, 1m 56s (2026-11-23) | Note: `database` job is a weak check (M0-I7) |
| T-M0-03 | AN-10 | Email rule agrees between code and Postgres | Schema on dev project | `node scripts/spikes/sp04-email-rule.mjs` | Same accept/reject on all samples | 14/14 agree | PASS | Script output 7/7 | Also 18 unit tests on the code rule |
| T-M0-04 | AN-07 | Research run fits in one Edge Function run | Dev project, access token | Deploy `spike-m0-runtime`; invoke with 10 pages + 20 s AI | Completes well under the platform limit | 30.1 s, HTTP 200; limit 150 s free / 400 s paid; CPU limit 2 s noted (RK28) | PASS | Invocation output; Supabase limits page read 2026-11-23 | Function deleted afterwards |
| T-M0-05 | AN-08 | Claude SDK and fetch run in the Edge runtime | Same | Invoke spike | SDK loads and its request path runs; fetch works | `sdk_loaded: true`; request path ran (APIConnectionError as designed); fetch 200 | PASS | Invocation output | Deployed without Docker (`--use-api`) |
| T-M0-06 | RK17 | Queue hides in-flight messages and redelivers | pgmq enabled | send → read (vt 20 s) → re-read → wait 25 s → re-read | 0 visible while in flight; redelivered with read_ct 2 | As expected; first attempt with 3 s vt invalid (ERR-CO-010) | PASS | db:query output | Queue dropped; 0 left |
| T-M0-07 | RK17 | pg_cron can schedule and remove jobs | pg_cron enabled | schedule → check `cron.job` → unschedule | Job registered active, then removed | jobid 1 active; unscheduled; 0 left | PASS | db:query output | |
| T-M0-08 | NFR-SEC-1 | Anonymous key cannot read or write data | Schema + grants | Spike checks 2a/2b | 401/403 or zero rows; insert refused | Read 401 (42501); insert 401 | PASS | Script output | RLS policies arrive in M1 (WS-SEC) |
| T-M0-09 | NFR-SEC-1 | Supabase security advisor | Dev project | `supabase db advisors --type security` | No issues | "No issues found" | PASS | Advisor output | |
| T-M0-10 | P-03 | No UI before the gate | Scaffold | Inspect `app/(ui)` | Placeholder page only | Single placeholder page; no styling | PASS | Code review | |
| T-M0-11 | REQ-M0-BUILD | Production build | Scaffold | `npm run build` | Exit 0 | Exit 0 (2 routes, static) | PASS | Build output | |
| T-M0-12 | REQ-M0-CONTRACTS | Contracts match PRD examples | `lib/contracts` | `npm run test` | All pass | 18/18 | PASS | Vitest output | PRD §7.7 JSON examples |
