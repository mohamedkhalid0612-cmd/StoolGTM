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
