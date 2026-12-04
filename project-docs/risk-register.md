# Risk Register

> L = likelihood, I = impact (H/M/L). Product, compliance and adoption risks come from PRD v2.2 §10; AN-xx are the anomalies found in the planning audit. Reviewed at every milestone Green Gate.

## Execution and planning risks

| ID | Risk | L | I | Mitigation | Owner | Status |
|----|------|---|---|------------|-------|--------|
| AN-01 | No git repository or remote | H | H | Owner creates the GitHub repo (P-02) | Owner | Open |
| AN-02 | No UI design prompt | H | H | Hard gate before M1 | Owner | Open |
| AN-04 | No accounts or keys | H | M | Mocks in all tests; real tests marked BLOCKED | Owner | Open |
| AN-05 | Schedule: ~6 working days for M0–M7 | H | M | Strict order; cut P1/P2; M6–M7 stretch (D-13) | Coordinator | Open |
| AN-06 | Founder decisions unsigned | M | M | Build provisionally; change requests if they change | Owner | Open |
| RK22 | Intern capacity | H | M | Parallel workstreams; small PRs | Coordinator | Open |
| EX-01 | Merge conflicts across five sessions | M | M | Folder ownership, contracts-first, single lockfile owner (`coordination.md`) | Coordinator | Open |
| EX-02 | Sessions build from superseded documents | M | M | Source-of-truth order in `README.md`; briefs name PRD v2.2 | Coordinator | Open |

## Technical risks

| ID | Risk | L | I | Mitigation | Owner | Status |
|----|------|---|---|------------|-------|--------|
| AN-07 | Edge Function time limit too short for one company's research | M | H | Spike SP-01; one company per run; fallback CR | WS-AI | Open |
| AN-08 | Claude SDK or Firecrawl calls fail in Deno | M | H | Spike SP-02; fallback CR | WS-AI | Open |
| AN-10 | Email rule differs between Zod and Postgres | M | M | One canonical regex (P-09); spike SP-04 | Coordinator | Open |
| RK03 | Cross-organization data leak | M | H | Code filters + RLS + 404 tests (AC30–AC31) | WS-SEC | Open |
| RK04 | Prompt injection makes the agent act | M | H | No tools; data block; flags; validator; human review | WS-AI + WS-SEC | Open |
| RK05 | AI states a guess as fact | M | H | Snippet-in-page check; validator; human review | WS-BE + WS-AI | Open |
| RK06 | Research overloads or misuses sites | L | M | robots.txt, ≤10 pages, 1 req/s, own domain, basic proxy | WS-AI | Open |
| RK09 | Duplicates slip through | M | L | Domain + company-number keys; `POSSIBLE_DUPLICATE` | WS-BE | Open |
| RK10 | Stale or conflicting facts used | M | M | `STALE` not citable; `CONFLICTING` → UNKNOWN | WS-BE | Open |
| RK11 | Costs run away | M | M | Caps, warnings, cancellation, caching | WS-BE | Open |
| RK17 | Queue or pg_cron behaviour differs from expectations | M | M | Spike SP-03 | WS-AI | Open |
| RK18 | Hugging Face Space downtime | M | L | Jobs independent of the Space | Coordinator | Open |
| RK28 | Edge Function 2 s CPU limit exceeded by heavy page parsing | M | M | One company per run; Firecrawl markdown (no HTML parsing); keep checks linear; measure CPU in M3 | WS-AI | Open |
| RK19 | Firecrawl configuration drifts to stealth/auto proxy | L | H | Single wrapper; CI scan; guardrail metric = 0 | WS-SEC | Open |

## Product, adoption and compliance risks

| ID | Risk | L | I | Mitigation | Owner | Status |
|----|------|---|---|------------|-------|--------|
| AN-03 | UI reference pulls toward out-of-scope features | M | H | Style only (P-01); FE brief lists PRD §5.6 guardrails | WS-FE | Open |
| RK01 | Sending enabled without sign-off | L | H | P1 behind F1, off by default; CI asserts no send route | WS-SEC | Open |
| RK02 | Message reaches someone who opted out | L | H | Suppression before research; voiding on new suppression | WS-BE | Open |
| RK07 | Personal data without lawful basis | M | H | Company-level research; role contacts; holds; LIA before launch | Owner + legal | Open |
| RK08 | German consent rule broken | M | H | Consent gate before approval (F5) | WS-BE + WS-FE | Open |
| RK12 | Reviewers rubber-stamp | M | M | Sentence-beside-source view; no bulk approve | WS-FE | Open |
| RK20 | Agencies don't value evidence enough | M | H | Interviews (D-05); pilot retention | Owner | Open |
| RK23 | Approval feels like friction | M | H | Fast approval view, keyboard shortcuts | WS-FE | Open |
| RK25 | Users want automated LinkedIn | M | M | Explain account risk; fast copy | Owner | Open |
| RK27 | Third-party processor terms not reviewed | M | M | Processor register before pilot | WS-SEC | Open |
| RK31 | Lead discovery source (D-15) is unsuitable: terms of use, cost, personal data or thin results (CR-006) | M | H | Company-level data only; provider terms checked before the real provider; mock-backed build first; client confirms the shortlist; daily cap | Coordinator / Owner | Open |
| RK29 | Offer guarantees create liability or deceive (CR-007) | M | H | Guarantee checks in code, every risk reversal marked "requires business approval", no invented numbers or prices, conditions required | Coordinator / WS-SEC | Open |
| RK30 | M4c and M4d are large and delay M4b to M7 (CR-007) | H | M | Staged delivery with a gate after each stage; re-baseline D-18 | Coordinator | Open |
| RK32 | A model estimate (Laya, CR-009; LYA-GTM-v1, CR-011) is read as a verified fact, or its service blocks discovery (single-threaded, 8 s client timeout, over-confident per its model card) | M | H | Labelled "model estimate", display-only, never filters or removes (CR-009); failure shows no estimate; no integration before CR-011 is approved; shadow mode first | Coordinator / WS-AI | Open |
