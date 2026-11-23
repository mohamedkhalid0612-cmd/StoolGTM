# Architecture

> Source: PRD v2.2 §7. This document condenses it for builders and records technical spike results. Changes need a change request (`change-requests.md`).

## 1. System overview

```
┌──────────────────────────────────────┐
│ Next.js app (Hugging Face Space)     │
│  • React pages (UI)                  │
│  • API routes: roles, rules, states  │
└──────────────┬───────────────────────┘
               │ Supabase client (user session → RLS applies)
               ↓
┌──────────────────────────────────────────────────────────────┐
│ Supabase                                                     │
│  • PostgreSQL + Row-Level Security (organization isolation)  │
│  • Auth (login, sessions)                                    │
│  • Queues (research and draft jobs) + pg_cron                │
│  • Edge Functions (TypeScript): research-company, write-draft│
└─────────┬───────────────────────────────────┬────────────────┘
          │ /scrape, basic proxy only         │ structured JSON
          ↓                                   ↓
   Firecrawl API                        Claude API (Opus 5.5)
```

LinkedIn: never automated. Send-after-approval (P1): separate send service, off until founder decision F1.

## 2. Principles

| Principle | Rule for builders |
|-----------|-------------------|
| Fixed pipeline | Code decides every action; Claude only turns text into JSON and never receives tools |
| Safety in two layers | Every rule enforced in code **and** in the database where possible (RLS, unique indexes, CHECK constraints, insert-only audit) |
| Contracts first | Shapes shared between UI, API and functions live in `lib/contracts` (Zod) and change only through a coordinator PR |
| Data is never instructions | Page text, CSV notes and names go to Claude only inside a marked data block |
| Fail safe | When unsure, stop and hand to a human (`NEEDS_RESOLUTION`, `RESTRICTED`, holds) |
| Cloud dev project (CR-001) | No local Docker. The current Supabase project is **development only**; staging and production are separate projects. Never run destructive resets against the cloud; migrations are forward-only |

## 3. Components

| Component | Responsibility | Owner workstream |
|-----------|----------------|------------------|
| React pages (`app/(ui)`) | Screens in PRD §6.4 | WS-FE |
| API routes (`app/api`) | Role and organization checks, validation, gates, state transitions | WS-BE |
| Domain library (`lib/domain`) | Normalization, gates, labels, scoring, draft validator, state machines | WS-BE |
| Contracts (`lib/contracts`) | Zod schemas, shared types, canonical regexes, status enums | Coordinator |
| Research library (`lib/research`) | robots.txt, domain checks, page selection, rate limiting, Firecrawl wrapper | WS-AI |
| AI library (`lib/ai`) | Claude client, prompts, extraction and drafting calls, mock | WS-AI |
| Edge Functions (`supabase/functions`) | `research-company`, `write-draft` | WS-AI |
| Schema migrations | Tables, indexes, constraints | WS-BE |
| Queue and cron migrations | Supabase Queues, pg_cron schedules | WS-AI |
| Security migrations | RLS policies, grants, insert-only audit | WS-SEC |

## 4. Data model

PRD §7.8 (entities: Organization, User, ICP, ImportJob, ImportRow, Company, Contact, ResearchRun, Finding, Score, Draft, SuppressionEntry, ClientEntry, Hold, AuditEvent, RunLogEntry, UsageCounter; SendRecord for P1). Key constraints:

| Constraint | Purpose |
|-----------|---------|
| Unique `(org_id, domain_normalized)` | Duplicate protection |
| Partial unique `(org_id, company_number)` | Registry duplicates |
| Partial unique active run per company | One research run at a time |
| `CHECK` on `contacts.email` using the canonical regex from `lib/contracts` | Email format (AN-10) |
| Insert-only `audit_events` | Append-only audit |
| RLS on every `org_id` table | Organization isolation |

## 5. Status values and state machines

PRD §6.3 (company statuses) and §7.8 (draft states). Enums live in `lib/contracts/status.ts`; database enums are generated from the same list.

## 6. Security architecture

PRD §7.9: browser uses only the anon key and the user's session; API routes check role and organization (404 for other organizations); Edge Functions use the service key but take `org_id` only from the job record created by an authorized API call; secrets only in server environment variables or Supabase secrets.

## 7. Technical spikes (M0)

Per **CR-001**, spikes run against the Supabase **cloud dev project** (no local Docker).

| Spike | Question | Method | Result |
|-------|----------|--------|--------|
| SP-01 (AN-07) | Does research for one company (≤10 pages at 1 request/second + one Claude call) fit inside one Edge Function run? | Spike function `spike-m0-runtime` deployed to the dev project: 10 one-second waits + 20 s simulated AI call | **PASS 2026-11-23**: full run 30.1 s (HTTP 200) vs documented limits: wall clock 150 s (free) / 400 s (paid), **CPU 2 s** (async I/O excluded), memory 256 MB, idle timeout 150 s. Function deleted after the spike |
| SP-02 (AN-08) | Do `@anthropic-ai/sdk` and a plain `fetch` Firecrawl call work inside Deno Edge Functions? | Same spike function: `npm:@anthropic-ai/sdk@1.12.0` client created and a request sent to a reserved unreachable host; `fetch` HEAD to example.com | **PASS 2026-11-23**: SDK loaded, request path executed (APIConnectionError as expected), fetch HTTP 200. Deployed without Docker (`--use-api`) |
| SP-03 | Do Supabase Queues + pg_cron trigger the function reliably and redeliver on failure? | Migration `*_ai_m0_queue_extensions.sql` (pgmq, pg_cron); then via `npm run cloud -- db:query`: send, read (vt 20 s), re-read, wait 25 s, re-read; schedule and unschedule a cron job; drop queue | **PASS 2026-11-23**: message hidden while in flight (0 visible), redelivered after timeout (read_ct 2); cron job registered active and removed; 0 spike queues/jobs left. First attempt with a 3 s timeout was invalid (CLI start-up > 3 s, ERR-CO-010) |
| SP-04 (AN-10) | Do the Postgres regex and the Zod rule agree on the AC19–AC21 fixtures? | `node scripts/spikes/sp04-email-rule.mjs`: inserts 14 addresses into `contacts` in a temporary `test_m0_*` organization and compares with the code rule; deletes the test data | **PASS 2026-11-23**: 14/14 agree; also verified 18/18 tables reachable with the secret key, anonymous key denied (401/42501), cleanup OK |

**Finding during M0 (ERR-CO-009):** this Supabase project does not grant table privileges to API roles automatically. Migration `20261123000200_sec_m0_grants.sql` grants them explicitly (service role read/write; authenticated read/write but still blocked by RLS; anon none; audit log insert-only). Every new table needs explicit grants in a `sec` migration.

**Design consequence of SP-01:** the 2 s CPU limit counts computation, not waiting. Research must keep page parsing and snippet checks lean (one company per run, ≤10 pages, markdown from Firecrawl rather than HTML parsing). Tracked as risk RK28.

**Supabase security advisor (2026-11-23):** `db advisors --type security` → no issues found.

**Fallback if SP-01 to SP-03 fail:** run the pipeline from a Next.js API route triggered by pg_cron. This is a material change and needs a change request and the owner's approval.

## 8. Open technical decisions

D-11 (UI kit and font), D-12 (package manager), D-04 / AN-09 (hosting details). See `decisions.md`.
