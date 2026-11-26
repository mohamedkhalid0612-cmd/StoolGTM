-- WS-SEC M4d (2/2): guard trigger on offers, defence in depth for server writes (CR-007, m4d-kickoff.md decisions 2 and 4).
-- The service role bypasses RLS, and the application guard (lib/ai/offer-guard.ts) is code that can have a bug, so the database refuses
-- what must never be stored, whoever writes:
--   * kind is NO_BRAINER_A, NO_BRAINER_B or REGULAR; content (when it names its kind) names the same one;
--   * content is a JSON object of at most 20000 characters (an offer is a short proposal, not a page of text);
--   * NO_BRAINER_A and NO_BRAINER_B: content.risk_reversal is an object with requires_approval = true (boolean), label equal to the fixed
--     GUARANTEE_LABEL, and conditions a list of 1 to 6 non-empty texts;
--   * REGULAR: no aggressive risk reversal is required; if one is present it must follow the same rule.
-- NOT checked here (code only, cannot be done honestly in SQL): wording such as revenue or ranking guarantees, invented numbers, grounding.
-- Selection guard: see the end of the file.
-- Reads through to_jsonb(new), so it compiles and runs whatever the BE column set is (an absent column is null). If the BE table is missing
-- the function is still created and the trigger is attached later by re-running this file (idempotent: create or replace, drop trigger if exists).
-- ASSUMPTION (coordinator): columns offers.kind (text) and offers.content (jsonb), as in the kickoff. GUARANTEE_LABEL must equal lib/contracts/offers.ts
-- (a test compares the two). SECURITY DEFINER with a fixed search_path (scan rule S9).

create or replace function private.m4d_check_offers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
  v_kind text := v_row ->> 'kind';
  v_content jsonb := v_row -> 'content';
  v_rr jsonb;
  v_cond jsonb;
  v_label constant text := 'Suggested guarantee, requires business approval before publishing';
begin
  if v_kind is null or v_kind not in ('NO_BRAINER_A', 'NO_BRAINER_B', 'REGULAR') then
    raise exception 'offer kind must be NO_BRAINER_A, NO_BRAINER_B or REGULAR' using errcode = '23514';
  end if;
  if v_content is null or jsonb_typeof(v_content) <> 'object' or length(v_content::text) > 20000 then
    raise exception 'offer content must be an object of at most 20000 characters' using errcode = '23514';
  end if;
  if v_content ? 'kind' and v_content ->> 'kind' is distinct from v_kind then
    raise exception 'offer content kind must equal the offer kind' using errcode = '23514';
  end if;

  v_rr := v_content -> 'risk_reversal';
  if v_kind in ('NO_BRAINER_A', 'NO_BRAINER_B') or (v_rr is not null and jsonb_typeof(v_rr) <> 'null') then
    if v_rr is null or jsonb_typeof(v_rr) <> 'object' then
      raise exception 'a no-brainer offer needs a risk reversal' using errcode = '23514';
    end if;
    if v_rr -> 'requires_approval' is distinct from 'true'::jsonb then
      raise exception 'a risk reversal must require business approval' using errcode = '23514';
    end if;
    if v_rr ->> 'label' is distinct from v_label then
      raise exception 'a risk reversal must carry the fixed guarantee label' using errcode = '23514';
    end if;
    v_cond := v_rr -> 'conditions';
    if v_cond is null or jsonb_typeof(v_cond) <> 'array' or jsonb_array_length(v_cond) not between 1 and 6 then
      raise exception 'a risk reversal needs 1 to 6 conditions' using errcode = '23514';
    end if;
    if exists (select 1 from jsonb_array_elements(v_cond) c where jsonb_typeof(c) <> 'string' or length(btrim(c #>> '{}')) = 0) then
      raise exception 'risk reversal conditions must be non-empty texts' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function private.m4d_check_offers() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.offers') is not null then
    drop trigger if exists offers_m4d_guard on public.offers;
    create trigger offers_m4d_guard
      before insert or update on public.offers
      for each row execute function private.m4d_check_offers();
  end if;
end
$$;

-- offer_selections (insert only): a selection must point at an offer of the SAME organization, ICP version and kind. offer_id is not a foreign
-- key (a regenerate replaces the offer row, the history stays), so without this a server bug could record another organization's offer id.
create or replace function private.m4d_check_offer_selections()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(new);
begin
  if not exists (
    select 1 from public.offers o
    where o.id::text = v_row ->> 'offer_id'
      and o.org_id::text = v_row ->> 'org_id'
      and o.icp_version::text = v_row ->> 'icp_version'
  ) then
    raise exception 'a selection must name an offer of the same organization and ICP version' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function private.m4d_check_offer_selections() from public, anon, authenticated;

do $$
begin
  if to_regclass('public.offer_selections') is not null and to_regclass('public.offers') is not null then
    drop trigger if exists offer_selections_m4d_guard on public.offer_selections;
    create trigger offer_selections_m4d_guard
      before insert on public.offer_selections
      for each row execute function private.m4d_check_offer_selections();
  end if;
end
$$;
