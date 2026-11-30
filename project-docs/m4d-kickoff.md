# Milestone 4d Kickoff Pack: Offers and selection (CR-007, stage 2)

> Status: **STARTED 2026-11-26.** The owner approved the M4c Green Gate (🟡, P-32) and asked to start M4d, same working model: coordinator plus five parallel sessions. Sources: `change-requests.md` CR-007, `lib/contracts/offers.ts` (the interface, merged by the coordinator before the sessions start), `lib/contracts/icp.ts`, `m4c-kickoff.md` (the verified-only rules this builds on), `milestone-04d-offers/milestone.md`, `dev-ai-workflow.md`, `coordination.md`.

## Launch pre-conditions

| # | Condition | Status |
|---|-----------|--------|
| 1 | M4c Green Gate approved by the owner | ✅ 2026-11-26 (P-32) |
| 2 | M4d contracts merged to `main` (`lib/contracts/offers.ts`: `Offer` (three kinds), `RiskReversal`, `GUARANTEE_LABEL`, `OffersState`, `GenerateOffersInput`, `EditOfferInput`, `SelectOfferInput`, `LeadGenContext`, `OFFER_GENERATIONS_PER_DAY`) | ✅ pushed by the coordinator before the sessions start |
| 3 | The AI step in development runs through Claude Code and the file queue (CR-004); no paid API call | ✅ P-23 |
| 4 | A complete ICP exists (M4c) | ✅ |

## What M4d delivers

After the ICP is reviewed, the platform drafts **exactly three offers** for the customers the ICP describes, and the user picks one:

1. **No-Brainer A (Outcome-Focused):** built around the ICP's most important pain point and desired outcome; promise, benefits, what is included, an optional realistic timeframe, a risk reversal with conditions, why it is attractive, limitations, a call to action.
2. **No-Brainer B (Reduced-Risk / Value-Stacked):** a *different strategy* from A (for example a free audit, a paid pilot credited to the full price, milestone payments, a value stack); value stack, risk reversal with conditions.
3. **Regular Offer (Standard Offer):** realistic and sustainable, no aggressive risk reversal; pricing only when the user gave it.

The user can compare the three on one page, view details, **edit**, **regenerate one** (the other two stay) or **all**, **copy**, and **select one**. Selecting asks for a confirmation ("Your selected offer will be used to guide your lead generation and outreach messaging."). Lead discovery (M4b, not built yet) stays blocked until an offer is selected for the current ICP version. The selected offer and the ICP's qualification criteria are handed on (`LeadGenContext`).

Offers are **AI-drafted proposals**, never facts about the company, and say so on every card (`OFFER_DRAFT_NOTICE`). They use only the verified and From-you facts of the ICP; they invent no numbers, prices or customer results.

Acceptance cases **AC53 to AC60** (below). Exit also needs: all earlier suites pass (regression) and tests proving that no unsafe guarantee can reach a saved offer, from the AI or from a user edit.

## Design decisions (coordinator, binding for all sessions)

1. **The model proposes, code decides.** Everything in the "Rules that live in CODE" list of `lib/contracts/offers.ts` is enforced by pure code (`lib/ai/offer-guard.ts`, WS-AI) that the backend also uses for user edits. A prompt is never the only protection.
2. **Guarantee safety (code, `offer-guard.ts`).** A proposal is REJECTED when its risk reversal, promise, headline, description or benefits promise or guarantee: revenue, sales, income, profit, ROI, customer or lead counts, bookings, rankings or positions ("page one", "#1"), traffic, "double", "10x" and similar multipliers; results that depend on the client's ad budget, market, sales process or traffic; unlimited liability ("unlimited", "no matter what", "whatever it takes", "full refund of everything"); or has vague conditions. The safe vocabulary is the `RiskReversalType` list (deliverables, timelines, revisions, quality, support, refunds within a window, credits, free audits, pilots). The checks are patterns over lowercased text with a stated list in the file and tests for each pattern and for honest sentences that must pass ("we revise the design until it matches the agreed brief").
3. **Rejection handling.** A rejected proposal is sent back once with the reason (the generator is asked again for that kind only); if the second answer is also rejected the server substitutes a **fixed safe template** (`REVISIONS` with generic conditions) and sets `risk_reversal.is_template = true`; the page says "Replaced by a standard safe wording; edit it". Never save an unsafe offer, never fail the whole set because of one.
4. **Labels are set by the server.** `requires_approval` is always true and `label` is always `GUARANTEE_LABEL`, whatever the model or the client sends. The edit request has no such fields.
5. **No invented numbers or prices.** Digits (and percentage or currency words) in `name`, `headline`, `description`, `promise`, `customer_benefits`, `deliverables`, `value_stack`, `cta` and `why_compelling` must appear in the ICP inputs (any ICP item text, criteria value or the user's purchasing items) or the proposal is rejected for that kind. Digits are allowed inside `risk_reversal` and `timeframe` because those are *suggestions to confirm* (they are inside a block marked "requires business approval"). `pricing_model` is accepted only when it is a quote of a `FROM_YOU` item of `profile.purchasing` (exact text, case-insensitive); otherwise it is null.
6. **Grounding.** Every offer lists `based_on` (the ICP items it answers). Code checks each `based_on.text` exists in that section of the ICP version (exact, case-insensitive); items that do not exist are dropped. NO_BRAINER_A must reference at least one `pain_points` or `desired_outcomes` item when the ICP has any; when the ICP has none, offers are made from `offering` and the customer type only, and the response carries the warning "Your ICP has no stated customer problems, so these offers are built from what you sell. Add problems to your ICP for sharper offers."
7. **A and B must differ.** Different `risk_reversal.type`, different `name` and `headline` (case-insensitive); otherwise the second is asked again once, then B gets the next safe type from a fixed order.
8. **Inputs to the model (untrusted data).** The ICP is derived from website text and from the user, so it is untrusted DATA in marked blocks (the same data-block mechanism as the ICP prompt), never instructions. The model gets no tools. The system prompt is fixed text. Prompt version `offers-v1`. Dev queue task kind `offers` with the same file queue as the ICP (`.dev-ai`), with the same finalize-after-answer flow (`GET /api/offers/generate/[taskId]`).
9. **Offers belong to one ICP version.** Rows are keyed by organization, ICP version and kind. A new ICP version has no offers until the user makes them; the page then shows the older offers as "made for version N" with a button to make offers for the current ICP. `GET /api/offers` returns `stale: true` in that case. A selection is also per ICP version.
10. **Writes are server-side only** (service role scoped by the verified organization id, ERR-CO-025): users have SELECT only. Admin only for generate, edit and select; other roles read.
11. **Selecting.** `POST /api/offers/select` needs `confirm: true`; exactly one selected offer per ICP version (a second selection replaces the first; history is an insert-only table). `GET /api/offers/selected` returns `LeadGenContext` or 409 CONFLICT "Choose an offer first" (this is the gate M4b will call; WS-BE exports `requireSelectedOffer(ctx)` for it).
12. **Edits.** A user edit runs the same guard (guarantee safety and the number rule apply to the edited fields; pricing may be typed by the user, since the user is the source); an unsafe edit is refused with a plain reason ("This promises a result you cannot control, such as revenue or rankings. Offer a deliverable or a refund window instead."). Edits set status EDITED and `updated_at`.
13. **Cost guard.** `OFFER_GENERATIONS_PER_DAY` (10) per organization per rolling 24 hours, reserved before the AI is asked (write `OFFERS_GENERATION_STARTED`, then count, as in the ICP flow); a refused attempt before the AI call writes nothing; when requests arrive at the same instant, the reserved attempt stays counted.
14. **Page.** New step 4 route `/offers` in the existing stepper (Business information, ICP, Review, **Offers**, Find companies). "Find companies" stays "Coming next" and disabled until M4b exists; after a selection the Offers step shows done. Cards use the three badges (`OFFER_BADGE`), show `OFFER_DRAFT_NOTICE`, show the risk reversal inside a block with `GUARANTEE_LABEL`, and treat the regular offer as an equal, not a lesser one. Same design system, responsive, keyboard and screen-reader friendly. All offer text is rendered as text (React escaping), never as HTML.

15. **Precision and the "fill these in" checklist (owner feedback 2026-11-27, prompt `offers-v2`).** The first real offers read as vague. Precision comes from structure and real facts, never from invented numbers: each offer says who it is for (customer type, industries and countries of the ICP), how it works in order, names each deliverable with what it contains, lists what is NOT included and what the customer must provide, and ends with the exact next step. Anything the ICP does not state (price, delivery dates, number of revision rounds, what a pilot covers) goes into `to_confirm`, a checklist shown on the card as "Fill these in before you use this offer" and editable by the owner; the AI never fills it in and never hides the gap behind a vague promise. The checklist is scanned by the guard like every other text field. The safe template carries a default checklist.

## Migration timestamp blocks (coordination.md section 4)

| Workstream | Tag | Block |
|------------|-----|-------|
| WS-BE | `be` | `20261129010000` to `20261129019999` |
| WS-AI | `ai` | `20261129020000` to `20261129029999` |
| WS-SEC | `sec` | `20261129030000` to `20261129039999` |

Expected: one BE migration with `offers` (id, org_id, icp_version, kind, content jsonb, status, created_by, created_at, updated_at; unique on org_id + icp_version + kind) and `offer_selections` (insert-only: id, org_id, icp_version, offer_id, selected_by, selected_at), both with RLS on and a SELECT-only policy for members of the organization; one SEC review (grants: users SELECT only; a guard trigger on `offers` that checks kind, content size, and for the two no-brainer kinds `risk_reversal.requires_approval = true`, the fixed label and at least one condition). Migrations are new files only; only the coordinator applies them, after the owner says yes.

## Merge order inside M4d

contracts (done) -> `ai` (guard, prompt, generator, mock) -> `be` (routes, store, select gate) -> `sec` -> FE -> QA. AI and BE meet at one seam: `generateOffers(input, generator): Promise<GeneratedOffers>` in `lib/ai/offers.ts` (WS-AI states the exact signature and types in its PR description; the backend codes against it and a clearly named local stand-in until the PR lands; the coordinator joins them), plus the pure `checkOffer(...)` of `lib/ai/offer-guard.ts` that the backend calls for edits.

## Work packages (no two touch the same files)

| WS | Work package | Owns | Acceptance |
|----|--------------|------|------------|
| **WS-AI** | `lib/ai/offer-guard.ts` (pure, Deno-safe: forbidden outcome-guarantee patterns, the number rule, vague-condition rule, `based_on` check, A-versus-B difference, safe template builder) with unit tests for every pattern and for honest sentences that must pass; `lib/ai/offers.ts` (prompt `offers-v1`, request builder with data blocks and no tools, the Anthropic generator, `generateOffers` that asks, verifies with the guard, asks again once with the reason, then substitutes the safe template; per-kind regenerate); dev-queue task kind `offers` fields; mock generator `lib/ai/offers-mock.ts` with fixtures for the rich B2B ICP, a thin ICP (offering only), a B2C ICP, and an UNSAFE proposal (guarantees revenue, rankings, invented prices) to prove the guard; update `scripts/ai-tasks.mjs`; no paid API call | `lib/ai/**`, `scripts/ai-tasks.mjs` | AC53 to AC55 (AI half) |
| **WS-BE** | `lib/domain/offers.ts` (pure: ICP-to-input mapping, `LeadGenContext` builder, stale rule, selection rules); `lib/server/offers-service.ts` and routes `GET /api/offers`, `POST /api/offers/generate` (202 in dev, task polling at `GET /api/offers/generate/[taskId]`), `PUT /api/offers/[id]`, `POST /api/offers/select`, `GET /api/offers/selected`; `requireSelectedOffer(ctx)`; the cost guard and audit events (`OFFERS_GENERATED`, `OFFER_EDITED`, `OFFER_SELECTED`, `OFFERS_GENERATION_STARTED`, no offer text in the audit); stores (`store.ts`, `fake-store.ts`, `supabase-store.ts`); one migration; edits run `checkOffer` from WS-AI | `app/api/offers/**`, `lib/server/**`, `lib/domain/**`, `supabase/migrations/*_be_*` | AC53 to AC60 (API half) |
| **WS-SEC** | RLS and grants review for `offers` and `offer_selections` (users read their organization; all writes server-side); the guard trigger (see above); tests that the label and the approval flag cannot be changed by a client or an edit, that an unsafe edit is refused, that instruction-like text inside ICP items (website-derived) cannot change the structure, the label, the kinds or the selection of offers, that offer text is never rendered as HTML (scan or test), that non-admins cannot generate, edit or select (403), cross-organization 404 on every route, no offer text in logs or audit; review of the `offers-v1` prompt and the queue task format; update the safety scan only if a rule needs it | `supabase/migrations/*_sec_*`, `lib/security/**`, `tests/security/**`, `project-docs/security/**` | AC54, AC60 (security half) |
| **WS-FE** | The Offers page (`/offers`) and its step in the stepper: three cards with badges, a comparison view (side by side on wide screens, stacked on narrow), view details, edit (per offer, with the server's plain refusal reasons), regenerate one and regenerate all (with a confirmation and the waiting state for the dev queue), copy as text, select with the confirmation dialog, the stale banner ("made for an earlier version of your ICP"), the "Add your pricing" hint, empty, loading and error states, the notice and the guarantee label on every card; "Continue to offers" from the Review step; update `lib/ui/mocks/**` and the mock API handlers; screenshots at 375, 768 and 1280 widths (keep the browser pane visible so they are not skipped) | `components/offers/**`, `app/(app)/offers/**`, `components/icp/IcpStepper.tsx` and the "Continue" button in `components/icp/IcpReview.tsx`, `lib/ui/**`, `components/ui/**` (only if needed) | AC56, AC57 (UI half) |
| **WS-QA** | Live acceptance suites AC53 to AC60 on the mock fixtures (rich, thin, B2C, unsafe proposal), regression of the ICP suites, an offline self-test, README commands (production build with `STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock RUN_DISPATCHER=inprocess`, Node 22, one file at a time) | `tests/acceptance/**`, `tests/fixtures/**`, `tests/support/**` | AC53 to AC60 |
| **Coordinator** | Contracts (done), merges, joining the seam, applying the migration after the owner says yes, live suites, a real run on the owner's ICP through the dev queue, audit, Green Gate | root configs, `lib/contracts/**`, `project-docs/**` | M4d validation report |

## Acceptance cases (draft, QA writes them; the coordinator confirms)

| AC | Check |
|----|-------|
| AC53 | From a complete ICP the server makes exactly three offers (A, B, regular) of the three kinds; each lists `based_on` items that exist in the ICP; an incomplete ICP is refused (409); an ICP with no stated problems still gives three offers plus the warning |
| AC54 | Guarantee safety: an unsafe proposal (guarantees revenue, leads, rankings, profit, unlimited liability, or has no conditions) never reaches a saved offer; after two rejections a safe template is saved with `is_template`; every saved risk reversal has `requires_approval = true`, the fixed label and conditions |
| AC55 | No invented numbers or prices: digits outside the risk reversal and the timeframe appear in the ICP inputs; `pricing_model` is null unless the user supplied a purchasing item with it |
| AC56 | Compare, edit and regenerate: an edit saves (status EDITED) and an unsafe edit is refused with a plain reason; regenerating one kind changes only that offer; regenerating all replaces all three; A and B differ |
| AC57 | Select: needs `confirm: true`; exactly one selected offer per ICP version; selecting another replaces the first; history is kept |
| AC58 | Gate: before a selection `GET /api/offers/selected` answers 409 "Choose an offer first" and `requireSelectedOffer` throws; after it, discovery may proceed |
| AC59 | Hand-off: `GET /api/offers/selected` returns the offer with the ICP version's criteria, qualification and profile with their labels; an edit of the offer after selection shows in the hand-off |
| AC60 | Isolation and safety: cross-organization 404 on every offers route; non-admins get 403 on generate, edit and select; instruction-like text in a website-derived ICP item changes nothing about the offers' kinds, labels or the selection |

## Standing rules sent to every session

See the brief template in `coordination.md` section 7 and the standing rules in `m4-kickoff.md` and `m4c-kickoff.md` (worktree, branch `ws/<stream>/m4d-<topic>`, `npm ci`, no `npx`, Write tool not heredocs, `npm run check` after the last change and read it, who writes what, exact signatures across sessions, check output against the PRD, schema column names, no credentials in worktrees, hard rules, error logging, final report). Additions for M4d:

- **Guarantee safety is the heart of this milestone.** An offer must never promise a result the business does not control. Test the guard with adversarial wording, and with honest wording that must pass (false rejections matter: a normal site must get usable offers).
- Offer text and ICP text are untrusted data; offer text never appears in logs, audit events or errors; it is rendered as text, never HTML.
- A new Next.js version is installed: read the relevant guide in `node_modules/next/dist/docs/` before writing Next.js code (see `AGENTS.md`).
- Branch names: `ws/ai/m4d-offers-ai`, `ws/be/m4d-offers-api`, `ws/sec/m4d-offers-security`, `ws/fe/m4d-offers-ui`, `ws/qa/m4d-offers-acceptance`.

## Integration runbook (coordinator, after each PR)

1. Review the diff against the owner map; reject files outside the author's folders. 2. Stop any dev server, `rm -rf .next`, `npm run check`, `npm run build` on the PR branch. 3. Merge in order (AI, BE, SEC, FE, QA) with `npm run pr -- merge <n>`; resolve doc conflicts by keeping both sections. 4. Join the seam (`generateOffers`, `checkOffer`) and move the older tests that need it. 5. Ask the owner before applying the migration (dry run first with `npm run cloud -- db:push:dry`). 6. Run the live suites (mock server) and one real run on the owner's ICP through the dev queue. 7. Independent audit (two reviewers), `milestone-04d-offers/validation-report.md`, and ask the owner to approve the Green Gate.
