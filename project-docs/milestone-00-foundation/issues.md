# M0: Foundation & Contracts (no UI): Issues

| ID | Type | Description | Severity | Owner | Status | Link |
|----|------|-------------|----------|-------|--------|------|
| M0-I1 | Blocker for M1 kickoff | Token fixed and first push done (2026-11-23, 7 commits on `origin/main`). **CI result not yet verified**: the token cannot read Actions/Checks (403) | HIGH | Owner | Open until CI result confirmed | ERR-CO-012 |
| M0-I2 | Risk | Edge Function CPU limit 2 s may constrain page parsing | MEDIUM | WS-AI | Open (measure in M3) | RK28 |
| M0-I3 | Tech debt | No `deno check` for `supabase/functions` in CI yet | LOW | Coordinator + WS-AI | Planned M3 | ERR-CO-011 |
| M0-I4 | Risk | Dev project region is Tokyo; staging/production region still to decide | LOW | Owner | Open (D-14) | P-18 |
| M0-I5 | Missing asset | Logo (AS-04); text wordmark approved meanwhile | LOW | Owner | Open | P-19 |
| M0-I6 | Note | Supabase CLI deprecates `--project-ref` (warning only); switch to `--remote=<ref>` when convenient | LOW | Coordinator | Open | — |
