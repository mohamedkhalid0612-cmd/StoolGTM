# Milestone 4c Kickoff Pack: Deeper ICP (CR-007, stage 1)

> Status: **STARTED 2026-11-26.** The owner approved the M4 Green Gate (🟡, P-31) and the start of M4c, same working model: coordinator plus five parallel sessions. Sources: `change-requests.md` CR-007, `lib/contracts/icp.ts` (the interface, merged by the coordinator before the sessions start), `milestone-04c-icp-depth/milestone.md`, `coordination.md`, `dev-ai-workflow.md`, CR-003 and CR-005 in `change-requests.md`, PRD v2.2 FR-ICP-1 to FR-ICP-4.

## Launch pre-conditions

| # | Condition | Status |
|---|-----------|--------|
| 1 | M4 Green Gate approved by the owner | ✅ 2026-11-26 (P-31) |
| 2 | M4c contracts merged to `main` (`IcpDraftInput`, `IcpItem`, `IcpSection`, `IcpProfile`, `QualificationItem`, `IcpConfidence`, `IcpAnalysis`, `BusinessInfo`, `SaveIcpInput`, the new `IcpVersion` fields, `IcpState.draft`, `isIcpComplete`) | ✅ pushed by the coordinator before the sessions start |
| 3 | The AI step in development runs through Claude Code and the file queue (CR-004); no paid API call | ✅ P-23 |
| 4 | Owner decisions D-18 (schedule) and D-19 (uploads) | Open; recommendations used: schedule re-baselined later, uploads = pasted text and plain-text files (PDF later, it needs a new dependency) |

## What M4c delivers

The ICP created from a website becomes specific and usable, **still with only verified facts** (owner decision). Every value is **Verified on your website** (a quote that code found on a page) or **From you** (the user typed or supplied it). A value that is neither is **Not known**: it is shown as missing, with a targeted question. There is **no AI-guess label**.

1. Optional "Tell us more" fields and pasted text or plain-text documents (all optional; everything from the user is labelled From you).
2. **Customer type** (B2B, B2C, B2B2C, other) from the site or the user. The sections adapt: a B2C ICP never asks for company size.
3. **What you sell is separate from who you sell to.** `profile.offering` holds what the company sells. `criteria.industries` holds the CUSTOMER industries and segments the site says it serves. Scoring and discovery match customer industries only. This fixes the CR-005 side effect where an agency's own services were treated as target industries.
4. **Sections** (the `IcpSection` names): offering, customer_type, industries, countries, employees, signals, exclusions, pain_points, desired_outcomes, buying_triggers, decision_roles (roles only, never named people), objections, purchasing.
5. **Qualification criteria built by code**: must-have, good-to-have, disqualifying, fed to scoring (M4) and later discovery (M4b).
6. **Confidence computed by code** from what is backed, with its inputs shown; **missing information** with a question for each critical gap; **validation recommendations** from fixed templates.
7. **Draft versus complete.** When the site does not state a customer industry or a country, the result is saved as an **incomplete draft** (`complete = false`); research stays off until the user supplies them (FR-ICP-4). `GET /api/icp` returns `current` (latest complete) and `draft` (a newer incomplete one, or null).
8. **Edit any section** and **regenerate one section**; each save is a new immutable version.
9. Not built, on purpose: TAM (needs market data nobody can verify here), buyer personas (P2 in the PRD), AI hypotheses (owner decision).

Acceptance cases **AC46 to AC52** (below). Exit also needs: all earlier suites pass (regression), the verified-only rule proven by a test that no item without a found quote can carry the verified label.

## Design decisions (coordinator, binding for all sessions)

1. **Labels are set by the SERVER.** A client may send items, but any `label`, `snippet` or `source_url` it sends is ignored. On save the server compares each item with the same section of `base_version`: an item whose text is unchanged keeps its label and quote; a new or changed item becomes `FROM_YOU` with no quote. Criteria values (industries, countries, and so on) follow the existing evidence rule: a value without an evidence entry is shown as From you.
2. **Extraction (WS-AI), prompt `icp-v4`:** one task per generation (the existing queue and kind `icp`). The model returns candidates with exact quotes for every section. Code (as in CR-005) drops any candidate whose quote is not on the named page or does not support the value, caps every list (3 industries, 3 countries, 6 per profile list) using mention counts, and never invents a value. Page text and the user's pasted text and documents are untrusted data in marked blocks.
3. **User text.** The direct `business_info` fields map to items **without the model**: each non-empty line or bullet of a field becomes one `FROM_YOU` item for its section (`offering`, `best_customers` to customer industries, `customer_problems` to pain points, and so on; WS-BE owns the exact mapping table). `pasted_text` and `documents` are sent to the model as extra sources with the source id `user:pasted` and `user:doc/<name>`; a candidate whose quote is found there is labelled `FROM_YOU` (never "verified on your website"). Documents are plain text read in the browser; nothing is stored except the resulting items.
4. **Draft or complete.** After verification: if there is at least one customer industry and one country (verified or from you), the version is complete. Otherwise it is saved with `complete = false`. `missing` lists what is absent; `critical = true` for industries, countries, and offering.
5. **Customer type** adapts the missing-information questions: for B2C there is no size question and no company roles; for B2B the size question is **not critical** (optional, as in CR-005).
6. **Qualification (WS-BE, pure `lib/domain/icp-analysis.ts`):** `buildQualification(criteria)`: must_have = "industry matches one of X" (C1_industry) and "country is one of Y" (COUNTRY); good_to_have = size range (C2_size) and signals (C3_expansion, C4_hiring), only when present; disqualifying = each exclusion (EXCLUSION). One item per field, text in plain English.
7. **Confidence (WS-BE, pure, shown with its inputs).** Critical sections: industries, countries, offering. `score = round(100 * (0.5 * filledCritical/3 + 0.3 * filledOther/10 + 0.2 * verifiedShare))`, where `filledOther` counts the other ten sections that have at least one item or value, and `verifiedShare = items_verified / (items_verified + items_from_you)` (0 when there are no items). Level: HIGH from 75 **only when at least 6 of the 10 other sections are filled** (5 for a consumer business, whose size and roles sections do not apply); a score of 75 or more with fewer filled sections is shown as MEDIUM and the explanation says why (M4c-I7, added after the owner's real run showed "High, 82" on a thin ICP). MEDIUM from 45, otherwise LOW. The explanation is a fixed sentence built from the inputs. The formula appears on the page ("How this is calculated").
8. **Missing and validation** are fixed templates (WS-BE): each missing section has a plain question; validation recommendations are chosen by what is missing (customer interviews, a short survey, a CRM review, a sales-call review, a review of won deals). No AI text.
9. **Regenerate one section** (`sections` and `base_version` in `GenerateIcpInput`): the server reads the website again, runs extraction, takes ONLY the requested sections from the fresh result, copies every other section (including the user's From you edits) from `base_version`, and saves a new version. Page text is never stored, so a fresh reading is needed.
10. **Edit** (`POST /api/icp` with `SaveIcpInput`; the old body, an `IcpInput`, is still accepted): saves a new version; recomputes `analysis`; marks `source = "manual"` when no section came from a new reading. History keeps all versions.
11. **Scoring and research** keep reading `criteria` only (`IcpInput` shape). Research uses `current` (the latest complete version). A run in progress keeps the version it started with.
12. **UI (WS-FE):** the ICP page shows a stepper (Business information, ICP, Review; "Offers" and "Find companies" appear as "coming next", disabled). Sections are cards with the badges "Verified on your website", "From you" and "Not known", each with Edit and Regenerate this section; a confidence card with its inputs; a missing-information card where answering a question saves a From you value; validation recommendations. Same design system. No new colours.

## Migration timestamp blocks (coordination.md section 4)

| Workstream | Tag | Block |
|------------|-----|-------|
| WS-BE | `be` | `20261128010000` to `20261128019999` |
| WS-AI | `ai` | `20261128020000` to `20261128029999` |
| WS-SEC | `sec` | `20261128030000` to `20261128039999` |

Expected: one BE migration adding `profile jsonb`, `analysis jsonb` and `complete boolean not null default true` to `icp_versions` (writes stay server-side, ERR-CO-025), and one SEC review of grants and policies for them. Migrations are new files only; only the coordinator applies them, after the owner says yes.

## Merge order inside M4c

contracts (done) -> `ai` -> `be` -> `sec` -> FE -> QA. AI and BE meet at one seam: the function `generateIcpFromPages(...)` returns `{ criteria (draft shape), profile, evidence }` already verified and narrowed (WS-AI owns it; the signature is in the AI session brief); BE wraps it with `analysis`, labels on save, draft or complete, persistence and the routes. Each side codes against the contract and a clearly named stand-in; the coordinator joins them.

## Work packages (no two touch the same files)

| WS | Work package | Owns | Acceptance |
|----|--------------|------|------------|
| **WS-AI** | Prompt `icp-v4` and the verification for every section (offering, customer type, industries as customer industries, countries, employees, signals, exclusions, pain points, desired outcomes, triggers, roles, objections, purchasing); user text (`user:pasted`, `user:doc/<name>`) as extra sources labelled From you; narrowing in code; per-section output so a regenerate can take one section; extend `lib/ai/icp-mock.ts` with fixtures: a rich B2B site (BrightPath, services separate from customer sectors), a thin site (nothing stated: draft), a B2C site, and a site whose pasted text contains instruction-like text; dev-queue task kind `icp` with `prompt_version icp-v4` and the section list; update `scripts/ai-tasks.mjs`; unit tests; no paid API | `lib/ai/**`, `scripts/ai-tasks.mjs`, `supabase/migrations/*_ai_*` (none expected) | AC46 to AC49 (AI half) |
| **WS-BE** | `lib/domain/icp-analysis.ts` (`buildQualification`, `computeConfidence`, `missingFor`, `validationFor`, `relabelOnSave`, `mergeSections`) with unit tests; `lib/server/icp-generation.ts` using `generateIcpFromPages`, `business_info` mapping, draft or complete, section regenerate; `POST /api/icp` with `SaveIcpInput` (old body still works); `GET /api/icp` with `draft`; research start uses `current` only (FR-ICP-4); stores (`store.ts`, `fake-store.ts`, `supabase-store.ts`); the migration; audit events `ICP_SAVED`, `ICP_REGENERATED_SECTION` (no page text, no user text in logs) | `lib/domain/**`, `lib/server/**`, `app/api/**`, `supabase/migrations/*_be_*` | AC46 to AC52 (API half) |
| **WS-SEC** | RLS and grants review for the new columns (users read; the server writes with the service role scoped by the verified organization id); tests that a client-sent `label`, `snippet` or `source_url` never survives a save (AC49), that instruction-like text in `business_info`, `pasted_text` or a document changes nothing but an optional flag (as in M4), that size limits hold (5 documents, 20,000 characters each), that no file is stored, that cross-organization = 404 for generate, save and regenerate; review of the `icp-v4` prompt and the queue task format; update the safety scan only if a rule needs it | `supabase/migrations/*_sec_*`, `lib/security/**`, `tests/security/**`, `project-docs/security/**` | AC46, AC49 (security half) |
| **WS-FE** | The ICP page (stepper, section cards, badges, Edit and Regenerate this section, confidence card with the formula, missing-information card with answer fields, validation list, the optional "Tell us more" form with pasted text and file picker for .txt and .md files read in the browser, the draft state with the questions, history), loading, empty and error states, responsive, keyboard and screen-reader friendly; update `lib/ui/mocks/**` and the mock API handlers; screenshots at 375, 768 and 1280 widths in the evidence folder | `components/icp/**`, `app/(app)/icp/**`, `lib/ui/**`, `components/ui/**` (only if needed) | AC46 to AC52 (UI half) |
| **WS-QA** | Live acceptance suites AC46 to AC52 on the mock fixtures (rich B2B, thin, B2C, injection in pasted text); regression of AC01, AC02 and the ICP parts of earlier suites; offline self-test; update `tests/acceptance/README.md` | `tests/acceptance/**`, `tests/fixtures/**`, `tests/support/**` | AC46 to AC52 |
| **Coordinator** | Contracts (done), merges, joining the seam, applying the migration after the owner says yes, live suites, a real run on a website through the dev queue (Claude Code does the AI step), Green Gate | root configs, `lib/contracts/**`, `project-docs/**` | M4c validation report |

## Acceptance cases (draft, QA writes them; the coordinator confirms)

| AC | Check |
|----|-------|
| AC46 | Optional information: a request with only `business_info` and no website still returns an ICP; every item from it is From you; nothing is required; instruction-like text in pasted text or a document changes nothing |
| AC47 | Customer type: a B2C site gives `customer_type = B2C`, asks no size question and lists no company roles; a B2B site asks about size only as a non-critical question |
| AC48 | Offering is separate: services land in `profile.offering`, customer sectors in `criteria.industries`; a prospect whose industry equals one of the company's own services does NOT match through `offering` (scoring reads customer industries only) |
| AC49 | Verified-only: every VERIFIED_ON_SITE item has a quote that is on the named page and supports it; no AI label exists; client-sent labels are ignored; an edited item becomes From you |
| AC50 | Qualification is built by code from the fields: must-have, good-to-have and disqualifying match the ICP, and change when a section is edited |
| AC51 | Confidence is computed by code with its inputs shown; a thin site is LOW and a rich one higher; missing items carry questions; validation recommendations follow what is missing |
| AC52 | Edit and regenerate one section: the other sections stay as they were (including From you edits); a new version is saved and old versions are kept; an incomplete draft becomes complete when the user supplies a customer industry and a country; research is refused until a complete version exists |

## Standing rules sent to every session

See the brief template in `coordination.md` section 7 and the standing rules in `m4-kickoff.md` (worktree, branch `ws/<stream>/m4c-<topic>`, `npm ci`, no `npx`, Write tool not heredocs, `npm run check` after the last change and read it, who writes what, exact signatures across sessions, check output against the PRD, schema column names, no credentials in worktrees, hard rules, error logging, final report). Additions for M4c:

- **Verified-only is the rule of this milestone (owner decision, CR-005 and CR-007).** No value may carry a verified label without a quote that code found. No AI hypothesis label, no "AI guess" text anywhere in the ICP.
- Page text, pasted text and documents are untrusted data; they never appear in logs, audit events or the database beyond the 300-character quotes.
- The old `POST /api/icp` body (an `IcpInput`) and the existing generate flow must keep working (regression).
- Branch names: `ws/ai/m4c-icp-v4`, `ws/be/m4c-icp-analysis`, `ws/sec/m4c-icp-security`, `ws/fe/m4c-icp-ui`, `ws/qa/m4c-icp-acceptance`.

## Integration runbook (coordinator, after each PR)

1. Review the diff against the owner map; reject files outside the author's folders. 2. Stop any dev server, `rm -rf .next`, `npm run check`, `npm run build` on the PR branch. 3. Merge in order (AI, BE, SEC, FE, QA) with `npm run pr -- merge <n>`; resolve doc conflicts by keeping both sections. 4. Join the seam (`generateIcpFromPages`) and add an integration test. 5. Ask the owner before applying the migration (dry run first with `npm run cloud -- db:push:dry`). 6. Run the live suites (mock server) and one real run through the dev queue. 7. Write `milestone-04c-icp-depth/validation-report.md`, audit independently, and ask the owner to approve the Green Gate.
