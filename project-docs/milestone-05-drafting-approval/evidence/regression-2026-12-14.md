# Live regression of the earlier milestones, 2026-12-14

> Run by the coordinator with the owner's yes ("Yes, run it", 2026-12-14): every live file of `tests/security` and `tests/acceptance` that the clean M5 run (`m5-final-run-2026-12-14.md`) did not already cover, against the development database, with test organizations and users created and removed by the harness, the mock AI and the mock page reader. No Firecrawl, no paid AI, no migration applied. The database credentials come from `.env`, loaded by node, and appear nowhere in the result files (checked).

## How it was run

- Code: local `main` at `3da2682` plus the uncommitted test fixes of the day. A production build, started as `AI_PROVIDER=mock`, `STOOL_ALLOW_DEV_PROVIDERS=1`, `RUN_DISPATCHER=inprocess`.
- **Part 1** (port 3057): 78 acceptance files (without the M5 files and the M5 halves of AC09, AC10, AC27 and AC30) and 43 security files, in six groups, `--no-file-parallelism` (Supabase Auth answers 429 otherwise, ERR-CO-027).
- **Part 2** (port 3058, the same build also started with `DISCOVERY_PROVIDER=mock`, and `M4B_READY=1`, `CR008_READY=1`, `CR014_READY=1`): the 30 files that skip without those flags (M4b `AC38` to `AC45`, CR-008 `AC61` to `AC66`, CR-014 `CR014-PS01` to `PS16`), in four groups. Their part 1 results (skipped) are replaced by these.
- The result files are `regression-2026-12-14/*.json` (one per group, test names and states only).

## Result

| | Files | Passed | Failed | Skipped |
|---|---|---|---|---|
| Security (`tests/security`) | 43 | 1,027 | 0 | 0 |
| Acceptance (`tests/acceptance`, without the M5 files) | 78 | 585 | 0 | 40 |
| **Earlier milestones, live, together** | **121** | **1,612** | **0** | **40** |
| (for reference) M5 live run, 2026-12-14 | 23 | 255 | 0 | 1 |

Groups: part 1 took 339, 328, 231, 175, 317 and 259 seconds (about 27 minutes), part 2 took 399, 208, 227 and 302 seconds (about 19 minutes). Offline, the whole repository passes as well: 4,785 passed, 0 failed.

## What failed first, and what it was

Two test-side faults, no product fault. Both are fixed in test code only and both files pass again:

| Case | What happened | Cause | Result |
|---|---|---|---|
| `rls-m5` "every draft route answers 404 for another organization's draft..." | Timed out at 30 s in the full run and in two runs of the file alone | The test makes about 55 requests (three roles, nine routes, each against a real and an unknown id) to the app and the cloud database; the default limit is 30 s (ERR-QA-026) | Limit set to 180 s; file 33 of 33 passed (160 s). |
| `rls-cr012` (2 route cases) | Skipped without a message in the result | The seed read `rows[0].id` from a helper that already returns one row, threw, and a `try`/`catch` turned the failure into a warning that skips the two route cases (ERR-QA-027) | Seed corrected; file 10 of 10 passed (the two route cases ran: an organization naming another organization's research run gets the same 404 as an unknown key, writes nothing and is audited; the bell never lists another organization's events and a body naming another organization is refused) |

## What was skipped (40) and why

| Skipped | Count | Reason |
|---|---|---|
| CR-014 "layer 2" cases of `CR014-PS03` to `PS16` | 35 | They need an app whose AI answers are controlled per test (`CR014_DOMAIN_*`) or the file queue with nobody answering (`CR014_QUEUE=file`). Layer 1 of the same files passed |
| Real-site suites `M3-real-firecrawl`, `M4-real-queue`, `CR004-live-queue` | 3 | They read a real website (`M3_REAL_SITE`, `M4_REAL_SITE`, `CR004_SITE`) and, for Firecrawl, use the paid key. Not run by design |
| `AC61` "a site that lists no social link", `AC64` "with no provider set up the step is skipped" | 2 | They need a second fixture domain (`CR008_PLAIN_DOMAIN`) and an app started without a discovery provider (`CR008_NOPROVIDER_BASE`) |

None of these is a failure. They are opt-in by design in the suites that own them. Not run today: the paid AI, Firecrawl, a real browser reload, the usability check.

## Tidy-up

Both test servers (3057 and 3058) were started by the coordinator for this run and are stopped after it.
