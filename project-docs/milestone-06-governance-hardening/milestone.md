# M6: Governance & Hardening

> Status: **NOT STARTED** · Gate: waits for M5 🟢

## Goal

Make the MVP safe to operate: complete audit and run logs, usage caps with warnings, account cancellation, safety scans, privacy controls, accessibility and performance verified.

## Scope

**In scope**
- Audit log and usage screens; caps with 80% warning and refusal
- Account cancellation (twice-confirmed, read-only 30 days, deletion runbook)
- Safety scans complete; processor register; data-subject request runbook
- Accessibility pass (WCAG 2.2 AA) and performance pass across all screens

**Out of scope**
- Automated retention jobs (P1: REQ-RET-001/002)

## Requirements

| ID | Priority | Requirement (PRD v2.2) | Acceptance cases |
|----|----------|------------------------|------------------|
| FR-LOG-1 | P0 | Append-only audit log of imports, attestations, ICP edits, holds, approvals, exports, role changes, cancellations | — |
| FR-LOG-4 | P0 | Logs visible only to Admins (others see their own items) | — |
| FR-LOG-5 | P0 | No full page text or secrets in logs | — |
| FR-CAP-1 | P0 | Per-organization caps: 1,000 rows/import, 5,000 active companies, 500 research runs/month, 10 pages/company, 200 drafts/month | — |
| FR-CAP-2 | P0 | Warning at 80%; refusal at 100% (`CAP_REACHED`); running work finishes | AC32 |
| FR-CAP-3 | P0 | Caps counted per organization | — |
| FR-CAP-5 | P0 | Account cancellation: confirmed twice; read-only for 30 days with export; then deletion except a deletion record | AC34 |
| NFR-PRIV-2 | P0 | Retention limits (table below); suppression kept while the organization is active | — |
| NFR-PRIV-3 | P0 | Market rules: UK PECR and UK GDPR, US CAN-SPAM, Germany UWG §7, India DPDP (Section 13.6) | — |
| NFR-PRIV-4 | P0 | Data-subject requests (access, deletion, objection) handled within 30 days through an admin runbook; objection adds the address to suppression | — |
| NFR-PRIV-5 | P0 | **CCPA/CPRA:** the pilot is unlikely to meet California thresholds, but the same access/deletion/opt-out mechanisms cover it; legal review before US launch | — |
| NFR-PRIV-6 | P0 | Third-party processors (Supabase, Firecrawl, Anthropic, Hugging Face) listed in a processor register with their terms reviewed | — |
| NFR-UX-2 | P0 | Every status has a one-sentence plain-English explanation | — |

**User stories:** US13 (Human approval), US15 (Usage cap and cancellation)

## Work by area and workstream

| Area | Workstream | Tasks |
|------|-----------|-------|
| Frontend | WS-FE | Audit log, usage, cancellation flow; accessibility fixes |
| Backend | WS-BE | Caps service, `/api/usage`, `/api/audit`, `/api/org/cancel` |
| Database | WS-BE | Usage counters; audit grants verified |
| Integration | WS-AI | None |
| Security | WS-SEC | Full safety scan suite; processor register; DSR runbook; log scan for secrets/page text |
| QA | WS-QA | AC29, AC32, AC34, AC35; full regression; performance and accessibility runs |
| AI pipeline | WS-AI | Cost metrics per run (tokens, credits) into run log |
| Migration | — | Not applicable |

## Architecture involved

See `../architecture.md`. Contracts in `lib/contracts` are the interface between workstreams; any contract change goes through a coordinator PR first.

## Assets

- None

## Dependencies

- M5 🟢
- F7 caps

**Inputs:** All features · **Outputs:** Operable, auditable MVP

## Acceptance criteria

| AC | Story | Category | Expected result (PRD §13.10) |
|----|-------|----------|-----------------------------|
| AC29 | US13 | Prohibited action | The agent's tool list has no messaging tool; with F1 off, no send route is reachable (code review + automated route scan) |
| AC32 | US15 | Caps | Refused `CAP_REACHED`; running run continues |
| AC34 | US15 | Cancellation | Organization read-only for 30 days with export; then data deleted except a deletion record |
| AC35 | US13 | Send after approval | No Send button; `POST /drafts/{id}/send` returns 404; export works |

## Exit criteria (Green Gate)

- AC29, AC32, AC34, AC35 PASS
- Full regression PASS
- No serious axe-core violations
- NFR-PERF-1/3 met
- Regression suite from earlier milestones passes
- Documentation and `../requirements-traceability.md` updated
- `validation-report.md` completed with evidence

## Risks

- RK11, RK27

## Open questions

- F7 cap defaults

## Definition of Done

All exit criteria verified with real evidence; no CRITICAL or HIGH defects open; `implementation-report.md`, `validation-report.md` and `issues.md` complete; coordinator records the Green Gate result and the owner approves it.
