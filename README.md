# StoolGTM

Research-first B2B prospecting assistant (MVP). It turns an Ideal Customer Profile and an agency's own company lists into **source-linked research, per-criterion fit scores and validated message drafts that a human approves** before anything is sent.

- **What to build:** `docs/prd/gtm-mvp-prd-v2.md` (PRD v2.2)
- **How we build it:** `project-docs/` (start with `project-docs/README.md`)
- **Current milestone:** M0, Foundation & Contracts (no UI until the UI gate passes)

## Stack

Next.js 16 (React 19, TypeScript) · Supabase (PostgreSQL + Row-Level Security, Auth, Queues, pg_cron, Edge Functions) · Firecrawl (`/scrape`, basic proxy only) · Claude API · Zod · Vitest

## Getting started

Requirements: Node.js 20.9+, Git. **No Docker needed**: development uses the Supabase cloud dev project (change request CR-001).

```bash
npm install
cp .env.example .env            # fill in your own values; .env is git-ignored
npm run cloud -- status         # shows which credentials are present (never their values)
npm run cloud -- db:push:dry    # preview pending migrations for the cloud dev project
npm run cloud -- db:push        # apply them
npm run dev                     # http://localhost:3000
```

The current Supabase project is for **development only**; staging and production are separate projects.

## Checks (same as CI)

```bash
npm run check             # lint + typecheck + unit tests + safety scan
npm run build
npm run e2e               # end-to-end tests on the mock build (see tests/e2e/README.md); advisory in CI
```

> On Windows, the npm scripts call tools through `node node_modules/...` on purpose: folder paths containing `&` break the usual command shims (see `project-docs/errors-log.md`, ERR-CO-006). Use `npm run supabase -- <args>` instead of `npx supabase`.

## Rules every contributor follows

- Work only in the folders your workstream owns (`project-docs/coordination.md`).
- Shared contracts live in `lib/contracts`; changes go through the coordinator.
- Never commit secrets; never paste keys into issues, PRs or chat.
- Hard product rules (PRD v2.2): Claude gets no tools; Firecrawl `/scrape` with basic proxy only, after our robots.txt check; own domain only; ≤10 pages; 1 request/second; no automated LinkedIn; no email guessing; no bulk approve; nothing is sent automatically.
- Record every error you fix in `project-docs/errors-log.md` (your own section).
