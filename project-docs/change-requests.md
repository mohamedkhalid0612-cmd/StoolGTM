# Change Requests

> Any change to an approved requirement, decision or design is recorded here **before** it is implemented. Material changes need the owner's approval.

## How to raise a change

Copy the template, give it the next ID, and set Approval status to `PENDING`. The coordinator reviews it; the owner approves material changes.

```
### CR-NNN: <short title>
| Field | Value |
|-------|-------|
| Raised by / date | |
| Original requirement | (PRD ID and text) |
| Proposed change | |
| Reason | |
| Impact | |
| Affected milestones | |
| Technical impact | |
| UX impact | |
| Timeline impact | |
| Risk | |
| Recommendation | |
| Approval status | PENDING / APPROVED / REJECTED (by whom, date) |
```

## Change log

| ID | Title | Status |
|----|-------|--------|
| CR-001 | Develop directly against Supabase cloud; no Docker on the owner's machine | APPROVED (owner, 2026-11-23) |
| CR-002 | Add a public marketing landing page (milestone M1b) from the owner's UI prompt | APPROVED (owner, 2026-11-23) |

### CR-001: Develop directly against Supabase cloud (no local Docker)
| Field | Value |
|-------|-------|
| Raised by / date | Owner instruction, 2026-11-23: "I do not want to use docker, I want to directly use supabase" |
| Original requirement | `architecture.md` §2 and PRD §7.1 "Local first": Supabase local development in Docker; spikes on Supabase local; database tests on Supabase local |
| Proposed change | Development, spikes and database tests use the **Supabase cloud project** (`stoolgtm` dev project). Migrations are applied with `supabase db push --db-url` (connection string from `.env`); Edge Functions are deployed with `supabase functions deploy` (personal access token from `.env`). No Docker on the owner's machine |
| Reason | Owner preference; avoids installing and running Docker locally |
| Impact | Simpler setup on the owner's PC. Every schema change reaches the cloud dev database immediately; tests share one database |
| Affected milestones | M0 (spikes, schema), M1–M6 (database and RLS tests), M7 (staging becomes a **second** Supabase project) |
| Technical impact | (1) The current cloud project is the **development** project; staging/production must be separate projects. (2) No `supabase db reset` against the cloud; tests create their own uniquely-named test organizations and delete them afterwards. (3) Edge Functions are tested after deployment, not with a local runtime. (4) CI keeps a **database job on GitHub's runner** (Docker runs on GitHub's servers, not the owner's PC) so migrations are still checked before they reach the cloud |
| UX impact | None |
| Timeline impact | Neutral to slightly faster for M0 |
| Risk | A bad migration affects the shared dev database (mitigated by CI migration check first and forward-only fix migrations); test data left behind (mitigated by cleanup and a `test_` org prefix); secrets in `.env` (connection string, access token) must never be committed (safety scan S1) |
| Recommendation | Approve, with the separate-projects rule above |
| Approval status | **APPROVED** by owner instruction, 2026-11-23 |

### CR-002: Public marketing landing page (new milestone M1b)
| Field | Value |
|-------|-------|
| Raised by / date | Owner UI design prompt, 2026-11-23 |
| Original requirement | PRD v2.2 has no public website; M1 is the logged-in app shell |
| Proposed change | Add milestone **M1b: Marketing landing page** (12 sections from the UI prompt) after the M1 app shell, using the same design system |
| Reason | Owner wants a premium public presence for StoolGTM |
| Impact | New frontend scope; no backend change |
| Affected milestones | M1b (new); shares the design system built in M1 |
| Technical impact | Public route group `app/(marketing)/` owned by WS-FE; Framer Motion, Tailwind, Lucide added |
| UX impact | New public pages; copy rewritten to match the product (P-15); social proof as labelled placeholders (P-16); no third-party logos |
| Timeline impact | Adds roughly one frontend workday; scheduled after M1 so the app is not delayed |
| Risk | Marketing copy drifting into claims the product can't support. Mitigated by P-15 and a copy review against PRD §5.6 at the M1b Green Gate |
| Recommendation | Approve as above |
| Approval status | **APPROVED** by owner, 2026-11-23 |

### Changes already anticipated (raise only if they happen)

| Possible change | Trigger |
|-----------------|---------|
| Run the research pipeline from a Next.js API route instead of Edge Functions | Spikes SP-01 to SP-03 fail |
| Move Germany from consent confirmation to full block | Founder decision F5 |
| Enable send-after-approval for a pilot agency | Founder decision F1 |
