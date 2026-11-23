# M1: Identity, Organizations & App Shell: Implementation Report

> Status: **COMPLETE (coordinator section)**. Built from real PRs and commits only. Workstream sections follow the table.

| Section | Content |
|---------|---------|
| What was implemented | Org/member/ICP API with guard and versioning (WS-BE); RLS policies, grants review, append-only audit, safety scan S7-S9 (WS-SEC); research/AI library groundwork, not wired until M3 (WS-AI); acceptance suites AC01/AC02/AC27/AC30 and harness (WS-QA); design system, app shell, auth, members, ICP form (WS-FE). |
| PRs merged (links) | #2 WS-BE `ebd21e8`, #1 WS-SEC `90b3122`, #4 WS-AI `a25c9a5`, #3 WS-QA `143d045`, #5 WS-FE `e94514a` (https://github.com/mohamedkhalid0612-cmd/StoolGTM/pulls). Coordinator fix `cdcb335` on PR #2; test fix `298c0d5`. |
| Files / components changed | See the merged PRs; ownership rules held (one flagged root file: `postcss.config.mjs`, kept). |
| Architecture changes | None. CR-001 (cloud dev DB, no Docker) applies. |
| Deviations from plan (with change request IDs) | CR-001, CR-002; WS-FE added postcss.config.mjs (ERR-FE-001); extra functional colours and proposed `muted-aa` token awaiting owner approval. |
| Technical decisions made | Coordinator merges (D-09); standing consent P-21 for dev DB; invited-member lookup via service client scoped to verified user (ERR-CO-017). |
| Problems encountered (link `../errors-log.md` IDs) | ERR-CO-013 to ERR-CO-017, ERR-FE-001, ERR-BE-*, ERR-SEC-001, ERR-QA-*. |
| Resolutions | All fixed or worked around; Node 22 decision still open (ERR-CO-015). |
| Remaining issues (link `issues.md`) | See `issues.md`. |

## WS-FE section (frontend, branch `ws/fe/m1-shell`)

- **Implemented:** Tailwind theme with the exact design tokens, Inter via `next/font`; app shell (sidebar, mobile menu, skip link, wordmark text `StoolGTM`); sign-in, sign-up, first-time organization creation, home checklist, members and roles, ICP form with rules preview and version history; `StatusBadge`, `ProvenanceBadge`, alert/empty/error/loading components; typed API client validating every response with `lib/contracts`; msw-based mock mode (`NEXT_PUBLIC_UI_MOCK=1`).
- **Deviations:** (1) added `postcss.config.mjs` (root config, missing; ERR-FE-001). (2) Added functional colours `danger` and `warning` (errors cannot be green) and the proposed `muted-aa` (#5B6B63) for small text because `#718078` measures 4.15:1 on white and 3.95:1 on #F7FAF7; approved tokens unchanged, proposal awaiting approval. (3) No `proxy.ts` session refresh (root file, coordinator-owned); the browser client refreshes tokens itself.
- **Evidence:** `evidence/fe/` (screenshots at 1280, 768, 375; `axe-report.json`).
- **Open:** real Supabase sign-in and the real routes are untested until WS-BE merges; mock mode covers them.

## WS-BE section (backend API + database)

Implemented the eight M1 routes in `lib/contracts/org.ts` with the guard `lib/server/auth.ts`, services `lib/server/services.ts`, domain rules `lib/domain/**` and a Supabase store (`lib/server/supabase-store.ts`). No migration or new table. Details, routes, tables and limits: `evidence/be/notes.md`. Errors: ERR-BE-001, ERR-BE-002. PR: branch `ws/be/m1-api` (link added by the coordinator at merge).
