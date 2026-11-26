-- WS-SEC M4c (2/2): defence in depth for server writes of icp_versions.profile, analysis and complete (CR-007, verified-only).
-- The service role bypasses RLS and CHECK constraints in the application are not enough for jsonb, so this trigger enforces:
--   * VERIFIED-ONLY: every profile item labelled VERIFIED_ON_SITE has a non-empty snippet (at most 300 characters) and source_url;
--     customer_type, when verified, the same; a label is only VERIFIED_ON_SITE or FROM_YOU (no AI label can exist);
--   * profile list sections hold at most the capped number of items (offering 10, the rest 6), every text at most 300 characters;
--   * profile and analysis are objects, at most 60000 characters of JSON (room for the caps, not for a page of text);
--   * complete = true requires at least one industry and one country in criteria (a draft may miss them; research reads complete only).
-- Reads through to_jsonb(new), so the function also compiles and runs before the WS-BE columns exist (absent = null = not checked).
-- Idempotent (create or replace, drop trigger if exists). SECURITY DEFINER with a fixed search_path (scan rule S9).

create or replace function private.m4c_check_icp_versions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_profile jsonb := v_row -> 'profile';
  v_analysis jsonb := v_row -> 'analysis';
  v_key text;
  v_cap int;
  v_item jsonb;
  v_ct jsonb;
begin
  if v_profile is not null and jsonb_typeof(v_profile) <> 'null' then
    if jsonb_typeof(v_profile) <> 'object' or length(v_profile::text) > 60000 then
      raise exception 'icp profile must be an object of at most 60000 characters' using errcode = '23514';
    end if;
    foreach v_key in array array['offering', 'pain_points', 'desired_outcomes', 'buying_triggers', 'decision_roles', 'objections', 'purchasing'] loop
      if v_profile ? v_key then
        v_cap := case when v_key = 'offering' then 10 else 6 end;
        if jsonb_typeof(v_profile -> v_key) <> 'array' or jsonb_array_length(v_profile -> v_key) > v_cap then
          raise exception 'icp profile section % must be a list of at most % items', v_key, v_cap using errcode = '23514';
        end if;
        for v_item in select * from jsonb_array_elements(v_profile -> v_key) loop
          if coalesce(v_item ->> 'label', '') not in ('VERIFIED_ON_SITE', 'FROM_YOU') then
            raise exception 'icp item label must be VERIFIED_ON_SITE or FROM_YOU' using errcode = '23514';
          end if;
          if length(coalesce(v_item ->> 'text', '')) not between 1 and 300 or length(coalesce(v_item ->> 'snippet', '')) > 300 then
            raise exception 'icp item text or quote too long' using errcode = '23514';
          end if;
          if v_item ->> 'label' = 'VERIFIED_ON_SITE' and (coalesce(v_item ->> 'snippet', '') = '' or coalesce(v_item ->> 'source_url', '') = '') then
            raise exception 'a verified icp item needs its quote and its page' using errcode = '23514';
          end if;
        end loop;
      end if;
    end loop;
    v_ct := v_profile -> 'customer_type';
    if v_ct is not null and jsonb_typeof(v_ct) = 'object' then
      if coalesce(v_ct ->> 'label', '') not in ('VERIFIED_ON_SITE', 'FROM_YOU') or length(coalesce(v_ct ->> 'snippet', '')) > 300 then
        raise exception 'icp customer type label or quote invalid' using errcode = '23514';
      end if;
      if v_ct ->> 'label' = 'VERIFIED_ON_SITE' and (coalesce(v_ct ->> 'snippet', '') = '' or coalesce(v_ct ->> 'source_url', '') = '') then
        raise exception 'a verified customer type needs its quote and its page' using errcode = '23514';
      end if;
    end if;
  end if;

  if v_analysis is not null and jsonb_typeof(v_analysis) <> 'null' then
    if jsonb_typeof(v_analysis) <> 'object' or length(v_analysis::text) > 60000 then
      raise exception 'icp analysis must be an object of at most 60000 characters' using errcode = '23514';
    end if;
  end if;

  if v_row ->> 'complete' = 'true' and (
    jsonb_typeof(new.criteria -> 'industries') is distinct from 'array' or jsonb_array_length(new.criteria -> 'industries') = 0
    or jsonb_typeof(new.criteria -> 'countries') is distinct from 'array' or jsonb_array_length(new.criteria -> 'countries') = 0
  ) then
    raise exception 'a complete icp needs at least one industry and one country' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.m4c_check_icp_versions() from public, anon, authenticated;

drop trigger if exists icp_versions_m4c_guard on public.icp_versions;
create trigger icp_versions_m4c_guard
  before insert on public.icp_versions
  for each row execute function private.m4c_check_icp_versions();
