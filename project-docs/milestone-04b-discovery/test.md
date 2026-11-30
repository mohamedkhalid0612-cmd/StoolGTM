# M4b: Test plan

Acceptance cases AC38 to AC45 are defined in `../m4b-kickoff.md`. Live suites run on a production build with `STOOL_ALLOW_DEV_PROVIDERS=1 AI_PROVIDER=mock DISCOVERY_PROVIDER=mock RUN_DISPATCHER=inprocess`, Node 22, one file at a time. Unit tests sit next to the code (`lib/research/discovery/**`, `lib/domain/discovery.ts`, `lib/server/discovery-*.test.ts`). No test calls a real search provider.

| Level | Covers |
|-------|--------|
| Unit | query building, company-only filter (every list entry), provenance and drop reasons, fit and ranking, 25 cap, injection text, Firecrawl request builder (basic proxy, snippets only), provider error mapping |
| API | start, cap, gate, remove, confirm through the gates, idempotent confirm, stale rule, cross-organization 404, roles |
| Database | RLS, grants, guard trigger |
| Live | AC38 to AC45 |
