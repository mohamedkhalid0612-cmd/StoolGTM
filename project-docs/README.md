# Project Docs: GTM Research Agent MVP

This folder is the **execution layer** for building the MVP described in `docs/prd/gtm-mvp-prd-v2.md` (PRD v2.2). The PRD says *what* to build; these documents say *how, in what order, by whom, and how we prove it works*.

> Working name "GTM Research Agent" is used only in documents until the product name is decided (decision D-07).

## Source-of-truth order

When two sources disagree, the higher one wins. Conflicts are **reported to the project owner**, never resolved silently.

1. The project owner's latest explicit instruction
2. Approved decisions in `decisions.md`
3. The approved UI design prompt and reference (style only; see `assets.md`)
4. **PRD v2.2**: `docs/prd/gtm-mvp-prd-v2.md`
5. These project docs
6. Earlier research docs in `docs/research/`
7. Existing code behaviour
8. Recommendations from any session

## Superseded documents (do not build from these)

| File | Why superseded |
|------|----------------|
| `docs/prd/gtm-mvp-prd-complete-v1.md` | Python stack; replaced by PRD v2.x |
| `docs/prd/gtm-mvp-prd-v1.md` (v1.1) | Replaced by PRD v2.x |
| `docs/prd/gtm-acceptance-and-risk-register.md` | Content merged into PRD v2.x §10 and §13.10 |
| `docs/research/01-competitor-comparison.md` lines saying "our product never sends" | Superseded by PRD v2.x §5.4 (send-after-approval is P1, off by default) |
| `gtm_flow_laya_v2.png` (repo root) | Shows sending without approval; superseded by PRD v2.x §6.2 |

## Files

| File | Purpose |
|------|---------|
| `implementation.md` | Master roadmap: milestones, sequence, critical path, release |
| `architecture.md` | System architecture, technical decisions, spike results |
| `integration.md` | Every third-party service: data, auth, limits, retries, costs |
| `migration.md` | Migration status (not applicable) |
| `decisions.md` | Decision register: open and closed decisions |
| `change-requests.md` | Change-control entries for any deviation from the PRD |
| `requirements-traceability.md` | PRD requirement → milestone → task → code → test → result |
| `risk-register.md` | Risks and anomalies with owners |
| `assets.md` | Assets the project owner must provide, with status |
| `design-direction.md` | UI design system, owner decisions on the UI prompt, landing-page plan |
| `testing-strategy.md` | Test levels, forecast scenarios, statuses, Green Gate |
| `coordination.md` | Workstreams, folder ownership, branch/PR/merge rules, session briefs |
| `m1-kickoff.md` | Ready-to-launch pack for Milestone 1: pre-conditions, migration blocks, work packages per session |
| `cr012-kickoff.md` | CR-012 bento redesign: design decisions (binding once G4 is approved), migration blocks, PR sequence, AC67 to AC71, batch test |
| `cr012-page-choices.md` | CR-012: the 195 page choices the owner approved at G3, with what each approved option means |
| `errors-log.md` | Development errors and fixes, for future debugging |
| `changelog.md` | What changed, per milestone |
| `milestone-NN-*/` | One folder per milestone: `milestone.md`, `test.md`, `implementation-report.md`, `validation-report.md`, `issues.md` |
