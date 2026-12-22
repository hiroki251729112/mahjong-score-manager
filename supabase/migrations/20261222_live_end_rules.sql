-- Realtime rules and early finish. Safe to run even if the previous migration
-- has already been applied. Existing game records and rules are preserved.
begin;

alter table public.matches add column if not exists live_rules jsonb;

create table if not exists public.game_live_records (
  game_id bigint primary key references public.games(id) on delete cascade,
  user_id uuid not null,
  submission_id uuid not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  unique (user_id, submission_id)
);

alter table public.game_live_records enable row level security;
revoke all on public.game_live_records from public, anon, authenticated;
grant select, insert on public.game_live_records to authenticated;

drop policy if exists live_records_select_own on public.game_live_records;
create policy live_records_select_own on public.game_live_records
  for select to authenticated using (
    user_id = (select auth.uid()) and exists (
      select 1 from public.games g join public.matches m on m.id = g.match_id
      where g.id = game_live_records.game_id and m.user_id = (select auth.uid())
    )
  );

drop policy if exists live_records_insert_own on public.game_live_records;
create policy live_records_insert_own on public.game_live_records
  for insert to authenticated with check (
    user_id = (select auth.uid()) and exists (
      select 1 from public.games g join public.matches m on m.id = g.match_id
      where g.id = game_live_records.game_id and m.user_id = (select auth.uid())
    )
  );

-- SECURITY INVOKER: uses the signed-in user's existing table permissions/RLS.
-- A single transaction creates all three records, or none of them.
create or replace function public.save_live_game(
  p_match_id bigint, p_submission_id uuid, p_payload jsonb
) returns bigint
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_match public.matches%rowtype;
  v_existing public.game_live_records%rowtype;
  v_game_id public.games.id%type;
  v_game_number public.games.game_number%type;
  v_count integer;
  v_members bigint[];
  v_result_members bigint[];
  v_order bigint[];
  v_row jsonb;
  v_member bigint;
  v_points numeric;
  v_sum numeric := 0;
  v_final_sum numeric;
begin
  if v_user is null or p_match_id is null or p_match_id <= 0 or p_submission_id is null then
    raise exception 'ログイン情報または対戦IDが不正です';
  end if;
  -- Serialize retries and concurrent realtime saves within the same match.
  perform pg_catalog.pg_advisory_xact_lock(p_match_id);
  select * into v_match from public.matches where id = p_match_id and user_id = v_user;
  if not found then raise exception '対戦が見つかりません'; end if;

  select * into v_existing from public.game_live_records
    where user_id = v_user and submission_id = p_submission_id;
  if found then
    if v_existing.payload is distinct from p_payload or not exists (
      select 1 from public.games where id = v_existing.game_id and match_id = p_match_id
    ) then raise exception '保存IDが別の記録に使用されています'; end if;
    return v_existing.game_id;
  end if;

  if p_payload is null or jsonb_typeof(p_payload) is distinct from 'object'
    or pg_column_size(p_payload) > 2000000
    or p_payload->>'version' is distinct from '1'
    or jsonb_typeof(p_payload->'results') is distinct from 'array'
    or jsonb_typeof(p_payload->'rounds') is distinct from 'array'
    or jsonb_typeof(p_payload->'finalPoints') is distinct from 'object'
    or jsonb_typeof(p_payload->'draft'->'order') is distinct from 'array'
    or jsonb_typeof(p_payload->'draft'->'history') is distinct from 'array'
  then raise exception '保存データの形式が不正です'; end if;

  v_count := v_match.player_count::integer;
  if v_count is null or v_count not in (3, 4)
    or jsonb_array_length(p_payload->'results') <> v_count
    or jsonb_array_length(p_payload->'draft'->'order') <> v_count
    or (jsonb_array_length(p_payload->'rounds') = 0 and p_payload->>'finishMode' is distinct from 'manual')
    or (p_payload->'settings'->>'player_count')::integer is distinct from v_count
    or (p_payload->'draft'->>'startPoint')::numeric is distinct from v_match.start_point::numeric
    or (p_payload->'settings'->>'start_point')::numeric is distinct from v_match.start_point::numeric
    or (p_payload->'settings'->>'return_point')::numeric is distinct from v_match.return_point::numeric
    or p_payload->'settings'->>'uma' is distinct from v_match.uma::text
    or p_payload->'settings'->>'split_uma' is distinct from v_match.split_uma::text
    or p_payload->'settings'->>'bankruptcy' is distinct from v_match.bankruptcy::text
    or p_payload->'settings'->>'tip' is distinct from v_match.tip::text
  then raise exception '対戦設定が変わったか、記録が不正です'; end if;
  select array_agg(mp.member_id::bigint order by mp.member_id) into v_members
    from public.match_players mp join public.members m on m.id = mp.member_id
    where mp.match_id = p_match_id and m.user_id = v_user;
  select array_agg((r->>'memberId')::bigint order by (r->>'memberId')::bigint) into v_result_members
    from jsonb_array_elements(p_payload->'results') r;
  select array_agg(o::bigint order by o::bigint) into v_order
    from jsonb_array_elements_text(p_payload->'draft'->'order') o;
  if cardinality(v_members) is distinct from v_count
    or v_members is distinct from v_result_members or v_members is distinct from v_order
  then raise exception '参加メンバーが一致しません'; end if;

  for v_row in select value from jsonb_array_elements(p_payload->'results') loop
    v_member := (v_row->>'memberId')::bigint;
    v_points := (p_payload->'finalPoints'->>v_member::text)::numeric;
    if v_points is null or v_points <> trunc(v_points)
      or abs(v_points) > 1000000000
      or (v_row->>'rawScore')::numeric is distinct from
        (case when v_match.bankruptcy::text = 'なし' then greatest(0, v_points) else v_points end)
      or (v_row->>'rank')::integer is null or (v_row->>'rank')::integer not between 1 and v_count
      or (v_row->>'basePoint')::numeric is null or (v_row->>'umaPoint')::numeric is null
      or (v_row->>'finalScore')::numeric is null
      or (v_row->>'chip')::numeric is null or abs((v_row->>'chip')::numeric) > 1000000
      or (v_row->>'chip')::numeric <> trunc((v_row->>'chip')::numeric)
      or (v_match.tip::text = 'なし' and (v_row->>'chip')::numeric <> 0)
    then raise exception '保存する持ち点・順位・チップが不正です'; end if;
    v_sum := v_sum + v_points;
  end loop;
  select sum((r->>'finalScore')::numeric) into v_final_sum from jsonb_array_elements(p_payload->'results') r;
  if v_sum <> v_match.start_point::numeric * v_count or v_final_sum is null or abs(v_final_sum) > 0.000001
    then raise exception '点数合計が一致しません'; end if;

  select coalesce(max(game_number), 0) + 1 into v_game_number from public.games where match_id = p_match_id;
  insert into public.games (match_id, game_number) values (p_match_id, v_game_number) returning id into v_game_id;

  insert into public.game_results (game_id, member_id, rank, raw_score, base_point, uma_point, final_score, chip)
    select v_game_id, (r->>'memberId')::bigint, (r->>'rank')::integer,
      (r->>'rawScore')::numeric, (r->>'basePoint')::numeric, (r->>'umaPoint')::numeric,
      (r->>'finalScore')::numeric, (r->>'chip')::integer
    from jsonb_array_elements(p_payload->'results') r;

  insert into public.game_live_records (game_id, user_id, submission_id, payload)
    values (v_game_id, v_user, p_submission_id, p_payload);
  return v_game_id;
end;
$$;

revoke all on function public.save_live_game(bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_live_game(bigint, uuid, jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
