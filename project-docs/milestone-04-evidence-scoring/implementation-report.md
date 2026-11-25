# M4: Evidence & Scoring: Implementation Report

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

## Coordinator section (2026-11-25)

- **Delivered:** `computeScore` (plain code, exact rules in `m4-kickoff.md`); extraction in the executor with verification, staleness, conflicts, injection flag, `saveFindings`, `saveScore`; the development queue extractor (one Claude Code task per run, awaited in the in-process runner, run log shows `awaiting_ai`); mock extraction fixtures; findings, score and resolution routes; read-only RLS and grants for `findings` and `scores`; findings list, score card, conflict resolution and waiting-for-Claude-Code screens; prompt-injection and queue security tests; scan rules S4 and S13; live acceptance suites.
- **PRs merged:** #21 WS-AI `b25658d`, #18 WS-BE `2c3170f`, #20 WS-SEC `d2b12b7`, #22 WS-FE `bcc86d1`, #19 WS-QA `1b506dc`. Coordinator: join of backend to `computeScore` and the batch extractor with integration tests (`aebb53a`), the security static-review exception (ERR-CO-033), PRD evidence log events and mock sub-domain fix (ERR-CO-032).
- **Migrations applied (owner approval 2026-11-25):** the four listed in `test.md`.
- **Not run:** the production extractor (paid API) and the Edge Function with extraction. In development, Claude Code answers through the queue.
