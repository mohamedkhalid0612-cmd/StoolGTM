-- Readable with the shortlist. Only the service role may write candidate rows.
alter table public.discovery_candidates
  add column lya_evidence_comparison jsonb
  check (
    lya_evidence_comparison is null
    or (
      jsonb_typeof(lya_evidence_comparison) = 'object'
      and lya_evidence_comparison ?& array['score', 'pages', 'excerpts', 'blocked']
      and jsonb_typeof(lya_evidence_comparison -> 'blocked') = 'boolean'
      and lya_evidence_comparison @? '$.pages ? (@ == 0 || @ == 1 || @ == 2)'
      and lya_evidence_comparison @? '$.excerpts ? (@ == 0 || @ == 1 || @ == 2 || @ == 3 || @ == 4)'
      and (
        lya_evidence_comparison -> 'score' = 'null'::jsonb
        or (
          lya_evidence_comparison @? '$.score ? (@ >= 0 && @ <= 1)'
          and lya_evidence_comparison @? '$.pages ? (@ >= 1)'
          and lya_evidence_comparison @? '$.excerpts ? (@ >= 1)'
          and lya_evidence_comparison -> 'blocked' = 'false'::jsonb
        )
      )
    )
  );
