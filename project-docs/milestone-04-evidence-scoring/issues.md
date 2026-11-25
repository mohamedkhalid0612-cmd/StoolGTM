# M4: Evidence & Scoring: Issues

| ID | Type (bug / tech debt / deferred / risk) | Description | Severity | Owner | Status | Link |
|----|------------------------------------------|-------------|----------|-------|--------|------|
| — | — | No issues recorded yet | — | — | — | — |
| M4-I1 | not verified | Production extraction: paid API extractor and the Edge Function with extraction never run (no Anthropic key, paid use not approved; function not deployed) | High (before go-live) | Owner approval and key, coordinator | Open |
| M4-I2 | quality | The injection flag fired on ordinary marketing copy about AI agents (real run on firecrawl.dev). It is a warning only; tune `lib/research/injection.ts` patterns so it fires on instructions to an assistant, not on the word "agents" | Medium | WS-AI | Open |
| M4-I3 | quality | A valid quote was downgraded to AI_HYPOTHESIS because the claim's wording did not match it (`isClaimSupported`). Update the extraction prompt (new version `extract-2`) to restate the quote in the claim; compare with `npm run ai:tasks -- eval` | Medium | WS-AI | Open |
| M4-I4 | tech debt | Dev queue extraction waits inside the in-process runner (lost if the app restarts mid-wait); acceptable for development only | Low | WS-AI | Open |
| M4-I5 | deferred | Manual browser, keyboard-only and screen-reader pass of the findings, score and resolution screens against the real backend | Medium | Owner / WS-FE | Open |
| M4-I6 | process | CI does not run the live suites (M1-I1); the live-test server command is in `tests/acceptance/README.md` | Medium | Coordinator | Open |
| M4-I7 | security hygiene | `authenticated` still holds TRUNCATE, REFERENCES and TRIGGER on `organizations`, `memberships` and `icp_versions` (left over from M0/M1). Not reachable through the app API, but broader than needed. Fix: a small migration revoking them; needs the owner's yes | Low | WS-SEC / coordinator | Open |
| M4-I8 | bug (fixed in audit) | A reviewer-chosen "Name in your file" fact had no source yet counted as VERIFIED_SOURCE and citable (FR-PRV-2). Now USER_SUPPLIED (`effectiveLabel`), tested | High | Coordinator | Fixed 2026-11-25 |
| M4-I9 | bug (fixed in audit) | "1.2k employees" was read as 1; decimals were read as their integer part. Now k/K = thousands and decimals ignored, tested | High | Coordinator | Fixed 2026-11-25 |
| M4-I10 | bug (fixed in audit) | Industry and exclusion terms matched as substrings ("AI" matched "email"). Now whole-word, tested | Medium | Coordinator | Fixed 2026-11-25 |
| M4-I11 | design | Facts from a page flagged INJECTION_TEXT_DETECTED can still become verified and affect a score (flag only warns). Options: exclude or downgrade flagged pages once M4-I2 (false alarms) is tuned | Medium | WS-AI | Open |
| M4-I12 | quality | Model-supplied `published_on`, `field` and `signal_type` are trusted; the date is not checked against the page, `signal_type` is not checked against the snippet, `field` is free text so a variant spelling skips conflict detection; the date lookup takes the first date within 200 characters; undated facts never go stale | Medium | WS-AI | Open |
| M4-I13 | quality | Conflict detection compares numbers only: two pages naming different industries are not flagged; negations ("we do not work with gambling") match an exclusion | Medium | WS-AI / WS-BE | Open |
| M4-I14 | hardening | `claim` has no length limit when stored; duplicate facts count twice toward the 2 usable facts; a cancelled run can leave an old score pointing at replaced findings; findings and score are written in two steps; month-end rollover in the freshness cutoff (up to 3 days) | Low to Medium | WS-BE | Open (reported by the independent review, not yet reproduced) |
