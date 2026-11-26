# M4d: Offers and selection: Test Plan

> Acceptance cases AC53 to AC60 are defined in `../m4d-kickoff.md`. Commands and assumptions: `tests/acceptance/README.md` (Milestone 4d section). Live suites are run only by the coordinator.

| ID | Test | Suite | Live tests | Status |
|----|------|-------|-----------|--------|
| T-M4d-A53 | Exactly three offers from a complete ICP, grounding, thin ICP warning, B2C, incomplete ICP 409, unknown version 404, daily limit 429 | `tests/acceptance/AC53.test.ts` | 8 | NOT RUN (live) |
| T-M4d-A54 | Guarantee safety: AI proposal never saved, template after two rejections, flag, label and conditions in the database, unsafe and honest edits, tampering | `AC54.test.ts` | 9 | NOT RUN (live) |
| T-M4d-A55 | No invented numbers or prices; pricing null or a quote of a From you item; user-typed price | `AC55.test.ts` | 6 | NOT RUN (live) |
| T-M4d-A56 | Edit, regenerate one, two and all (others stay), A and B differ | `AC56.test.ts` | 7 | NOT RUN (live) |
| T-M4d-A57 | Select: confirm, exactly one, replace, history, audit | `AC57.test.ts` | 5 | NOT RUN (live) |
| T-M4d-A58 | Gate "Choose an offer first", per ICP version, stale offers | `AC58.test.ts` | 5 | NOT RUN (live) |
| T-M4d-A59 | Hand-off: offer, criteria, qualification, labelled profile, edit after selection | `AC59.test.ts` | 5 | NOT RUN (live) |
| T-M4d-A60 | Cross-organization 404, roles 403 and reads, injection, audit without offer text | `AC60.test.ts` | 7 | NOT RUN (live) |
| T-M4d-U01 | No unsafe guarantee reaches a saved offer (AI and user edit) | `AC54.test.ts` plus the oracle | in AC54 | NOT RUN (live) |
| QA-SELF-16, 18, 19 | Offline: contract shapes; guarantee wording oracle (20 unsafe sentences flagged, 14 honest ones pass); number rule, pricing, grounding, structure, difference | `tests/support/m4d-selftest.test.ts` | 48 offline | PASS (offline) |
| Regression | ICP suites AC46 to AC52 and AC01, AC02 unchanged | existing suites | n/a | NOT RUN (live, coordinator) |

Not covered by WS-QA: the page (WS-FE), rendering offer text as text, the migration guard trigger and `lib/ai/offer-guard.ts` unit tests (WS-SEC, WS-AI), `requireSelectedOffer(ctx)` (BE unit test), the dev-queue path and the real run on the owner's ICP (coordinator).
