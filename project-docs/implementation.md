# Implementation Roadmap

> Status: **planning**. Readiness: M0 🟡 READY AFTER CLARIFICATIONS (GitHub repo URL) · M1+ 🔴 BLOCKED (UI design prompt, product name and logo).
> Last updated: 2026-11-23

## 1. Project overview

A web application for small B2B service agencies that turns an Ideal Customer Profile and the agency's own company lists into **source-linked research, per-criterion fit scores and validated message drafts that a human approves** before anything is sent. Full requirements: PRD v2.2 (`docs/prd/gtm-mvp-prd-v2.md`).

## 2. Current state

| Area | State |
|------|-------|
| Code | None. The repository holds documents only |
| Git | No repository yet; the project owner is creating a GitHub repository (D-08) |
| Accounts | No Supabase, Firecrawl, Claude or Hugging Face accounts yet (PRD D-01, D-02) |
| Design | Reference image received (style only); UI design prompt not yet received (D-06) |
| Brand | No product name or logo (D-07) |
| Decisions | Founder decisions F1–F9 unsigned; build proceeds on PRD recommendations, marked provisional |

## 3. Target state (end of M7)

All P0 requirements implemented and verified: a staging deployment where an Admin sets an ICP, a Researcher imports companies, research runs through Firecrawl and Claude, scores and drafts appear with evidence, and a Reviewer approves and copies or exports messages. All 34 P0 acceptance cases pass with real test output; safety scans clean; documentation matches the code.

## 4. Architecture summary

Next.js (React pages + API routes, TypeScript) hosted on a Hugging Face Space · Supabase (PostgreSQL with Row-Level Security, Auth, Queues, pg_cron, Edge Functions) · Firecrawl `/scrape` (basic proxy only) behind our own robots.txt, domain and rate checks · Claude API (Claude Opus 5.5) with structured output · Zod contracts shared in `lib/contracts` · Vitest + msw tests. Details: `architecture.md`.

## 5. Major technical decisions

| Decision | Source | Status |
|----------|--------|--------|
| TypeScript only; no Python | PRD §12.3 | Approved by developer |
| Supabase for data, auth, jobs, email-format checks | PRD §12.3 | Approved by developer |
| Firecrawl `/scrape` with basic proxy only | PRD §12.3 | Approved by developer |
| Claude API as the only AI provider | PRD §12.3 | Approved by developer |
| No automated LinkedIn sending | PRD §5.6 | Final |
| Fixed pipeline; AI has no tools | PRD §7.7 | Final |
| UI kit, font, package manager | D-11, D-12 | **Open** |

## 6. Milestones

| # | Milestone | Objective | Acceptance cases | Gate needs |
|---|-----------|-----------|------------------|-----------|
| M0 | Foundation & contracts (no UI) | Repo, scaffold, CI, shared contracts, schema draft, technical spikes | — (CI green, spikes recorded) | GitHub URL |
| M1 | Identity, organizations & app shell | Auth, orgs, roles, RLS baseline, design system, ICP form | AC01, AC02, AC27, AC30 | **UI design prompt, name, logo** |
| M2 | Data intake | Import, attestation, normalize/validate, gates, holds, lists | AC03–AC10, AC19–AC21, AC31 | M1 🟢 |
| M3 | Research pipeline | Queues, pg_cron, Edge Function, robots, domains, Firecrawl, cancel, run log | AC11–AC14, AC33 | M2 🟢; Firecrawl key for real tests |
| M4 | Evidence & scoring | Claude extraction, snippet check, labels, scoring + UI | AC15–AC18, AC24 | M3 🟢; Claude key for real tests |
| M4b | Lead discovery & shortlist (CR-006) | Discovery from the verified ICP, company-only filter, best-match ranking, shortlist and confirmation, daily cap, research starts from the confirmed shortlist | AC38–AC45 (draft) | M4 🟢; decision D-15 for the real source |
| M4c | ICP depth (CR-007, stage 1) | Optional extra fields, customer type, offering separated from customers, sections, qualification criteria built by code, computed confidence, edit and per-section regenerate | AC46 to AC52 (draft) | M4 🟢 |
| M4d | Offers and selection (CR-007, stage 2) | Exactly three offers, guarantee safety in code, comparison, edit, regenerate, select one, confirmation, hand-off to discovery | AC53 to AC60 (draft) | M4c 🟢 |
| M5 | Drafting & approval | Draft function, validator, approval view, DE gate, copy/export | AC22, AC23, AC25, AC26, AC28 | M4 🟢 |
| M6 | Governance & hardening | Logs UI, caps, cancellation runbook, safety scans, accessibility, performance | AC29, AC32, AC34, AC35 | M5 🟢 |
| M7 | Staging release & alpha readiness | Staging deploy, end-to-end demo, runbooks | All P0 cases | M6 🟢; HF Space, staging keys |

P1 items (send-after-approval, Companies House, outcomes, retention jobs) are planned after M7 and only with the founder's decisions.

## 7. Sequence and critical path

```
M0 → M1 → M2 → M3 → M4 → M5 → M6 → M7
```

The critical path is linear because each milestone builds on the data the previous one produces. **Parallelism is inside each milestone** (frontend, backend, AI pipeline, security, QA work at the same time; see `coordination.md`). The AI pipeline's library code (robots, domains, Firecrawl wrapper, extraction schema) may be written during M1–M2 against contracts and mocks and merged under M3/M4.

**Critical-path inputs:** GitHub URL (M0) → UI prompt + name + logo (M1) → Firecrawl and Claude keys (real tests in M3/M4) → Hugging Face Space (M7).

## 8. Proposed schedule (pending decision D-13)

| Milestone | Proposed working day | Notes |
|-----------|----------------------|-------|
| M0 | 2026-11-23 to 24 | Starts as soon as the GitHub URL arrives |
| M1 | 2026-11-24 to 25 | Only after the UI gate passes |
| M2 | 2026-11-25 | |
| M3 + M4 | 2026-11-26 to 27 | AI library work runs ahead from M1 |
| M5 | 2026-11-27 | |
| M6 + M7 | 2026-11-30 | Stretch: may move past 2026-11-30 (D-13) |

If a milestone slips, the next one is re-planned the same day; P1/P2 work is cut before any P0 work. A milestone never starts after its predecessor is 🔴.

## 9. Required inputs

See `assets.md` and `decisions.md`. Blocking: D-06 (UI prompt), D-07 (name/logo), D-08 (GitHub URL). Needed for real-integration tests: D-01, D-02.

## 10. Major risks

See `risk-register.md`. Top three: schedule (6 working days), unverified Edge Function limits and Deno SDK support (spikes in M0), and late credentials (mocks keep work moving; real tests marked BLOCKED, never hidden).

## 11. Testing strategy

See `testing-strategy.md`. Every milestone has a `test.md`; acceptance cases from PRD §13.10 are the core; forecast scenarios cover rate limits, provider downtime, duplicates, large files and unauthorized access.

## 12. Release strategy

PRD §8.1: build (M0–M7) → internal alpha (5 days) → closed pilot with 2–3 agencies (4 weeks) → review and founder decisions. Feature flags (send-after-approval F1, Companies House F4) ship **off**.

## 13. Completion criteria

1. All P0 acceptance cases pass in CI with real output.
2. Safety scans clean: no send route with F1 off, no Firecrawl stealth/auto proxy, no banned packages.
3. Row-level security tests pass for every organization table.
4. Worked example (PRD §4.3) runs end to end on staging.
5. Every milestone has a 🟢 or 🟡 validation report; no open critical defects.
6. `requirements-traceability.md` shows every P0 requirement verified.
