# M0: Foundation & Contracts (no UI): Issues

| ID | Type | Description | Severity | Owner | Status | Link |
|----|------|-------------|----------|-------|--------|------|
| M0-I1 | Blocker for M1 kickoff | Token fixed, first push done (2026-11-23). **CI run #1 (commit 0813aba) GREEN in 1m 56s**, confirmed by the owner's screenshot of the Actions tab. Coordinator still cannot read CI via API (ERR-CO-012): owner reports CI results until Actions/Checks read access is added | HIGH | Owner | **Closed (CI green)** | ERR-CO-012 |
| M0-I7 | Tech debt | CI `database` job runs `supabase db start`, which starts Postgres but does not apply migrations, so it does not yet prove migrations apply cleanly. Needs a job that applies `supabase/migrations` (WS-SEC + coordinator, M1) | MEDIUM | Coordinator + WS-SEC | Open | CI workflow |
| M0-I2 | Risk | Edge Function CPU limit 2 s may constrain page parsing | MEDIUM | WS-AI | Open (measure in M3) | RK28 |
| M0-I3 | Tech debt | No `deno check` for `supabase/functions` in CI yet | LOW | Coordinator + WS-AI | Planned M3 | ERR-CO-011 |
| M0-I4 | Risk | Dev project region is Tokyo; staging/production region still to decide | LOW | Owner | Open (D-14) | P-18 |
| M0-I5 | Missing asset | Logo (AS-04); text wordmark approved meanwhile | LOW | Owner | Open | P-19 |
| M0-I6 | Note | Supabase CLI deprecates `--project-ref` (warning only); switch to `--remote=<ref>` when convenient | LOW | Coordinator | Open | — |
