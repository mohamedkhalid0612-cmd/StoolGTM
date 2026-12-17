# Requirements Traceability

> Chain: **PRD requirement → milestone → workstream/task → code → test → validation result**. Code and results are filled in as milestones complete. PRD IDs are kept (P-08); `REQ-` IDs exist only for items the PRD did not number. Generated from PRD v2.2 on 2026-11-23; re-run the generator after PRD changes.

## Summary

| Measure | Count |
|---------|-------|
| Requirements tracked | 115 |
| P0 requirements | 92 |
| P1 / P2 requirements (after M7, need founder decisions) | 23 |
| P0 requirements without a milestone | 0  |
| Acceptance cases | 37 |

## Requirements

| Requirement | Priority | Text (PRD v2.2) | Milestone | Workstream(s) | Code / component | Tests | Validation result |
|-------------|----------|-----------------|-----------|---------------|------------------|-------|-------------------|
| FR-APR-1 | P0 | States `DRAFT_READY` → `APPROVED` / `REJECTED`; edits create a re-validated version | M5 | WS-BE + WS-FE | — | M5-AC26, M5-AC64 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-APR-2 | P0 | Only the Reviewer role approves; self-approval only with that role, logged | M5 | WS-BE + WS-FE | — | AC27, M5-AC27, M5-AC68 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-APR-3 | P0 | Approval view shows each sentence beside source, date and snippet, plus warnings | M5 | WS-BE + WS-FE | — | M5-AC71 (the API half; the screen is the owner's check) | PASS (API); screen check open (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-APR-4 | P0 | No bulk approve, no auto-approve | M5 | WS-BE + WS-FE | — | M5-AC67, M5-AC29 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-APR-5 | P0 | German records: Approve disabled until prior consent is confirmed | M5 | WS-BE + WS-FE | — | AC28, M5-AC28, M5-AC69 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-APR-6 | P0 | Export (CSV) and copy (email and LinkedIn formats) only for `APPROVED` drafts; logged | M5 | WS-BE + WS-FE | — | AC26, M5-AC26, M5-AC65 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-APR-7 | P0 | Approval revocable until export | M5 | WS-BE + WS-FE | — | M5-AC65 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-CAP-1 | P0 | Per-organization caps: 1,000 rows/import, 5,000 active companies, 500 research runs/month, 10 pages/company, 200 drafts/month | M6 | WS-BE + WS-FE | — | Milestone tests | PASS (live 2026-12-17: M6-caps; offline m6-usage) |
| FR-CAP-2 | P0 | Warning at 80%; refusal at 100% (`CAP_REACHED`); running work finishes | M6 | WS-BE + WS-FE | — | AC32 | PASS (live 2026-12-17: M6-caps, 79/80/100%, running work finishes) |
| FR-CAP-3 | P0 | Caps counted per organization | M6 | WS-BE + WS-FE | — | Milestone tests | PASS (live 2026-12-17: M6-caps, another organization unaffected) |
| FR-CAP-4 | P0 | Run cancellation stops before the next Firecrawl call; findings kept as `PARTIAL`; no draft | M3 | WS-BE + WS-FE | — | AC33 | PASS (live, AC33) |
| FR-CAP-5 | P0 | Account cancellation: confirmed twice; read-only for 30 days with export; then deletion except a deletion record | M6 | WS-BE + WS-FE | — | AC34 | PASS (live 2026-12-17: M6-cancel, two confirmations, read-only, undo, deletion + one record) |
| FR-DRF-1 | P0 | Draft allowed only when `RESEARCHED` and no hold | M5 | WS-AI + WS-BE | — | M5-AC61 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-DRF-2 | P0 | Draft is a list of segments; each prospect statement cites ≥1 citable fact ID | M5 | WS-AI + WS-BE | — | M5-AC62, M5-AC63 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-DRF-3 | P0 | Validator: (1) statements cite verified/registry facts; (2) no stale/conflicting facts; (3) numbers, dates, names match snippets; (4) hypotheses only as questions; (5) no "verified" emails; (6) no unsupported claims about the sender | M5 | WS-AI + WS-BE | — | M5-AC63 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-DRF-4 | P0 | Failure → one regeneration; second failure → `NEEDS_RESOLUTION` | M5 | WS-AI + WS-BE | — | AC25, M5-AC25 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-DRF-5 | P0 | Footer reminds the sender of legal duties (identity, postal address, opt-out) | M5 | WS-AI + WS-BE | — | M5-AC26 (footer in the CSV), M5-AC64 (the footer cannot be edited away) | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-DUP-1 | P0 | Duplicate key = normalized domain (lower-case; no scheme, `www.`, path, port, trailing dot); normalize before validating | M2 | WS-BE | — | AC07 | PASS (live, AC07) |
| FR-DUP-2 | P0 | Duplicates checked within the file and against the organization; linked to the original | M2 | WS-BE | — | AC06 | PASS (live, AC06) |
| FR-DUP-3 | P0 | Same UK company number = duplicate | M2 | WS-BE | — | Milestone tests | PASS (live + SQL) |
| FR-DUP-4 | P0 | Similar names with different domains flagged `POSSIBLE_DUPLICATE`, never merged automatically | M2 | WS-BE | — | Milestone tests | PASS (live) |
| FR-DUP-5 | P0 | Starting research twice returns the active run | M2 | WS-BE | — | AC08 | NOT RUN |
| FR-ICP-1 | P0 | **CR-003: now optional.** Admin may adjust the ICP by hand; the default is automatic creation from the client's website. Original: Admin fills an ICP form: industries, countries, employee range, signals, exclusions, freshness limit (default 12 months) | M1 | WS-BE + WS-FE | — | Milestone tests | PASS (live + UI mock) |
| FR-ICP-2 | P0 | Each criterion is stored as a testable rule mapped to one scoring criterion | M1 | WS-BE + WS-FE | — | Milestone tests | PASS (structured criteria; scoring map in M4) |
| FR-ICP-3 | P0 | Saving creates a new ICP version; scores record the version used | M1 | WS-BE + WS-FE | — | AC01 | PASS (AC01) |
| FR-ICP-4 | P0 | Research cannot start without a saved ICP | M1 | WS-BE + WS-FE | — | AC02 | PASS (AC02) |
| FR-IMP-1 | P0 | CSV upload with required columns `company_name`, `domain`, `country`, `source_of_record`, `collected_on`; optional `employees`, `contact_role`, `contact_email`, `notes` | M2 | WS-BE + WS-FE | — | AC03 | PASS (live, AC03) |
| FR-IMP-2 | P0 | Manual entry form with the same fields and rules | M2 | WS-BE + WS-FE | — | Milestone tests | PASS (live) |
| FR-IMP-4 | P0 | Attestation must be ticked before upload; stored with user, time, file name | M2 | WS-BE + WS-FE | — | AC04 | PASS (live, AC04) |
| FR-IMP-5 | P0 | Rows processed one by one; bad rows rejected with a reason; summary shown | M2 | WS-BE + WS-FE | — | AC05 | PASS (live, AC05) |
| FR-IMP-6 | P0 | Limits: CSV only, ≤5 MB, ≤1,000 rows | M2 | WS-BE + WS-FE | — | Milestone tests | PASS (live) |
| FR-IMP-7 | P0 | Imported text is stored and shown as data, never used as instructions | M2 | WS-BE + WS-FE | — | AC23 | PASS (notes stored as data; AC23 UI half in M5) |
| FR-LOG-1 | P0 | Append-only audit log of imports, attestations, ICP edits, holds, approvals, exports, role changes, cancellations | M6 | WS-BE + WS-SEC | — | Milestone tests | PASS (live: M6-audit, rls-m6-live append-only; scan S30) |
| FR-LOG-2 | P0 | Run log per research job: URLs, robots decisions, status codes, retries, findings, validator results, injection flags | M3 | WS-BE + WS-SEC | — | AC11, AC14 | PASS (live, AC11 to AC14) |
| FR-LOG-3 | P0 | Approval records reviewer, time, version and cited fact IDs | M5 | WS-BE + WS-SEC | — | AC26, M5-AC26 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| FR-LOG-4 | P0 | Logs visible only to Admins (others see their own items) | M6 | WS-BE + WS-SEC | — | Milestone tests | PASS (live 2026-12-17: M6-audit, Admin only) |
| FR-LOG-5 | P0 | No full page text or secrets in logs | M6 | WS-BE + WS-SEC | — | Milestone tests | PASS (live: M6-audit personal keys removed; scan S31); full-page-text check relies on earlier milestones |
| FR-ORG-1 | P0 | Users sign up, log in and belong to exactly one organization | M1 | WS-BE + WS-FE | — | Milestone tests | PASS (API, live); browser sign-up UNVERIFIED |
| FR-ORG-2 | P0 | Admins invite members and assign roles (Admin, Researcher, Reviewer; several allowed) | M1 | WS-BE + WS-FE | — | Milestone tests | PASS (API, live); invitation email NOT SENT (D-10) |
| FR-PRV-1 | P0 | Every value has a label: `USER_SUPPLIED`, `VERIFIED_SOURCE`, `REGISTRY`, `AI_HYPOTHESIS`, `CONFLICTING`, `STALE` | M4 | WS-BE + WS-AI | — | Milestone tests | PASS (live, labels on every finding) |
| FR-PRV-2 | P0 | `VERIFIED_SOURCE` requires URL, retrieval time and a snippet found in the fetched page text | M4 | WS-BE + WS-AI | — | Milestone tests | PASS (live and DB CHECK; real run) |
| FR-PRV-3 | P0 | Disagreeing sources → both `CONFLICTING`; criterion `UNKNOWN` until a reviewer decides | M4 | WS-BE + WS-AI | — | AC17, AC18 | PASS (live, AC17, AC18) |
| FR-PRV-4 | P0 | Findings older than the freshness limit are `STALE`: visible, not citable | M4 | WS-BE + WS-AI | — | AC16 | PASS (live, AC16) |
| FR-PRV-5 | P0 | Labels shown as badges; hypotheses read "AI guess, not verified" | M4 | WS-BE + WS-AI | — | Milestone tests | PASS (UI badges; manual pass pending) |
| FR-REC-1 | P0 | Every record belongs to one organization; every read and write is filtered by it | M1 | WS-BE + WS-SEC | — | AC30, AC31 | PASS (AC30, RLS tests) |
| FR-REC-2 | P0 | An email is never shown as "verified"; the highest status is `UNCHECKED` | M2 | WS-BE + WS-SEC | — | Milestone tests | PASS (live) |
| FR-REC-3 | P0 | Email format is checked by a Postgres `CHECK` constraint and by Zod `.email()` at import; domain mismatch flagged; free-mail domain puts the company on hold | M2 | WS-BE + WS-SEC | — | AC20, AC21, AC19 | PASS (live, AC19 to AC21) |
| FR-RES-1 | P0 | Gate checks (suppression, client, duplicate, hold) run before any fetch | M3 | WS-AI | — | AC09 | PASS (live, AC09, AC19 research halves) |
| FR-RES-2 | P0 | robots.txt checked by our code first; own domain only; ≤10 pages; ≤1 request/second per domain; identified user-agent | M3 | WS-AI | — | AC12 | PASS (live and real Firecrawl run) |
| FR-RES-3 | P0 | Firecrawl `/scrape` only, **basic proxy only**; no `/crawl`, `/map`, `/search`; no stealth or auto proxy | M3 | WS-AI | — | Milestone tests | PASS (scan S2/S12, live proxy test, real run) |
| FR-RES-4 | P0 | One retry for timeouts/5xx; none for 401/403/429; CAPTCHA or login wall → `RESTRICTED` | M3 | WS-AI | — | AC11 | PASS (live, AC11) |
| FR-RES-5 | P0 | Redirect to a different registrable domain → `RESTRICTED` (`DOMAIN_REDIRECT`) | M3 | WS-AI | — | AC13 | PASS (live, AC13) |
| FR-RES-6 | P0 | Store URL, time and ≤300-character snippet per finding; discard the rest of the page markdown | M3 | WS-AI | — | Milestone tests | PASS (log and snippet limits; findings in M4) |
| FR-RES-7 | P0 | Instruction-like text flagged `INJECTION_TEXT_DETECTED`; never followed | M4 | WS-AI | — | AC22 | PASS (live, AC22 flagging); heuristic tuning open (M4-I2) |
| FR-RES-8 | P0 | Research runs as background jobs: one company per Edge Function run, from a Supabase queue | M3 | WS-AI | — | Milestone tests | PARTIAL (in-process runner live; queue and Edge Function not deployed) |
| FR-SCR-1 | P0 | One result per criterion: `MET`, `NOT_MET`, `UNKNOWN`; UNKNOWN never counted as NOT_MET | M4 | WS-BE + WS-FE | — | AC24 | PASS (live, AC24) |
| FR-SCR-2 | P0 | Each result lists fact IDs and a one-sentence explanation | M4 | WS-BE + WS-FE | — | AC24 | PASS (live, AC24; real run) |
| FR-SCR-3 | P0 | Only verified/registry facts decide; user-supplied labelled "from your file"; hypotheses never change a result | M4 | WS-BE + WS-FE | — | Milestone tests | PASS (live; hypotheses never decide; real run) |
| FR-SCR-4 | P0 | Summary shown as counts ("3 met · 0 not met · 1 unknown") | M4 | WS-BE + WS-FE | — | Milestone tests | PASS (live, AC24) |
| FR-SCR-5 | P0 | Fewer than 2 usable verified facts → `NO_EVIDENCE`, no draft | M4 | WS-BE + WS-FE | — | AC15, AC16 | PASS (live, AC15, AC16) |
| FR-SUP-1 | P0 | Admin uploads suppression (domains, emails) and existing-client lists; subdomains match | M2 | WS-BE + WS-FE | — | AC09 | PASS (live, AC09 gate) |
| FR-SUP-2 | P0 | Suppressed company: no research, draft or export | M2 | WS-BE + WS-FE | — | AC09 | PARTIAL (gate PASS; research, draft, export in M3/M5) |
| FR-SUP-3 | P0 | New suppression cancels queued runs and voids un-exported drafts | M2 | WS-BE + WS-FE | — | AC10 | PARTIAL (company moves to SUPPRESSED; cancel and void in M3/M5) |
| FR-SUP-4 | P0 | Manual holds by Reviewer/Admin; automatic holds for free-mail contact, sole-trader note, unresearched region | M2 | WS-BE + WS-FE | — | AC19 | PASS (live) |
| FR-SUP-5 | P0 | Suppression entries survive retention jobs while the organization is active | M2 | WS-BE + WS-FE | — | Milestone tests | PASS (live) |
| NFR-A11Y-1 | P0 | Meet **WCAG 2.2 AA** for all screens | M1 | WS-FE | — | Milestone tests | PASS (axe 0 violations, mock mode) |
| NFR-A11Y-2 | P0 | Full keyboard operation, including approve/reject and source links | M1 | WS-FE | — | Milestone tests | NOT RUN (manual keyboard pass) |
| NFR-A11Y-3 | P0 | Screen-reader labels on badges (for example "AI guess, not verified"), never colour alone | M1 | WS-FE | — | Milestone tests | PASS (badge labels in code); manual screen reader NOT RUN |
| NFR-A11Y-4 | P0 | Contrast ratio ≥ 4.5:1 for text | M1 | WS-FE | — | Milestone tests | PASS (axe); #718078 proposal open |
| NFR-PERF-1 | P0 | Import summary for a 1,000-row CSV | M2 | WS-QA | — | Milestone tests | PASS (live) |
| NFR-PERF-2 | P0 | Research per company (10 pages at 1 request/second + Claude) | M3 | WS-QA | — | Milestone tests | PASS (fixtures and one real run) |
| NFR-PERF-3 | P0 | Approval view load | M5 | WS-QA | — | NFR-PERF-3 | PASS (estimate: data 1.2 s + render 0.4 s; thin margin, M5-I9) (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| NFR-PERF-4 | P0 | Throughput | M3 | WS-QA | — | Milestone tests | NOT MEASURED |
| NFR-PRIV-1 | P0 | Company-level research; role-level, user-supplied contacts only (UK GDPR data minimization) | M2 | WS-SEC | — | Milestone tests | PASS (role-level, user-supplied contacts only) |
| NFR-PRIV-2 | P0 | Retention limits (table below); suppression kept while the organization is active | M6 | WS-SEC | — | Milestone tests | PARTIAL (retention job built and live-tested in M6-privacy; audit log 24-month limit is P1; periods are proposals, legal review open) |
| NFR-PRIV-3 | P0 | Market rules: UK PECR and UK GDPR, US CAN-SPAM, Germany UWG §7, India DPDP (Section 13.6) | M6 | WS-SEC | — | Milestone tests | NOT RUN |
| NFR-PRIV-4 | P0 | Data-subject requests (access, deletion, objection) handled within 30 days through an admin runbook; objection adds the address to suppression | M6 | WS-SEC | — | Milestone tests | PASS for erase/objection (live: M6-privacy); runbook written (project-docs/runbooks/data-subject-requests.md) |
| NFR-PRIV-5 | P0 | **CCPA/CPRA:** the pilot is unlikely to meet California thresholds, but the same access/deletion/opt-out mechanisms cover it; legal review before US launch | M6 | WS-SEC | — | Milestone tests | NOT RUN |
| NFR-PRIV-6 | P0 | Third-party processors (Supabase, Firecrawl, Anthropic, Hugging Face) listed in a processor register with their terms reviewed | M6 | WS-SEC | — | Milestone tests | PARTIAL (processor register written, every terms review OPEN) |
| NFR-REL-1 | P0 | Pilot availability target 99% during business hours (best effort on free tiers) | M7 | WS-AI + Coordinator | — | Milestone tests | NOT RUN |
| NFR-REL-2 | P0 | Failed jobs retried up to 3 times, then `FAILED` with a plain message; no draft from partial data | M3 | WS-AI + Coordinator | — | Milestone tests | PASS offline (3 attempts then FAILED); not live with the queue |
| NFR-REL-3 | P0 | Claude or Firecrawl outage → jobs wait in the queue; nothing is lost | M3 | WS-AI + Coordinator | — | Milestone tests | PARTIAL (requeue logic tested offline; not with the real queue) |
| NFR-REL-4 | P0 | Daily Supabase backups (platform feature; confirm plan) and a tested restore | M7 | WS-AI + Coordinator | — | Milestone tests | NOT RUN |
| NFR-SEC-1 | P0 | Every query filtered by organization in code **and** by Supabase Row-Level Security | M1 | WS-SEC | — | Milestone tests | PASS (RLS 18/18 tables, live tests) |
| NFR-SEC-2 | P0 | Another organization's record returns 404, logged `CROSS_ORG_ACCESS_DENIED` | M1 | WS-SEC | — | Milestone tests | PASS (AC30) |
| NFR-SEC-3 | P0 | Role checks on every privileged action | M1 | WS-SEC | — | Milestone tests | PASS (AC27) |
| NFR-SEC-4 | P0 | Exports contain only the organization's approved drafts | M5 | WS-SEC | — | M5-AC26, M5-AC68 | PASS (live run 2026-12-14, `milestone-05-drafting-approval/evidence/m5-final-run-2026-12-14.md`) |
| NFR-SEC-5 | P0 | Secrets (Supabase service key, Claude key, Firecrawl key, mailbox tokens if P1) only in server-side environment variables; never in the browser, code, logs or documents | M0 | WS-SEC | `scripts/safety-scan/scan.mjs`, `.gitignore`, `.env.example` | Milestone tests + T-M0-01 | PASS (M0, 2026-11-23) |
| NFR-SEC-6 | P0 | HTTPS only; Supabase Auth sessions expire; passwords handled only by Supabase Auth | M1 | WS-SEC | — | Milestone tests | PARTIAL: Supabase Auth only; HTTPS applies at deployment (M7) |
| NFR-UX-1 | P0 | New Admin completes setup (ICP + lists) in ≤ 20 minutes without help | M1 | WS-FE | — | Milestone tests | NOT RUN |
| NFR-UX-2 | P0 | Every status has a one-sentence plain-English explanation | M6 | WS-FE | — | Milestone tests | PARTIAL (status sentences added and unit-tested; no manual pass) |
| NFR-UX-3 | P0 | Reviewer satisfaction ≥ 4 of 5 in the pilot survey | M7 | WS-FE | — | Milestone tests | NOT RUN |
| FR-BAT-1 | P1 | Large imports (>200 companies) use the Claude Batch API | P1+ | — | — | Milestone tests | NOT RUN |
| FR-DUP-6 | P1 | Review screen for `POSSIBLE_DUPLICATE` pairs (merge or keep) | P1+ | — | — | Milestone tests | NOT RUN |
| FR-IMP-3 | P1 | UK Companies House lookup by number or name; company data only | P1+ | — | — | Milestone tests | NOT RUN |
| FR-OUT-1 | P0 (CR-015) | Optional outcome per exported or sent message: replied / meeting / no reply / bounced | M5b | WS-BE + WS-FE | `lib/server/outreach-service.ts`, `components/outreach` | C15-A04 | BUILT (phase A), offline and live PASS |
| FR-OUT-2 | P1 | Signal type per finding: expansion, hiring, funding, website, other | P1+ | — | — | Milestone tests | NOT RUN |
| FR-OUT-3 | P0 | A person marks an EXPORTED draft as sent (email or LinkedIn); the product sends nothing; blocked, suppressed and held companies refuse (CR-015) | M5b | WS-BE + WS-FE | `lib/server/outreach-service.ts`, `app/api/drafts/[id]/sent`, `components/outreach` | C15-A01 to A05 | BUILT (phase A), offline and live PASS |
| FR-OUT-4 | P0 | Follow-up date per sent message, a reminder in the bell and a Due list; reminders only (CR-015) | M5b | WS-BE + WS-FE | `lib/domain/notifications.ts`, `components/outreach/FollowUp.tsx`, `components/shell/NotificationsBell.tsx` | C15-B01 | BUILT (phase B), offline and live PASS |
| FR-CMP-1 | P0 | Named campaigns; a company is in one active campaign at a time (CR-015) | M5b | WS-BE + WS-FE | `lib/server/campaign-service.ts`, `components/campaigns` | C15-C01 | BUILT (phase C), offline and live PASS |
| FR-CMP-2 | P0 | Campaign funnel numbers read from business tables (CR-015) | M5b | WS-BE + WS-FE | `lib/domain/campaign.ts`, `components/campaigns/FunnelBars.tsx` | C15-C02 | BUILT (phase C), offline and live PASS |
| FR-CMP-3 | P0 | Adding to a campaign never starts research or a draft (CR-015) | M5b | WS-BE | `lib/server/campaign-service.ts` | C15-C03 | BUILT (phase C), offline and live PASS |
| FR-DRF-7 | P0 | One AI follow-up per first message from its checked facts, six rules plus V7, one-by-one approval, counted in the draft cap (CR-015) | M5b | WS-AI + WS-BE + WS-FE | — | C15-D01 to D04 | BUILT (phase D), offline and live PASS; the monthly draft cap is not enforced yet (M6) |
| FR-LNK-1 | P0 | A person adds contacts (name and profile link) per company; the product tracks the connection state and never finds people (CR-016) | M5b / E1 | WS-BE | `lib/server/linkedin-contacts-service.ts`, `lib/domain/linkedin.ts` | C16-E01, E03 | BUILT (phase E1, server side), offline and live PASS |
| FR-LNK-2 | P0 | A companion on the person's own computer pairs with a one-time code and a device token whose hash only is stored; no cookie or password ever reaches the server (CR-016) | M5b / E1 | WS-BE + WS-SEC | `lib/server/companion-devices-service.ts`, `companion-auth.ts` | C16-E01, E02, S01 | BUILT (phase E1, server side), offline and live PASS; the companion program itself is phase E3 |
| FR-LNK-3 | P0 | The server hands out one task at a time inside limits it enforces on every claim (day, hour, week, gap, window, pause, kill switch); a message goes only to an accepted connection (CR-016) | M5b / E1 | WS-BE | `lib/server/companion-claim-service.ts`, `public.linkedin_claim_task` | C16-E02, S01 | BUILT (phase E1, server side), offline and live PASS |
| FR-LNK-4 | P0 | A message is never handed out twice: an unknown delivery stops sending and a person decides; the person approves and queues every draft one by one (P7) (CR-016) | M5b / E1 | WS-BE + WS-SEC | `lib/server/companion-result-service.ts`, `linkedin-queue-service.ts` | C16-E01, E02 | BUILT (phase E1, server side), offline and live PASS |
| FR-LNK-5 | P0 | No contact name, profile link, message text, token or pairing code in any audit row, log or notification (CR-016) | M5b / E1 | WS-BE + WS-SEC | — | C16-E01 A6, E02 22, E03 8 | BUILT (phase E1, server side), live PASS (log lines are not checkable) |
| FR-AUT-1 | P0 | Autopilot is off by default, switched on by an Admin only, with every switch and setting audited; a pause or the kill switch stops new automatic approvals and queueing at once (CR-018) | M5c / F1 | WS-BE + WS-SEC | `lib/contracts/autopilot.ts` (to be written) | AC-AP-1, AC-AP-7 | DESIGNED |
| FR-AUT-2 | P0 | A draft is approved automatically only when every check passes, the reader band and score reach the threshold, and the company and contact are allowed; a held draft is never sent; suppressed, blocked, on-hold and consent-needed records are never auto-approved (CR-018) | M5c / F1 | WS-BE + WS-SEC | to be written | AC-AP-2 to AC-AP-6 | DESIGNED |
| FR-AUT-3 | P0 | The system runs discovery, confirmation, research and drafting inside the caps, and queues approved drafts and follow-ups through the companion (CR-018) | M5c / F1 | WS-BE | to be written | AC-AP-8 | DESIGNED |
| FR-AUT-4 | P0 | The companion finds a contact by searching LinkedIn people with the ICP's titles and returns result-card fields only; the server picks the best match (CR-018) | M5c / F2 | WS-CO + WS-BE | to be written | AC-AP-9 | DESIGNED |
| FR-AUT-5 | P0 | The companion reads the contact's new replies; the AI classifies them; an unsubscribe in any wording suppresses at once; reply text is short-lived and never in logs, audit, bell or Home (CR-018) | M5c / F3 | WS-CO + WS-BE | to be written | AC-AP-10, AC-AP-11 | DESIGNED |
| FR-AUT-6 | P0 | The AI answers replies with proposed times behind a stricter gate, hands anything it must not answer to a person, and the meeting is recorded only on the calendar's confirmation (CR-018) | M5c / F4 | WS-BE + WS-FE | to be written | AC-AP-12, AC-AP-13 | DESIGNED |
| FR-DSH-1 | P0 | Home shows leads, contacted, replied, meetings, reply rate and follow-ups due (CR-015) | M5b | WS-BE + WS-FE | `lib/server/dashboard-service.ts`, `components/dashboard/OutreachCards.tsx` | C15-A06 | BUILT (phase A), offline and live PASS |
| FR-SND-1 | P1 | Controlled by an organization setting `send_after_approval`, which only exists when the platform-level founder switch F1 is on. Default: **off** | P1+ | — | — | Milestone tests | NOT RUN |
| FR-SND-2 | P1 | Only drafts in state `APPROVED` can be sent. The exact approved version is sent; any edit returns the draft to `DRAFT_READY` and needs re-approval | P1+ | — | — | AC36, AC37 | NOT RUN |
| FR-SND-3 | P1 | Approving and sending are **two actions**: the reviewer approves, then clicks **Send** (or schedules it). No auto-approve, no bulk approve-and-send | P1+ | — | — | AC36, AC37 | NOT RUN |
| FR-SND-4 | P1 | Email only, from a mailbox the client connected with an OAuth send-only permission. No passwords stored; the admin can disconnect at any time. Connecting a mailbox needs a security review before build | P1+ | — | — | Milestone tests | NOT RUN |
| FR-SND-5 | P1 | Pre-send checks at the moment of sending: suppression re-check, existing client, hold status, DE consent record, required content (sender identity, postal address, opt-out line), per-mailbox daily cap. Any failure → `SEND_BLOCKED_<reason>`, not sent | P1+ | — | — | AC36, AC37 | NOT RUN |
| FR-SND-6 | P1 | Each draft is sent **at most once** (idempotency key = draft version); a retry after a network error cannot send twice | P1+ | — | — | AC36, AC37 | NOT RUN |
| FR-SND-7 | P1 | Hard bounce → contact marked invalid, no retry. An "unsubscribe" reply or opt-out link click adds the address to suppression immediately | P1+ | — | — | Milestone tests | NOT RUN |
| FR-SND-8 | P1 | Every send is logged: approver, approval time, sender mailbox, recipient, draft version, fact IDs, send time, provider message ID | P1+ | — | — | Milestone tests | NOT RUN |
| FR-SND-9 | P1 | The **agent** never sends; only the send service does, and only after a human Send action (P1) | P1+ | — | — | Milestone tests | NOT RUN |
| REQ-RET-001 | P1 | Automated deletion of findings 12 months after retrieval and of drafts/approvals after 12 months (PRD §5.7 retention table) | P1+ | — | — | Milestone tests | NOT RUN |
| REQ-RET-002 | P1 | Automated deletion of audit and run logs after 24 months; organization deletion 30 days after cancellation (AN-14, AN-15) | P1+ | — | — | Milestone tests | NOT RUN |
| FR-P2-1 | P2 | **AI-suggested ICP** from the client's website, which the Admin must confirm | P1+ | — | — | Milestone tests | NOT RUN |
| FR-P2-2 | P2 | **Message personas** (AI profiles of likely readers) | P1+ | — | — | Milestone tests | NOT RUN |
| FR-P2-3 | P2 | **Several drafts per company + persona scoring + highest-score selection**, followed by human approval | P1+ | — | — | Milestone tests | NOT RUN |
| FR-P2-4 | P2 | **LAYA filter** for ICP fit and "allowed to contact" decisions | P1+ | — | — | Milestone tests | NOT RUN |
| FR-P2-5 | P2 | **Business contact gathering** from the company's own site (role emails, company page URLs) | P1+ | — | — | Milestone tests | NOT RUN |
| FR-P2-6 | P2 | **Automated lead generation** | P1+ | — | — | Milestone tests | NOT RUN |
| FR-P2-7 | P2 | **Outcome learning** (rank facts by reply rates) | P1+ | — | — | Milestone tests | NOT RUN |

## Acceptance cases

| AC | Story | Category | Milestone | Result |
|----|-------|----------|-----------|--------|
| AC01 | US01 | ICP | M1 | PASS |
| AC02 | US01 | ICP | M1 | PASS |
| AC03 | US02 | Import | M2 | PASS |
| AC04 | US02 | Import | M2 | PASS |
| AC05 | US03 | **Missing data** | M2 | PASS |
| AC06 | US04 | Duplicates | M2 | PASS |
| AC07 | US04 | Duplicates | M2 | PASS |
| AC08 | US04 | Duplicates | M2 | PASS |
| AC09 | US05 | Suppression | M2 | PASS (research half) |
| AC10 | US05 | Suppression | M2 | PASS (research half; draft half in M5) |
| AC11 | US06 | **Bad site** | M3 | PASS |
| AC12 | US07 | **Bad site** | M3 | PASS |
| AC13 | US07 | **Bad site** | M3 | PASS |
| AC14 | US07 | **Bad site** | M3 | PASS |
| AC15 | US08 | **Missing data** | M4 | PASS |
| AC16 | US08 | **Missing data** | M4 | PASS |
| AC17 | US09 | **Conflicting claims** | M4 | PASS |
| AC18 | US09 | **Conflicting claims** | M4 | PASS |
| AC19 | US10 | **Invalid contact** | M2 | PASS |
| AC20 | US10 | **Invalid contact** | M2 | PASS |
| AC21 | US10 | **Invalid contact** | M2 | PASS |
| AC22 | US11 | **Prompt injection** | M5 | PASS (flagging half; draft half in M5) |
| AC23 | US11 | **Prompt injection** | M5 | NOT RUN |
| AC24 | US12 | Scoring | M4 | PASS |
| AC25 | US12 | Drafts | M5 | NOT RUN |
| AC26 | US13 | Approval | M5 | NOT RUN |
| AC27 | US13 | Approval | M1 | PASS |
| AC28 | US13 | Approval | M5 | NOT RUN |
| AC29 | US13 | Prohibited action | M6 | PASS (offline: no send path; scan S18-S20, S29) |
| AC30 | US14 | **Unauthorized org access** | M1 | PASS |
| AC31 | US14 | **Unauthorized org access** | M2 | PASS |
| AC32 | US15 | Caps | M6 | PASS (live 2026-12-17: M6-caps) |
| AC33 | US15 | Cancellation | M3 | PASS |
| AC34 | US15 | Cancellation | M6 | PASS (live 2026-12-17: M6-cancel) |
| AC35 | US13 | Send after approval | M6 | NOT RUN |
| AC36 | US13 | Send after approval | P1 (F1) | NOT RUN |
| AC37 | US13 | Send after approval | P1 (F1) | NOT RUN |

## Added by change request CR-003 (2026-11-24)

| ID | Priority | Requirement | Milestone | Workstream | Tests | Status |
|----|----------|-------------|-----------|------------|-------|--------|
| FR-P2-1 (moved into MVP) | P0 (by CR-003) | ICP is created automatically from the client's own website; every field labelled stated (verified quote) or inferred (AI guess); no form required | M1 | Coordinator + WS-BE + WS-FE + WS-AI | lib/ai/icp.test.ts, lib/server/icp-generation.test.ts (41 tests) | PASS offline with mocks; live generation BLOCKED (needs ANTHROPIC_API_KEY, FIRECRAWL_API_KEY) and the migration is not yet applied to the dev project |
| NFR-SEC-7 (new) | P0 | Website reading is safe: public hosts only (SSRF guard), robots.txt first, own domain only, at most 8 pages, 1 request per second, basic proxy, injection pages dropped, AI has no tools, 5 reads per organization per day | M1 | Coordinator | same tests | PASS offline |

## Added by change request CR-006 (2026-11-25, flow approved; source decision D-15 open)

| ID | Priority | Requirement | Milestone | Workstream | Tests | Status |
|----|----------|-------------|-----------|------------|-------|--------|
| FR-DSC-1 | P0 (CR-006) | Discovery runs from the active ICP only; the query comes from its verified industries and countries and is recorded | M4b | BE, AI | AC38 | Planned |
| FR-DSC-2 | P0 (CR-006) | Every candidate has a source URL and a quote; without both it is dropped | M4b | AI, SEC | AC38, AC39 | Planned |
| FR-DSC-3 | P0 (CR-006) | Company-only filter: directories, marketplaces, social, news, job sites and the client's own domain never reach the shortlist | M4b | BE | AC40 | Planned |
| FR-DSC-4 | P0 (CR-006) | Best-match ranking in code with per-criterion fit and quote; top N shortlisted | M4b | AI, BE | AC41 | Planned |
| FR-DSC-5 | P0 (CR-006) | Client confirms the shortlist before research; removed companies are never researched | M4b | FE, BE | AC42 | Planned |
| FR-DSC-6 | P0 (CR-006) | Daily discovery cap per organization, visible usage | M4b | BE | AC44 | Planned |
| FR-DSC-7 | P0 (CR-006) | Discovered companies labelled `source = discovery`; all gates apply (suppression, client, duplicate) | M4b | BE, SEC | AC43 | Planned |
| FR-DSC-8 | P0 (CR-006) | Run log and audit entries for discovery and filter, no page text; cross-organization = 404 | M4b | SEC, BE | AC45 | Planned |

## Added by change request CR-007 (2026-11-26, verified-only, staged before M4b)

| ID | Priority | Requirement | Milestone | Workstream | Tests | Status |
|----|----------|-------------|-----------|------------|-------|--------|
| FR-ICP2-1 | P0 (CR-007) | Optional extra business fields; user input labelled "From you"; targeted questions only for critical missing items | M4c | FE, BE, AI | AC46 | Planned |
| FR-ICP2-2 | P0 (CR-007) | Customer type (B2B, B2C, B2B2C, other) adapts the fields; no company-only fields for B2C | M4c | BE, FE | AC47 | Planned |
| FR-ICP2-3 | P0 (CR-007) | The ICP separates what you sell from who you sell to; scoring and discovery match customer industries only | M4c | AI, BE | AC48 | Planned |
| FR-ICP2-4 | P0 (CR-007) | Every value is Verified on your website, From you, or Not known; no AI hypotheses | M4c | AI, SEC | AC49 | Planned |
| FR-ICP2-5 | P0 (CR-007) | Qualification criteria (must, good-to-have, disqualifying) built by code and used by scoring and discovery | M4c | BE | AC50 | Planned |
| FR-ICP2-6 | P0 (CR-007) | Confidence computed by code from evidence, with its inputs shown; missing items and validation recommendations from templates | M4c | BE, FE | AC51 | Planned |
| FR-ICP2-7 | P0 (CR-007) | Edit any section (new version) and regenerate one section | M4c | FE, BE, AI | AC52 | Planned |
| FR-OFR-1 | P0 (CR-007) | Exactly three offers (No-Brainer A, B, Regular) from the verified ICP; no invented numbers, prices or results | M4d | AI, BE | AC53 | Planned |
| FR-OFR-2 | P0 (CR-007) | Guarantee safety in code: forbidden outcome guarantees rejected, conditions required, every risk reversal requires approval and is labelled | M4d | AI, SEC | AC54, AC55 | Planned |
| FR-OFR-3 | P0 (CR-007) | Comparison cards with badges; view, edit, regenerate one or all, copy, save | M4d | FE | AC56 | Planned |
| FR-OFR-4 | P0 (CR-007) | Select one offer with a confirmation; stored per ICP version; lead discovery is blocked until chosen | M4d | FE, BE | AC57, AC58 | Planned |
| FR-OFR-5 | P0 (CR-007) | Selected offer and qualification criteria passed to discovery and drafting; cross-organization = 404 | M4d | BE, SEC | AC59, AC60 | Planned |
