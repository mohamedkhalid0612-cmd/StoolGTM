# Integrations

> Every external service the MVP depends on. No new provider is added without an approved decision (`decisions.md`). Credentials live only in server-side environment variables or Supabase secrets; `.env.example` lists names only.

## Summary

| Provider | Purpose | Priority | Approved? | Credentials available? |
|----------|---------|----------|-----------|------------------------|
| Supabase | Database, Auth, RLS, Queues, pg_cron, Edge Functions | P0 | Yes (PRD §12.3) | No (D-02) |
| Firecrawl | Read company web pages | P0 | Yes (PRD §12.3) | No (D-02) |
| Anthropic Claude API | Fact extraction, drafting | P0 | Yes (PRD §12.3) | No (D-01) |
| Hugging Face Spaces | Host the Next.js app | P0 (staging) | Yes, details open (AN-09, D-04) | No (D-02) |
| Invitation email | Send member invitations | P0 (M1) | **Open (D-10)** | — |
| Gmail API / Microsoft Graph | Send approved emails | P1 (F1) | Only if F1 | — |
| Companies House API | Confirm UK companies | P1 (F4) | Only if F4 | — |
| LinkedIn | — | Not planned | Never automated | — |

---

## Supabase

| Item | Detail |
|------|--------|
| Purpose | PostgreSQL with RLS, Auth, Queues, pg_cron, Edge Functions |
| Data sent | All product data |
| Auth | Publishable key `sb_publishable_…` (browser, user session; replaces the legacy anon key); secret key `sb_secret_…` (server and Edge Functions only; replaces the legacy service-role key). Legacy keys are retired by Supabase in early 2027 |
| Environment variables | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`; optional `SUPABASE_DB_URL` (connection string for CLI, migrations and admin scripts only, never the app) |
| Rate limits / limits | Plan-dependent; Edge Function run-time limit to be confirmed in SP-01 |
| Errors and retries | Queue redelivery after visibility timeout; 3 attempts then `FAILED` |
| Idempotency | One active run per company (unique index); completed work detected on redelivery |
| Security | RLS on every organization table; service key never in the browser |
| Privacy | Hosting region to be chosen with the project (GDPR: EU/UK region recommended) |
| Test environment | Supabase **cloud dev project** (CR-001; no local Docker). Tests create `test_`-prefixed organizations and delete them afterwards. CI also checks migrations on a throwaway database on GitHub's runner |
| Projects | Dev (current project) · Staging (separate project, M7) · Production (separate, after pilot decision) |
| CLI access | `SUPABASE_DB_URL` (session-pooler connection string) for `db push`; `SUPABASE_ACCESS_TOKEN` (personal access token) for Edge Function deploys and secrets. Both secret, `.env` only |
| Failure behaviour | Jobs wait in the queue; UI shows status; nothing lost |
| Monitoring | Run-log tables; Supabase dashboard |
| Cost | Free tier for build; paid tier for pilot backups (PRD §11.5) |
| Lock-in | Medium: standard Postgres; Queues/Edge Functions are Supabase-specific |

## Firecrawl

| Item | Detail |
|------|--------|
| Purpose | Fetch one public page of a company's own website as markdown |
| Endpoint | `/scrape` only. **Never** `/crawl`, `/map`, `/search` |
| Proxy | **Basic only.** Stealth/enhanced/auto proxy is forbidden (prohibited action P4); asserted in every call and in a CI scan |
| Data sent | One URL per call, on the company's registrable domain, after our robots.txt check |
| Data received | Markdown, final URL, status code |
| Auth | `FIRECRAWL_API_KEY` (server only) |
| Rate limits | Our limit: 1 request/second per domain, ≤10 pages per company. Provider plan limits apply (free tier listed at 1,000 credits/month) |
| Timeout | Per-page timeout (value set in M3; recorded in `milestone-03`) |
| Retries | One retry for timeouts/5xx; none for 401/403/429 |
| Failure behaviour | Blocked or protected page → `RESTRICTED`; never escalate proxy |
| Privacy | Only public pages; keep ≤300-character snippets; discard markdown after extraction |
| Test environment | msw mock returning fixture pages from `tests/fixtures/sites` |
| Cost | 1 credit per basic page; about 10 credits per company |
| Lock-in | Low: wrapper `lib/research/fetch` can be swapped |

## Anthropic Claude API

| Item | Detail |
|------|--------|
| Purpose | Extract facts with exact snippets from page markdown; write drafts from citable facts |
| Model | Claude Opus 5.5 (`claude-opus-5-5`); effort `low` for extraction, `medium` for drafting |
| SDK | `@anthropic-ai/sdk` (TypeScript); Deno compatibility verified in SP-02 |
| Data sent | Cleaned page markdown (as marked untrusted data), ICP rules, citable facts |
| Data received | Structured JSON validated by Zod |
| Auth | `ANTHROPIC_API_KEY` (server only; company Console account, D-01) |
| Errors | SDK retries for rate limits and 5xx; schema failure treated like a validator failure (one retry, then `NEEDS_RESOLUTION`) |
| Refusals | Server-side fallback enabled; logged |
| Tools | **None.** The model never receives tools |
| Privacy | No personal data beyond user-supplied role contacts; processor listed in the processor register (NFR-PRIV-6) |
| Test environment | Mock returning fixtures from `tests/fixtures/ai` |
| Cost | About $4 per million input tokens and $20 per million output tokens; about $0.07 per company (estimate; measure) |
| Lock-in | Medium: prompts and schemas are portable; the SDK call sits behind `lib/ai/client.ts` |

## Hugging Face Spaces

| Item | Detail |
|------|--------|
| Purpose | Host the Next.js app (Docker Space) |
| Open questions | Which account or existing Space (AN-09); always-on hardware for the pilot (D-04) |
| Environment variables | Space secrets mirror the server variables above |
| Limitation | Free Spaces sleep when idle; background jobs run in Supabase so they are not affected |

## Invitation email (decision D-10)

Supabase Auth sends invitation and password emails. Recommendation: Supabase built-in email for development (rate-limited) and a custom SMTP provider (Resend recommended, Postmark alternative) for the pilot. **Not chosen yet.**

## P1 integrations (only after founder decisions)

- **Gmail API / Microsoft Graph** (F1): OAuth send-only scopes, no passwords, idempotency key per draft version (PRD §5.4).
- **Companies House** (F4): 600 requests per 5 minutes per key; company data only; terms must be read first.
