# StoolGTM

Research-first B2B prospecting assistant (MVP). It turns an Ideal Customer Profile and an agency's own company lists into **source-linked research, per-criterion fit scores and validated message drafts that a human approves** before anything is sent.

- **What to build:** `docs/prd/gtm-mvp-prd-v2.md` (PRD v2.2)
- **How we build it:** `project-docs/` (start with `project-docs/README.md`)
- **Current milestone:** M0, Foundation & Contracts (no UI until the UI gate passes)

## Stack

Next.js 16 (React 19, TypeScript) · Supabase (PostgreSQL + Row-Level Security, Auth, Queues, pg_cron, Edge Functions) · Firecrawl (`/scrape`, basic proxy only) · Claude API · Zod · Vitest

## Getting started

Requirements: Node.js 20.9+, Docker Desktop (for local Supabase), Git.

```bash
npm install
cp .env.example .env      # then fill in your own values; .env is git-ignored
npm run db:start          # local Supabase in Docker (applies supabase/migrations)
npm run dev               # http://localhost:3000
```

## Checks (same as CI)

```bash
npm run check             # lint + typecheck + unit tests + safety scan
npm run build
```

> On Windows, the npm scripts call tools through `node node_modules/...` on purpose: folder paths containing `&` break the usual command shims (see `project-docs/errors-log.md`, ERR-CO-006). Use `npm run supabase -- <args>` instead of `npx supabase`.

## Rules every contributor follows

- Work only in the folders your workstream owns (`project-docs/coordination.md`).
- Shared contracts live in `lib/contracts`; changes go through the coordinator.
- Never commit secrets; never paste keys into issues, PRs or chat.
- Hard product rules (PRD v2.2): Claude gets no tools; Firecrawl `/scrape` with basic proxy only, after our robots.txt check; own domain only; ≤10 pages; 1 request/second; no automated LinkedIn; no email guessing; no bulk approve; nothing is sent automatically.
- Record every error you fix in `project-docs/errors-log.md` (your own section).
