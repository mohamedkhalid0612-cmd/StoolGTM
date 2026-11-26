# M4c: Deeper ICP: Validation Report

> Status: **RUN** on merged `main` (commits `ca6d212` to `6b118ab` plus the final test fixes), 2026-11-26.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES (recommended) | 2026-11-26 | Pending |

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
