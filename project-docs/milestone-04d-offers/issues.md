# M4d: Offers and selection: Issues

| ID | Type | Description | Severity | Owner | Status |
|----|------|-------------|----------|-------|--------|
| — | — | No issues recorded yet | — | — | — |
| M4d-I1 | limit | The guarantee guard is a text guard: English only, cannot recognise every possible phrasing (three reviews each found new bypasses, all fixed). Mitigation: every offer is a labelled AI draft, every guarantee is marked as needing business approval, the database refuses a no-brainer without the approval flag, label and conditions | Medium | Coordinator | Open (by design; revisit if the paid API is used) |
| M4d-I2 | quality | Offers are only as specific as the ICP: a thin ICP (one customer problem, no prices) gives offers with a long fill-in checklist. Adding detail under Tell us more improves them | Low | Owner | Open |
| M4d-I3 | test quality | The offers page has helper-level tests only (no rendering tests); no manual keyboard or screen-reader pass; the `OffersWorking` status region is mounted already filled | Medium | WS-FE | Open |
| M4d-I4 | process | A network outage made six security live files fail with fetch errors and left four test organizations; removed by id. Live runs should check connectivity first and the harness cleanup should retry | Low | Coordinator | Open |
| M4d-I5 | fixed in audit | Three reviews: guard bypasses and false rejections, the silent loss of a selection, the lost keep list, stale queue answers, the compare view, resume after reload, a scan of a missing folder, docs wording (see the validation report) | High | Coordinator | Fixed 2026-11-27 |
