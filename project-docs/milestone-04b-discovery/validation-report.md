# M4b: Lead discovery and shortlist: Validation Report

> Status: **RUN** on merged `main` (commits `4a76b97` to the audit fixes), 2026-11-30.

## Green Gate result

| Result | Date | Approved by owner |
|--------|------|-------------------|
| 🟡 PASS WITH NON-BLOCKING ISSUES | 2026-11-30 | **Approved by owner 2026-12-01 (P-39)** |

## Exit criteria

| Exit criterion | Result | Evidence |
|----------------|--------|----------|
| AC38 to AC45 PASS on the mock provider and fixtures | PASS | Live, rebuilt server (mock search), Node 22, migrations applied: all eight files, 43 tests, 0 failed (after the audit fixes) |
| No research before the confirmation (API and database) | PASS | AC42 live, plus database guards: research needs a CONFIRMED run, an ACCEPTED gate result and a company; removed candidates are never researched; guard 2 locks the outcome fields after the confirm |
| No real search call in any test; the real provider is off | PASS | The Firecrawl search provider is built and unit-tested against stubs; it needs `DISCOVERY_ALLOW_REAL=1` and a key; a production build refuses the mock; the safety scan allows the search endpoint in that one file only |
| Regression M1 to M4d, safety scan | PASS | Full live run on the build before the audit fixes: 85 files, 896 tests passed, 0 failed. After the fixes: every security suite and AC38 to AC45 re-run live (36 files, 578 tests; one test-seeding mistake fixed, 20 of 20 pass). Offline: 2,001 tests passed (508 skipped), safety scan clean (691 files). Not repeated after the fixes: AC01 to AC37 and AC46 to AC60 (nothing they cover was touched) |
| Database and permissions | PASS | Four migrations applied with the owner's yes (discovery tables, grants, guard, guard 2); users SELECT only; server role writes |
| Documentation and traceability | PASS | CR-006, kickoff pack with decisions 1 to 15, milestone folder, this report |
| No test data left behind | PASS | 0 `test_` organizations; 3 offers (the owner's) remain |
| `npm audit`, control characters | PASS | 0 vulnerabilities; no control characters in code or docs |

## Independent audit: two read-only reviews and what was done

| Review | Findings | Result |
|--------|----------|--------|
| 1. Discovery logic and filters | 2 HIGH: the 4th query's results were always dropped; blocklists missed country versions (indeed.co.uk, amazon.de). MEDIUM and LOW: industry matching across several industries, short industries (IT, AI), single generic words, exclusions not stemmed (exclusion "IT" matched everything), false country matches (New England, Northern Ireland, SE as a postcode), customer counts read as employee counts, hosting platforms (wixsite.com) treated as one company, a response body that could hang, an unverified Firecrawl field, best page per company, query duplicates, UK to GB, URL cleanup, stemmer gaps | All 16 fixed with tests (PR #39) |
| 2. API, database, page | 2 HIGH: a removal racing the confirm could still create and research a company; a failure after the claim left a run that could not be finished. MEDIUM: the cap reservation could be burnt by a burst, the empty state was unreachable, database guard gaps. LOW: rollback delete, older shortlists, wording, source URL re-check | Fixed: confirm claims first then reads, resumes, honours late removals; empty search is a finished empty shortlist; one search at a time; source URL re-check; wording; guard 2 migration (state machine, locked outcome fields, consistency). Not fixed (see issues): cap burst, rollback delete, older shortlists |
| Found by the live tests | The client's own website could appear on its own shortlist (the backend never passed it to the filter) | Fixed and proven by AC40 |

## Open items, none blocking

1. **Real search is off.** Firecrawl's terms of use for search results, the cost per search and the effect of the daily cap (3 runs x up to 4 queries) must be reported to the owner, who then says yes (M4b-I1). The page works on the mock until then; with nothing set up it says "Company search is not set up yet".
2. **Search snippets are thin.** Discovery sees only the snippet a search engine shows; the quote and fit are only as good as that text. The client's confirmation is the safety net.
3. Cap burst, rollback delete and older shortlists (M4b-I2).
4. **UI:** unit-level tests only; the page was not seen on screen (the FE session could not take screenshots; sign-in is the owner's); no keyboard or screen-reader pass.
5. Carried: paid AI API unproven (M4-I1), CI does not run live suites (M4-I6).

## Gate decision

🟡 PASS WITH NON-BLOCKING ISSUES (recommended). No CRITICAL defect is open and both HIGH findings of each review are fixed and tested. The owner approves the gate.
