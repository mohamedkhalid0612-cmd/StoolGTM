# M4d: Offers and selection: Validation Report

> Status: **RUN** on merged `main` (commits `aeeb452` to `269609e`), 2026-11-27; **Green Gate audit** re-run 2026-11-30 (see the last section).

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES | 2026-11-30 (audit) | **Approved by owner 2026-11-30** |

## Exit criteria (coordinator)

| Exit criterion | Result | Evidence |
|----------------|--------|----------|
| AC53 to AC60 PASS on the mock fixtures | PASS | Live, rebuilt server on the final code, Node 22, migrations applied: all eight files pass (AC56 has 8 tests including the new "an edit cannot make A and B the same"). The first full live run had 2 failures, both one wrong test expectation (an edit gave the second no-brainer the same guarantee type as the first, which the new edit rule rightly refuses); fixed and passing |
| One real run on the owner's ICP through the dev queue | PASS | The owner's ICP (version 4) made offers through the file queue four times as the owner refined the brief (specific wording `offers-v2`, short `offers-v3`, plain everyday words `offers-v4`). The latest three offers were verified by the hardened guard with no safe-template replacement; the owner reviewed them on the Offers page |
| No unsafe guarantee reaches a saved offer, from the AI or from a user edit | PASS, with a stated limit | Guard unit tests (adversarial sentences from three independent reviews, honest sentences that must pass), the service tests, AC54 and AC55 live, the database guard trigger (refuses an offer whose risk reversal lacks the approval flag, the fixed label or conditions). The limit: a text guard cannot recognise every possible phrasing or any other language; every offer is a labelled draft and every guarantee needs the owner's approval |
| Regression suites M1 to M4c pass; safety scan clean | PASS (see note) | Full live run on the previous M4d build: 778 passed, 2 failed (fixed above); the M3 and M4 and ICP acceptance suites ran in it. Offline: 1,681 passed, 450 skipped; safety scan S1 to S13 clean (630 files). Note: after the last guard change only the M4d acceptance suites and all security suites were re-run live (security: 87 passed after a network outage made six files fail on "fetch failed"; re-run clean); AC01 to AC52 were not repeated, and nothing they cover was touched |
| Database and permissions | PASS | Three migrations applied with the owner's yes: `offers` and `offer_selections` (row-level security on), users have SELECT only, only the server role writes, guard triggers present. Verified by query. 3 offers remain (the owner's) |
| Documentation and traceability | PASS | CR-007, kickoff pack (decisions 1 to 15), milestone folder, this report; the "save" and guard-path wording corrected |
| No test data left behind | PASS | The network outage left 4 test organizations; removed by id after checking they were the harness's own (`test_` prefix); only IntellectArena remains |

## Independent audits (three read-only reviews) and what was done

| Review | Findings | Result |
|--------|----------|--------|
| 1. Guard, backend, database | Guard bypasses (singular nouns, number words, results promises, growth claims, hiding tricks, idioms switching negation off); regenerating the selected offer silently dropped the selection; the dev-queue regenerate lost the "differs from the others" list; a stale queue answer could overwrite newer edits; an edit did not compare A and B; the check used an uncleaned ICP | All fixed with tests |
| 2. UI, tests, docs | Regenerate of a selected offer without a warning; a failed select did not refresh; the compare view lacked the draft notice and the guarantee label; a reload during the AI wait spent another daily attempt; a security scan looked at a folder that does not exist; "save" and the guard path wrongly described in the docs | All fixed with tests (UI resume, clearing fields, scan path); docs corrected |
| 3. Guard re-audit | The hardened guard was still porous to soft wording ("More qualified leads", "We bring you more customers", "typically see", "a steady flow of enquiries"), dashes hiding a promise, "30 days to a full pipeline", spelling variants, a refund or guarantee written outside the risk reversal block; and false rejections ("reply within 4 hours", "a weekly lead summary", "1-2 weeks", "Week 1") | Fixed: a broader second layer (an outcome word with a result cue, unless the sentence is about the business's own work), guarantee words refused outside the risk reversal block, many specific holes, and the false rejections allowed again |

## Changes made on the owner's feedback during the milestone

1. The first real offers read as vague: new prompt rules (who it is for, how it works in order, named deliverables, what is not included, the exact next step) and a **"Fill these in before you use this offer" checklist** on every card (price, dates, revision rounds ...), so gaps are shown instead of guessed or hidden behind a vague promise.
2. Shorter: two or three short sentences, one short line per item, at most 3 to 4 items.
3. Plain words: everyday words instead of jargon (check-up, step, what you get, small trial).

## Open items, none blocking

1. **Text guard limits** (above): English only, cannot be complete; the safety net is the owner's review and the approval label.
2. **Thin ICP gives thin offers:** the owner's ICP has one stated customer problem and no prices; the offers lean on what is sold and a checklist of what only the owner can fill in.
3. **UI:** unit-level tests only (no rendering tests); the page had screenshots at 375, 768 and 1280 widths but no manual keyboard or screen-reader pass; the "working" status region is mounted already filled (a screen reader may not announce it).
4. **The unsafe-wording mock trigger** (`[[UNSAFE-OFFERS]]` in an offering item) exists only in the mock provider, which a production build refuses.
5. Carried: the paid API path is unproven (M4-I1), CI does not run the live suites (M4-I6), PDF upload (M4c-I1).
6. Lead discovery (M4b) is not started; it will call `requireSelectedOffer`.

## Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES (recommended). No CRITICAL or HIGH defect is open: every finding of the three reviews was fixed and tested. Guarantee safety is enforced in code, in tests and in the database, with one stated limit. The owner approves the gate.

## Green Gate audit (2026-11-30)

A fresh audit on the final code: a full live run, two new independent read-only reviews, and the coordinator's own checks.

| Check | Result |
|-------|--------|
| Full live run (mock server rebuilt on the final M4d commit, Node 22, every acceptance and security suite, no parallel files) | **73 files passed, 3 skipped; 781 tests passed, 7 skipped; 0 failed** (1,463 s) |
| Database probe through the Management API (rolled back) | 9 bad writes refused (no approval flag, wrong label, no conditions, no risk reversal, kind mismatch, oversized, an update that strips the flag, a selection across organizations, a selection of the wrong ICP version); 3 good writes accepted (valid no-brainer, valid regular offer, valid selection) |
| Control-character scan (ERR-CO-035) | Clean in the code; one in the errors log text, replaced |
| `npm audit` | 0 vulnerabilities |
| Leftovers | 1 organization (the owner's), 3 offers, 0 probe rows |
| Review 1: end to end (gate, hand-off, database, isolation, logs) | No CRITICAL or HIGH. Confirmed: the selection gate answers 409 after a regenerate, an ICP change and for stale versions; the hand-off carries the offer, criteria, qualification and labelled profile and no secret; every path goes through the same guard; the replace function is atomic, server-role only; admin-only routes, 404 across organizations, no offer text in logs. Found 2 MEDIUM and several LOW (below) |
| Review 2: guard balance (about 40 honest sentences, 20 bypasses, planning numbers) | No CRITICAL. HIGH: honest delivery times refused whenever a customer or order word was nearby; ordinary phrases refused ("Patients get reminders", "Results vary"); about ten soft promises passed ("Five new customers every month", "Our clients' sales doubled", "Pays for itself", "Your phone will start ringing", "as many revisions as you need") |

### Fixed after the audit

1. An unreadable saved offer is counted and shown as a banner (it used to disappear); the 300-row limit now keeps the newest rows; re-selecting the selected offer writes no duplicate history; the select dialog says how many details are still to fill in; the kickoff wording about a refused attempt corrected.
2. Guard: new rule `soft_result_claim` (soft promises without a guarantee word), `open_ended_remedy` (revise until you are happy, as many revisions as you need), planning numbers are exempt per sentence (so "within 4 hours" next to "customer" passes while "profitable within 90 days" is refused), times such as "2pm", "2 to 3 business days", "4 business hours", honest phrases (reminders, forms, "results vary").
3. After the fixes: lint, typecheck, 1,712 tests passed (450 skipped), safety scan clean (629 files); live on a rebuilt server: M4d acceptance AC53 to AC60 and every security suite, **32 files, 503 tests passed, 0 failed** (539 s).

### Left open (none blocking): M4d-I7 (guard residuals, safe direction), M4d-I8 (rare races, no bad data written).

### Verdict

🟡 PASS WITH NON-BLOCKING ISSUES (recommended). No CRITICAL or HIGH defect is open. The owner approves the gate.
