# M1: Identity, Organizations & App Shell: Issues

| ID | Type | Description | Severity | Owner | Status |
|----|------|-------------|----------|-------|--------|
| M1-I1 | tech debt | CI "database" job does not apply migrations (`supabase db start` only); needs a migration-applying job against a clean DB (was M0-I7) | Medium | Coordinator | Open (before M2) |
| M1-I2 | risk | Node 20 locally/CI; supabase-js warns and needs `--experimental-websocket`. Move to Node 22 (CI `node-version`, `engines`) (ERR-CO-015) | Medium | Owner decision | Open |
| M1-I3 | deferred | Keyboard-only ICP flow (T-M1-06) not manually verified; axe and 375/768/1280 checks were run in mock mode only | Low | WS-FE / QA | Open |
| M1-I4 | decision | `muted-aa` (#5B6B63) token: approved `#718078` measures 4.15:1 on white; owner approval needed | Low | Owner | Open |
| M1-I5 | tech debt | No `proxy.ts` session refresh (browser client refreshes tokens) | Low | WS-FE/BE | Open |
| M1-I6 | external | Branch protection on `main`; CI results unreadable by token (ERR-CO-012) | Low | Owner | Open |
| M1-I7 | blocked | 3 AC30 cases for M2/M3/M5 routes are skipped (BLOCKED until those routes exist) | Info | WS-QA | Open |
| M1-I8 | not verified | Real browser sign-in/sign-up against Supabase Auth (email provider D-10); UI verified in mock mode, API verified live | Medium | Coordinator | Open |
| M1-I9 | blocked | CR-003 live generation with the REAL AI: ANTHROPIC_API_KEY is still empty and AI_PROVIDER is `mock` in `.env`. Migration `20261124010000_be_m1_icp_from_website.sql` was APPLIED to the dev project on 2026-11-24 with owner approval (via the Management API, ERR-CO-021). Live suites pass with the mock AI (132 passed, 3 blocked). Firecrawl key verified (example.com read, HTTP 200) | High | Owner | Open (Anthropic key) |
| M1-I10 | risk | Founder decision F9 (AI-suggested ICP) is unsigned; the ICP is activated without a human confirmation step because the owner asked for a fully automatic flow | Medium | Owner | Open |
| M1-I11 | tech debt | DNS check for the SSRF guard is a lookup before the fetch (small time-of-check gap); page fetches go through Firecrawl, not our server | Low | Coordinator | Open |
| M1-I12 | tech debt | Generation runs inside one request (up to about 60 s). Move to a queued job in M3 with the research pipeline | Low | WS-AI | Open |
