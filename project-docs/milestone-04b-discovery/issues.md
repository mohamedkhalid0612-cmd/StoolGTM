# M4b: Issues

| ID | Type | Description | Severity | Owner | Status |
|----|------|-------------|----------|-------|--------|
| M4b-I1 | decision | The real Firecrawl search provider needs the owner's yes after the terms and cost report (kickoff decision 4) | Medium | Owner | Open |
| M4b-I2 | limit | Remaining items of the audit: a burst of simultaneous "Find companies" requests can write extra run-started events (the cap itself holds); the rollback delete in `finishDiscoveryRun` cannot run (delete is revoked, by design); an older shortlist of the same ICP and offer stays confirmable after a newer run exists (duplicates are stopped by the gates) | Low | WS-BE | Open |
| M4b-I3 | quality | Discovery sees only search snippets: thin text gives thin quotes and weak fit; the client's confirmation is the safety net | Medium | Owner | Open (by design) |
| M4b-I4 | test quality | The Discover page has helper-level tests only, was not seen on screen, and has no keyboard or screen-reader pass | Medium | WS-FE | Open |
| M4b-I5 | fixed in audit | Two reviews and the live tests: dropped 4th query, country versions of blocked sites, own website on the shortlist, confirm race and resume, empty state, database guard 2, many matching fixes (see the validation report) | High | Coordinator | Fixed 2026-11-30 |
