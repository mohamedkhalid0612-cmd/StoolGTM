# M1: Identity, Organizations & App Shell: Implementation Report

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

## WS-FE section (frontend, branch `ws/fe/m1-shell`)

- **Implemented:** Tailwind theme with the exact design tokens, Inter via `next/font`; app shell (sidebar, mobile menu, skip link, wordmark text `StoolGTM`); sign-in, sign-up, first-time organization creation, home checklist, members and roles, ICP form with rules preview and version history; `StatusBadge`, `ProvenanceBadge`, alert/empty/error/loading components; typed API client validating every response with `lib/contracts`; msw-based mock mode (`NEXT_PUBLIC_UI_MOCK=1`).
- **Deviations:** (1) added `postcss.config.mjs` (root config, missing; ERR-FE-001). (2) Added functional colours `danger` and `warning` (errors cannot be green) and the proposed `muted-aa` (#5B6B63) for small text because `#718078` measures 4.15:1 on white and 3.95:1 on #F7FAF7; approved tokens unchanged, proposal awaiting approval. (3) No `proxy.ts` session refresh (root file, coordinator-owned); the browser client refreshes tokens itself.
- **Evidence:** `evidence/fe/` (screenshots at 1280, 768, 375; `axe-report.json`).
- **Open:** real Supabase sign-in and the real routes are untested until WS-BE merges; mock mode covers them.

## WS-BE section (backend API + database)

Implemented the eight M1 routes in `lib/contracts/org.ts` with the guard `lib/server/auth.ts`, services `lib/server/services.ts`, domain rules `lib/domain/**` and a Supabase store (`lib/server/supabase-store.ts`). No migration or new table. Details, routes, tables and limits: `evidence/be/notes.md`. Errors: ERR-BE-001, ERR-BE-002. PR: branch `ws/be/m1-api` (link added by the coordinator at merge).
