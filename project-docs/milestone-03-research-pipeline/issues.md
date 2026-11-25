# M3: Research Pipeline: Issues

| ID | Type (bug / tech debt / deferred / risk) | Description | Severity | Owner | Status | Link |
|----|------------------------------------------|-------------|----------|-------|--------|------|
| — | — | No issues recorded yet | — | — | — | — |
| M3-I1 | not verified | Production path never run: deploy `research-company`, create the two Vault secrets (`research_worker_url`, `research_worker_secret`) and the function secret, then one real run through queue and cron | High (before go-live) | Owner approval, coordinator | Open |
| M3-I2 | advisor | `pg_net` was in the `public` schema (WARN) | Low | Coordinator | **Resolved 2026-11-25** (migration `20261126030300`, owner approved; advisor clean) |
| M3-I3 | tech debt | `research-worker-wake` cron job runs every minute while the worker is not deployed (no-op) | Low | Coordinator | Open |
| M3-I4 | not measured | NFR-PERF-4 throughput and NFR-REL-3 outage behaviour with the real queue | Medium | WS-AI, coordinator | Open |
| M3-I5 | deferred | Manual keyboard-only and screen-reader pass of the research screens; first manual try of the screens against the real backend | Medium | Owner / WS-FE | Open |
| M3-I6 | process | Live tests need the live-test server configuration (`STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess`, `MOCK_RUN_SLEEP_MS=400` for AC33); CI does not run live suites (M1-I1) | Medium | Coordinator | Open |
