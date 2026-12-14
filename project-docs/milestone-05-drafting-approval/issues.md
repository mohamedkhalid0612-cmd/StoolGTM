# M5: Drafting & Human Approval: Issues

> Opened 2026-12-14 at the start of the M5 Green Gate. Status is updated as each one is closed with real output.

| ID | Type (bug / tech debt / deferred / risk) | Description | Severity | Owner | Status | Link |
|----|------------------------------------------|-------------|----------|-------|--------|------|
| M5-I1 | gate | The live route-level suites have never run: 18 `M5-ACnn` files (158 cases) and 10 cases in AC09, AC10, AC27 and AC30 wait for `M5_READY=1`. Every M5 row in `requirements-traceability.md` and every case in `test.md` still says NOT RUN. Offline they pass (4,780 unit tests on 2026-12-14). | HIGH (blocks the gate) | Coordinator | Open | `tests/acceptance/README.md`, "Milestone 5 suites" |
| M5-I2 | tech debt | The draft prompt `draft-v2` (P-43), `draft-v3` with "Write again" (P-44) and the "Replaced" label are in the working tree of local `main` but not committed. The gate must cite one commit. | MEDIUM | Coordinator | Open, needs the owner's yes to commit | P-43, P-44, ERR-FE-M5-005 |
| M5-I3 | gate | Two exit criteria have no measurement yet: median review under 3 minutes (a usability check by a person) and approval view load under 2 s (NFR-PERF-3; no test file exists, unlike NFR-PERF-1 and NFR-PERF-2). | MEDIUM | Coordinator, owner | Open | `milestone.md` exit criteria |
| M5-I4 | risk | The only real-writing evidence is two real companies in the development app (4 drafts, 5 reader scorings), and in development the same AI (Claude Code) wrote the drafts and rated them, so the ratings are not independent. The paid draft path has never run (M4-I1 carried: no key). | MEDIUM | Owner | Open, carried | `docs/engineering/day-08-scoring-and-approvals.md`, section 9 |
| M5-I5 | deferred | The `write-draft` Edge Function named in the PRD is not deployed. Drafting runs in the Next.js server behind `DraftSeam`; deploying is M7. | LOW | Coordinator | Deferred to M7 | `m5-kickoff.md`, "Not in M5" |
| M5-I6 | tech debt | For a site that blocks automated reading, the score answer says "This company has not been researched yet", although a run happened (the run message is the accurate one). Found in the Day 8 batch (case P7). | LOW | Backend | Open | `docs/engineering/day-08-scoring-and-approvals.md`, section 12 |
