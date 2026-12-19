-- LYA-GTM-v1 probability for the candidate's discovery run and ICP.
alter table public.discovery_candidates
  add column lya_qualification_score double precision
    check (lya_qualification_score >= 0 and lya_qualification_score <= 1);
