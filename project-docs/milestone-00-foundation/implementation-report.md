# M0: Foundation & Contracts (no UI): Implementation Report

> Completed 2026-11-23 by the coordinator. All work in commits on local `main` (not yet pushed; see issues).

| Section | Content |
|---------|---------|
| What was implemented | Project docs (`project-docs/`, 9 milestone folders incl. M1b); Next.js 16.4.6 + React 19.3 + TypeScript scaffold with a placeholder page; dependencies (0 vulnerabilities); `lib/contracts` (status enums, email rule, research/score/draft/import schemas) with 18 tests; Supabase project config; migrations `be_m0_schema_draft` (18 tables, constraints, RLS deny-by-default), `sec_m0_grants` (explicit privileges, insert-only audit), `ai_m0_queue_extensions` (pgmq, pg_cron) applied to the dev project with owner confirmation; safety scan S1–S6; CI workflow; cloud helper (`npm run cloud`); token-based push helper (`npm run push`); spikes SP-01 to SP-04 |
| PRs merged | None (first push blocked; work is in local commits on `main`) |
| Files / components changed | `app/`, `lib/contracts/`, `supabase/config.toml`, `supabase/migrations/*`, `scripts/` (safety scan, cloud and git helpers, spikes), `.github/workflows/ci.yml`, root configs, `README.md`, `.env.example`, `.gitignore`, `.gitattributes`, `project-docs/**` |
| Architecture changes | CR-001: develop against the Supabase cloud dev project (no Docker). Explicit grants required for every table (ERR-CO-009). Deno code excluded from the Node toolchain (ERR-CO-011) |
| Deviations from plan | CR-001 (no local Supabase); CI not yet run on GitHub; spike function moved to `scripts/spikes/edge/` after deletion from Supabase |
| Technical decisions made | P-08 to P-19 in `decisions.md` (IDs, email rule, repo, product name, private commit email, Supabase keys, UI decisions, wordmark) |
| Problems encountered | ERR-CO-005 to ERR-CO-011 in `../errors-log.md` |
| Resolutions | All resolved except ERR-CO-007/008 (GitHub token permissions, owner action) |
| Remaining issues | See `issues.md` |
