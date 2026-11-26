# M4c: Deeper ICP: Validation Report

> Status: **RUN** on merged `main` (commits `ca6d212` to `6b118ab` plus the final test fixes), 2026-11-26.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES | 2026-11-26; audited and fixed 2026-11-26 | **APPROVED by the owner, 2026-11-26** ("Approve M4c") |

## Exit criteria (coordinator)

| Exit criterion | Result | Evidence |
|----------------|--------|----------|
| AC46 to AC52 PASS on mock fixtures | PASS | Live, mock fixtures, Node 22, rebuilt server, migrations applied: the seven files, 35 tests; after the audit fixes the full live run (security and acceptance) gave 666 passed, 7 skipped, 4 failed. The 4 failures were tests that built several versions from an old one, which the new stale-base rule (D5) correctly refuses; the tests now edit from the newest version and AC49 and AC50 pass (11 of 11). The rest of the run is green |
| One real run through the dev queue on a website | PARTIAL | Real run on `webversearena.com` (8 pages read by real Firecrawl, `icp-v4` task answered by Claude Code, answer verified in code). The owner has not yet reported what the page shows; the list of what was submitted and verified is in the session record |
| No item without a found quote can carry the verified label (test) | PASS | `lib/ai/icp-v4.test.ts`, `lib/ai/icp-v4-audit.test.ts`, AC49, the Zod rule on `IcpItem`, and the database guard trigger (`icp_versions_m4c_guard`) |
| Regression suites M1 to M4 pass; safety scan clean | PASS | Same live run; offline 1,231 passed, 390 skipped; safety scan S1 to S13 clean (571 files). Two older tests that encoded the previous behaviour were updated on purpose: a vague site now saves an incomplete draft (was a 422), and RLS fixtures include an industry and a country |
| Database and permissions for the new columns | PASS | Three migrations applied with the owner's yes (`profile`, `analysis`, `complete`; grants; guard trigger) plus the audit migration: users have SELECT only on `icp_versions`, no INSERT on any column, and the leftover TRUNCATE, REFERENCES and TRIGGER permissions on three older tables are gone (closes M4-I7). Verified by query |
| Documentation and traceability | PASS | CR-007, kickoff pack, milestone folder, issues M4c-I1 to M4c-I6 |
| No test data left behind | PASS | Test organizations are removed by the harness |

## Independent audit (read-only agent, 2026-11-26) and what was done

The audit read the code against the verified-only rule and found real problems; each was checked in the code before it was acted on.

| ID | Finding | Result |
|----|---------|--------|
| D1 HIGH | A quote that exists on the page was enough for a verified label even if it did not say what the label claims (a country only needed to be named, a signal only a keyword, an exclusion any negation, profile wording half its words) | Fixed and tested (M4c-I2) |
| D3 MEDIUM | An admin could insert ICP versions through the Data API with invented "stated" evidence | Fixed: migration applied (M4c-I3) |
| D5, D6, D7, D4 | Lost updates between two tabs; a regenerate wiped the user's own values in a section; a legacy save wiped the profile; a broken source link for the user's own text | Fixed and tested (M4c-I4) |
| D2 | Values saved by an earlier method as AI guesses looked like "From you" | Fixed: shown as "From an earlier version, not verified" (M4c-I5) |
| D10, D11, D9 | Daily limit bypass; weak customer-type words; dev-queue context labels | Fixed (M4c-I6); D8 accepted (a run uses the latest complete ICP when it starts reading) |

## Open items, none blocking

1. **Not seen by the owner in the browser yet:** the new ICP page was built and tested against mocks and API tests; the owner's check on the real run, and a manual keyboard and screen-reader pass, are still to do (M4-I5 carried).
2. **Evidence screenshots:** the FE session saved screenshots at 1280 width only (the browser pane was hidden for 768 and 375); responsive layouts were not visually checked at those widths in this milestone.
3. **Quality on thin sites:** a site that states little gives a thin ICP (honest by design). On `webversearena.com` only "Startups" is stated as a customer industry; the user can add more under "Tell us more".
4. **Uploads:** pasted text and plain-text files only; PDF is a later step (M4c-I1).
5. **CI does not run the live suites** (M1-I1 carried); production extraction through the paid API is still unproven (M4-I1 carried).
6. Documentation to finish: a note on `icp-v4` in `dev-ai-workflow.md`.

## Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES (recommended). No CRITICAL or HIGH defect is open: the one HIGH finding (D1) was fixed and tested, and the database change it led to is applied. M4d (offers) and M4b (discovery) have not started and need the owner's go-ahead. The owner approves the gate.


## Green Gate audit (2026-11-26, coordinator)

Each exit criterion was re-checked independently on current `main` (commit `c6f03c6`), not copied from the session reports or the first validation above. The audit used two independent read-only reviewers (separate agents given only the requirements and the code), a fresh full live run, and the coordinator's own database checks.

| Exit criterion | Result | How checked (this audit) |
|----------------|--------|--------------------------|
| AC46 to AC52 PASS on mock fixtures | PASS | Fresh full live run on the dev database (mock fixtures, Node 22, rebuilt server on the final code, migrations applied): 65 files, 62 passed, 3 skipped (opt-in real-service tests); **670 tests passed, 7 skipped, 0 failed** (1,254 s). An earlier fresh run on the previous build gave the same totals (670 passed, 0 failed) |
| One real run through the dev queue on a website | PASS | `webversearena.com`: 8 pages read by real Firecrawl, `icp-v4` task answered by Claude Code, answer verified in code and shown on the owner's ICP page (version 4): services under "What you sell", customer type B2B, one customer industry (Startups), countries India, UAE and Malaysia, each with its quote and "View source"; six sections "Not known" with questions; qualification, validation suggestions and confidence shown. Seen by the owner in the browser at 1280 width |
| No item without a found quote can carry the verified label | PASS | Unit and acceptance tests (`icp-v4.test.ts`, `icp-v4-audit.test.ts`, AC49), the Zod rule on `IcpItem`, server-set labels, and the database guard trigger. Direct probe on the dev database (inside a rolled-back block): verified item without a quote, an AI-style label, seven items in a six-item list, a "complete" ICP with no industry and a 301-character text were all refused; a properly quoted verified item and an incomplete draft were accepted. Nothing left behind |
| Regression suites M1 to M4 pass; safety scan clean | PASS | Same live run; offline 1,242 passed, 390 skipped; safety scan S1 to S13 clean (571 files); `npm audit` 0 vulnerabilities |
| Database and permissions | PASS | All four M4c migrations applied with the owner's yes. Verified by query: users have SELECT only on `icp_versions`, `findings` and `scores`; no INSERT or UPDATE column privilege on `icp_versions`; no UPDATE or DELETE policy; guard trigger present; leftover TRUNCATE, REFERENCES and TRIGGER permissions removed (M4-I7 closed) |
| Documentation and traceability | PASS | CR-007, kickoff pack, milestone folder, issues M4c-I1 to M4c-I6; D-19 wording corrected to what is built |
| No test data left behind | PASS | 0 probe rows; harness removes test organizations |

### Findings of the audit and what was done

1. **First reviewer: one HIGH.** A quote that existed on the page was enough for a verified label even if it did not say what the label claims (countries, signals, exclusions, profile wording). Fixed and tested (M4c-I2). Also fixed: admins could insert ICP versions through the database API with invented evidence (migration applied, M4c-I3), stale-base conflicts, regenerate keeping the user's own values, a broken source link, and the other items in M4c-I4 to M4c-I6.
2. **Second reviewer: three HIGH defects in the first reviewer's fixes, all confirmed in the code and fixed with the reviewer's own adversarial sentences as tests.** (a) An exclusion could flip meaning ("No setup fees, and we serve gambling companies" excluded gambling): the negation must now govern the thing in its own clause. (b) A company describing itself ("We are a fast-growing company") counted as a customer growth signal: growth must follow a serving verb. (c) Values an earlier method saved as AI guesses turned into "From you" on the next save: they now keep their mark through saves. Also fixed: country cue must be in the sentence that names it, "we specialise in SEO" is not a customer industry, the user's own items come first on a regenerate, short roles like CTO are accepted, refused daily-limit attempts no longer extend the lockout, legacy saves keep quotes, small page fixes.
3. **Found by the owner's screenshots (FIXED 2026-11-26, M4c-I7): the confidence level was too generous.** The real ICP shows "High confidence, 82" although only Startups is a customer industry and six sections are Not known. The formula rewards three key sections being filled and every present value having a quote. Fix: HIGH needs a score of 75 or more AND at least 6 of the 10 detail sections filled (5 for a consumer business), otherwise MEDIUM with an explanation of why; the card is renamed "How well backed and how complete this ICP is". Tested (4 unit tests, AC51 follows the rule); the seven M4c live suites pass again on the rebuilt server (35 of 35). On the owner's real ICP the level is now Medium.
4. **Limit of the owner's site, not a bug:** "Startups" is a customer segment, not an industry, so as the only must-have industry it will match few real prospects through text matching. The user can add real industries under "Tell us more" (From you).
5. Weakest tests noted by the reviewer, to strengthen: AC51 (tolerance and a check that takes its input from the analysis it checks), AC49 route-level coverage of the strict rules, AC52 regenerate (does not assert that the user's own industry survives or that a stale base conflicts). Not fixed (M4c-I8).
6. Still not proven: the paid API path (M4-I1), a manual keyboard and screen-reader pass and checks at 768 and 375 widths (M4-I5), CI does not run the live suites (M4-I6). The confidence formula still uses 13 sections for a consumer business although two do not apply (wording corrected, formula unchanged; M4c-I7).
7. No CRITICAL or HIGH defect is open.

### Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES, unchanged. Every rule of the verified-only milestone is enforced in code, in tests and in the database, and was attacked by two independent reviewers; what they found was fixed. Moving to 🟢 needs the manual accessibility passes and the production path run once. The owner approves the gate.
