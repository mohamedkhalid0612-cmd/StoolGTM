-- WS-SEC CR-008 (2/2): guard triggers on company_mentions and company_social_links, defence in depth for server writes (CR-008 Phase 1, kickoff decisions 4, 5, 7).
-- The service role bypasses RLS and application code can have a bug, so the database refuses what must never be stored, whoever writes:
--   both tables: a source url (source_url / url) that is not empty, is http(s), has no spaces or control characters and is at most 2000 long;
--                NO personal profile or post by a person: linkedin.com /in/ /pub/ /posts/ /feed/ /pulse/ /groups/, x.com and twitter.com
--                /<handle>/status/, instagram /p/ /reel/ /reels/ /stories/ /tv/, facebook /people/ /groups/ and /profile.php,
--                youtube /watch /shorts/ /user/ and every youtu.be link. The check sees the host (userinfo and trailing dot removed) and the path
--                (percent-encoded ASCII decoded, slashes collapsed) so the usual tricks (uppercase, %69n, //in/, a user@host prefix) do not get past;
--                a social platform label needs a url on that platform's host, and NEWS or WEB needs a url that is not on a social host;
--                organization, company and run agree (the run belongs to that company); a run keeps at most 12 mentions and 20 social links, no repeated url;
--                the row is INSERT-ONLY: any UPDATE that changes any column is refused (source_url, url, run_id and every other field).
--   mentions:    platform in the contract enum, title and snippet at most 300 characters (MENTION_SNIPPET_MAX, safety-scan S13 family).
--   links:       platform one of the five social platforms, found_on an http(s) page of at most 2000 characters.
-- NOT checked here (code only): that the text names the company, the directory and news lists, the dedupe by normalised url, the 3-searches budget.
-- Reads through to_jsonb(new) and to_jsonb(old), so it compiles and runs whatever the BE column set is (an absent column is null).
-- If the BE tables are missing the functions are still created and the triggers are attached later by re-running this file
-- (idempotent: create or replace, drop trigger if exists). SECURITY DEFINER with a fixed search_path (scan rule S9).
-- ASSUMPTION (coordinator): company_mentions (id, org_id, company_id, run_id, platform, source_url, title, snippet, retrieved_at),
-- company_social_links (id, org_id, company_id, run_id, platform, url, found_on); run_id refers to research_runs.

create or replace function private.cr008_url_problem(p_url text, p_platform text)
returns text
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_u text;
  v_host text;
  v_path text;
  v_hex text;
  v_i int := 0;
  v_social text;
begin
  if p_url is null or length(btrim(p_url)) = 0 then
    return 'the url is empty';
  end if;
  if length(p_url) > 2000 then
    return 'the url is longer than 2000 characters';
  end if;
  v_u := lower(p_url);
  if v_u !~ '^https?://[^[:space:][:cntrl:]]+$' then
    return 'the url must be http or https without spaces';
  end if;
  v_host := rtrim(coalesce(substring(v_u from '^https?://(?:[^/?#@]*@)?([^/?#:@]+)'), ''), '.');
  if v_host = '' then
    return 'the url has no host';
  end if;
  v_path := coalesce(substring(v_u from '^https?://[^/?#]*(/[^?#]*)'), '/');
  -- decode percent-encoded ASCII (%20 to %7f) so "%69n" cannot hide "in"; capped, the cap is far above any real url
  while v_i < 40 and v_path ~ '%[2-7][0-9a-f]' loop
    v_hex := substring(v_path from '%([2-7][0-9a-f])');
    v_path := replace(v_path, '%' || v_hex, chr(('x' || v_hex)::bit(8)::int));
    v_i := v_i + 1;
  end loop;
  v_path := regexp_replace(replace(v_path, '\', '/'), '/{2,}', '/', 'g');

  v_social := case
    when v_host ~ '(^|\.)linkedin\.com$' then 'LINKEDIN'
    when v_host ~ '(^|\.)instagram\.com$' then 'INSTAGRAM'
    when v_host ~ '(^|\.)(x|twitter)\.com$' then 'X'
    when v_host ~ '(^|\.)facebook\.com$' then 'FACEBOOK'
    when v_host ~ '(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$' then 'YOUTUBE'
    else null
  end;

  if p_platform in ('LINKEDIN', 'INSTAGRAM', 'X', 'FACEBOOK', 'YOUTUBE') then
    if v_social is distinct from p_platform then
      return 'the url is not on the host of its platform';
    end if;
  elsif v_social is not null then
    return 'a social page needs a social platform label';
  end if;

  if v_social = 'LINKEDIN' and v_path ~ '^/(in|pub|posts|feed|pulse|groups)(/|$)' then
    return 'a personal profile or post is never stored';
  elsif v_social = 'X' and (v_path ~ '^/[^/]+/status(es)?(/|$)' or v_path ~ '^/i/') then
    return 'a personal profile or post is never stored';
  elsif v_social = 'INSTAGRAM' and (v_path ~ '^/(p|reel|reels|stories|tv)(/|$)' or v_path ~ '^/[^/]+/(p|reel|reels|tv)(/|$)') then
    return 'a personal profile or post is never stored';
  elsif v_social = 'FACEBOOK' and (v_path ~ '^/(people|groups)(/|$)' or v_path ~ '^/profile\.php') then
    return 'a personal profile or post is never stored';
  elsif v_social = 'YOUTUBE' and (v_host ~ '(^|\.)youtu\.be$' or v_path ~ '^/(watch|shorts|user)(/|$)') then
    return 'a personal profile or post is never stored';
  end if;
  return null;
end;
$$;

revoke all on function private.cr008_url_problem(text, text) from public, anon, authenticated;

create or replace function private.cr008_check_company_mentions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_problem text;
  v_company_org text;
  v_run jsonb;
begin
  if tg_op = 'UPDATE' then
    if v_row is distinct from to_jsonb(old) then
      raise exception 'a mention is insert-only: it cannot be changed' using errcode = '23514';
    end if;
    return new;
  end if;
  if v_row ->> 'platform' is null or v_row ->> 'platform' not in ('LINKEDIN', 'INSTAGRAM', 'X', 'FACEBOOK', 'YOUTUBE', 'NEWS', 'WEB') then
    raise exception 'a mention platform must be LINKEDIN, INSTAGRAM, X, FACEBOOK, YOUTUBE, NEWS or WEB' using errcode = '23514';
  end if;
  v_problem := private.cr008_url_problem(v_row ->> 'source_url', v_row ->> 'platform');
  if v_problem is not null then
    raise exception 'mention source_url refused: %', v_problem using errcode = '23514';
  end if;
  if v_row ->> 'snippet' is null or length(v_row ->> 'snippet') > 300 then
    raise exception 'a mention snippet is at most 300 characters' using errcode = '23514';
  end if;
  if v_row ->> 'title' is null or length(v_row ->> 'title') > 300 then
    raise exception 'a mention title is at most 300 characters' using errcode = '23514';
  end if;

  select to_jsonb(c) ->> 'org_id' into v_company_org from public.companies c where c.id::text = v_row ->> 'company_id';
  if v_company_org is null or v_company_org is distinct from v_row ->> 'org_id' then
    raise exception 'a mention must carry the organization of its company' using errcode = '23514';
  end if;
  select to_jsonb(r) into v_run from public.research_runs r where r.id::text = v_row ->> 'run_id';
  if v_run is null or v_run ->> 'org_id' is distinct from v_row ->> 'org_id' or v_run ->> 'company_id' is distinct from v_row ->> 'company_id' then
    raise exception 'a mention must belong to a research run of the same company' using errcode = '23514';
  end if;
  if (select count(*) from public.company_mentions m where m.run_id::text = v_row ->> 'run_id') >= 12 then
    raise exception 'a run keeps at most 12 mentions' using errcode = '23514';
  end if;
  if exists (select 1 from public.company_mentions m where m.run_id::text = v_row ->> 'run_id' and m.source_url = v_row ->> 'source_url') then
    raise exception 'a run does not store the same url twice' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.cr008_check_company_mentions() from public, anon, authenticated;

create or replace function private.cr008_check_company_social_links()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_problem text;
  v_company_org text;
  v_run jsonb;
begin
  if tg_op = 'UPDATE' then
    if v_row is distinct from to_jsonb(old) then
      raise exception 'a social link is insert-only: it cannot be changed' using errcode = '23514';
    end if;
    return new;
  end if;
  if v_row ->> 'platform' is null or v_row ->> 'platform' not in ('LINKEDIN', 'INSTAGRAM', 'X', 'FACEBOOK', 'YOUTUBE') then
    raise exception 'a social link platform must be LINKEDIN, INSTAGRAM, X, FACEBOOK or YOUTUBE' using errcode = '23514';
  end if;
  v_problem := private.cr008_url_problem(v_row ->> 'url', v_row ->> 'platform');
  if v_problem is not null then
    raise exception 'social link url refused: %', v_problem using errcode = '23514';
  end if;
  if v_row ->> 'found_on' is null or length(btrim(v_row ->> 'found_on')) = 0 or length(v_row ->> 'found_on') > 2000
     or lower(v_row ->> 'found_on') !~ '^https?://[^[:space:][:cntrl:]]+$' then
    raise exception 'a social link needs found_on, an http(s) page of the company website' using errcode = '23514';
  end if;

  select to_jsonb(c) ->> 'org_id' into v_company_org from public.companies c where c.id::text = v_row ->> 'company_id';
  if v_company_org is null or v_company_org is distinct from v_row ->> 'org_id' then
    raise exception 'a social link must carry the organization of its company' using errcode = '23514';
  end if;
  select to_jsonb(r) into v_run from public.research_runs r where r.id::text = v_row ->> 'run_id';
  if v_run is null or v_run ->> 'org_id' is distinct from v_row ->> 'org_id' or v_run ->> 'company_id' is distinct from v_row ->> 'company_id' then
    raise exception 'a social link must belong to a research run of the same company' using errcode = '23514';
  end if;
  if (select count(*) from public.company_social_links l where l.run_id::text = v_row ->> 'run_id') >= 20 then
    raise exception 'a run keeps at most 20 social links' using errcode = '23514';
  end if;
  if exists (select 1 from public.company_social_links l where l.run_id::text = v_row ->> 'run_id' and l.url = v_row ->> 'url') then
    raise exception 'a run does not store the same link twice' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.cr008_check_company_social_links() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.company_mentions') is not null then
    drop trigger if exists company_mentions_cr008_guard on public.company_mentions;
    create trigger company_mentions_cr008_guard
      before insert or update on public.company_mentions
      for each row execute function private.cr008_check_company_mentions();
  end if;
  if to_regclass('public.company_social_links') is not null then
    drop trigger if exists company_social_links_cr008_guard on public.company_social_links;
    create trigger company_social_links_cr008_guard
      before insert or update on public.company_social_links
      for each row execute function private.cr008_check_company_social_links();
  end if;
end
$$;
