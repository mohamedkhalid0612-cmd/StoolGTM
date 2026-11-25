-- WS-SEC M4 (1/3): RLS for the evidence tables. NFR-SEC-1/2/3, FR-PRV, FR-SCR, FR-RES-7, AC31-style isolation.
-- Source of truth for who writes what: the header of lib/contracts/evidence.ts (lesson ERR-CO-025).
--   Users READ findings and scores of their own organization (every role).
--   ALL writes are server side with the service role, organization id taken from the verified session or the claimed run:
--     the executor saves findings and the score; the conflict resolution route (admin or reviewer, role checked in code)
--     marks the chosen finding CHOSEN, the other REJECTED and saves the new score. The database therefore needs NO
--     user write grant and NO insert, update or delete policy: with RLS on and no policy a user session cannot write.
--   anon gets nothing (no policy for it, no privilege in migration 2/3).
-- findings already has its select policy from sec M3 (findings_select_own_org); it is restated here so a reader of the M4
-- files sees the final position, and it covers the new `resolution` column automatically (policies are row based).
-- Rules: "to authenticated" only; every row test scoped by private.current_org_id(). Idempotent (drop, then create).

-- ---------- findings: members read; the server writes ----------
drop policy if exists findings_select_own_org on public.findings;
create policy findings_select_own_org on public.findings
  for select to authenticated
  using (org_id = (select private.current_org_id()));

-- ---------- scores: members read; the server writes ----------
drop policy if exists scores_select_own_org on public.scores;
create policy scores_select_own_org on public.scores
  for select to authenticated
  using (org_id = (select private.current_org_id()));
