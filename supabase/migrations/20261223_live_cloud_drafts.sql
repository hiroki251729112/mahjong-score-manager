-- Cloud drafts: one in-progress hanchan per match. Keep empty revisions
-- (tombstones) so a stale device cannot re-create a completed/deleted draft.
-- Apply AFTER 20261222_live_end_rules.sql. Re-running preserves existing data.
begin;

create table if not exists public.match_live_drafts (
  match_id bigint primary key references public.matches(id) on delete cascade,
  user_id uuid not null,
  revision bigint not null check (revision > 0),
  draft_id uuid,
  draft jsonb,
  last_write_id uuid not null,
  updated_at timestamptz not null default now(),
  check ((draft_id is null and draft is null) or
         (draft_id is not null and draft is not null and jsonb_typeof(draft) = 'object'))
);

alter table public.match_live_drafts enable row level security;
revoke all on public.match_live_drafts from public, anon, authenticated;
grant select on public.match_live_drafts to authenticated;
drop policy if exists match_live_drafts_select_own on public.match_live_drafts;
create policy match_live_drafts_select_own on public.match_live_drafts
  for select to authenticated using (
    user_id = (select auth.uid()) and exists (
      select 1 from public.matches m
      where m.id = match_live_drafts.match_id and m.user_id = (select auth.uid())
    )
  );

-- Only these two functions can mutate the draft. They deliberately run as
-- their owner, with an empty search path and explicit authenticated ownership
-- checks. All compare-and-swap operations share the existing result save lock.
create or replace function public.write_live_draft(
  p_match_id bigint, p_expected_revision bigint, p_draft_id uuid,
  p_write_id uuid, p_draft jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_match public.matches%rowtype;
  v_old public.match_live_drafts%rowtype;
  v_new public.match_live_drafts%rowtype;
  v_members bigint[];
  v_order bigint[];
  v_revision bigint;
begin
  if v_user is null or p_match_id is null or p_match_id <= 0 or
     p_expected_revision is null or p_expected_revision < 0 or
     p_draft_id is null or p_write_id is null then
    raise exception '保存する下書きの情報が不正です';
  end if;
  -- A PostgREST JSON null and SQL NULL both mean intentional discard.
  if p_draft = 'null'::jsonb then p_draft := null; end if;
  perform pg_catalog.pg_advisory_xact_lock(p_match_id);
  select * into v_match from public.matches where id = p_match_id and user_id = v_user;
  if not found then raise exception '対戦が見つかりません'; end if;
  select * into v_old from public.match_live_drafts where match_id = p_match_id;
  if found and v_old.user_id is distinct from v_user then
    raise exception '対戦の所有者が一致しません';
  end if;
  v_revision := coalesce(v_old.revision, 0);

  -- Idempotent retry after a network interruption. Do not accept a retry
  -- after a different device has already written a newer revision.
  if v_old.last_write_id = p_write_id and v_revision = p_expected_revision + 1 and
     v_old.draft is not distinct from p_draft and
     (v_old.draft_id = p_draft_id or (p_draft is null and v_old.draft_id is null)) then
    return pg_catalog.to_jsonb(v_old);
  end if;
  if v_revision <> p_expected_revision or
     (v_old.draft_id is not null and v_old.draft_id <> p_draft_id) or
     (v_old.draft_id is null and p_draft is null) then
    raise exception using errcode = '40001', message = '別の端末で下書きが更新されました';
  end if;
  if exists (select 1 from public.game_live_records r
             where r.user_id = v_user and r.submission_id = p_draft_id) then
    raise exception using errcode = '40001', message = 'この対局はすでに成績登録されています';
  end if;

  if p_draft is not null then
    if pg_catalog.jsonb_typeof(p_draft) is distinct from 'object' or
       pg_catalog.pg_column_size(p_draft) > 1000000 or
       p_draft->>'version' is distinct from '2' or
       pg_catalog.jsonb_typeof(p_draft->'order') is distinct from 'array' or
       pg_catalog.jsonb_typeof(p_draft->'history') is distinct from 'array' or
       pg_catalog.jsonb_typeof(p_draft->'redoHistory') is distinct from 'array' or
       pg_catalog.jsonb_typeof(p_draft->'rules') is distinct from 'object' or
       (p_draft->>'startPoint')::numeric is distinct from v_match.start_point::numeric then
      raise exception '下書きの形式または持ち点が対戦設定と一致しません';
    end if;
    select pg_catalog.array_agg(mp.member_id::bigint order by mp.member_id) into v_members
      from public.match_players mp join public.members m on m.id = mp.member_id
      where mp.match_id = p_match_id and m.user_id = v_user;
    select pg_catalog.array_agg(o::bigint order by o::bigint) into v_order
      from pg_catalog.jsonb_array_elements_text(p_draft->'order') o;
    if v_match.player_count::integer not in (3,4) or
       pg_catalog.cardinality(v_members) is distinct from v_match.player_count::integer or
       v_members is distinct from v_order then
      raise exception '参加メンバーが一致しません';
    end if;
  end if;

  insert into public.match_live_drafts (match_id, user_id, revision, draft_id, draft, last_write_id, updated_at)
    values (p_match_id, v_user, v_revision + 1,
      case when p_draft is null then null else p_draft_id end,
      p_draft, p_write_id, pg_catalog.now())
  on conflict (match_id) do update set
    revision = excluded.revision, draft_id = excluded.draft_id,
    draft = excluded.draft, last_write_id = excluded.last_write_id, updated_at = excluded.updated_at
  returning * into v_new;
  return pg_catalog.to_jsonb(v_new);
end;
$$;

-- Save the final result and clear the precise active generation in ONE
-- transaction. Retrying an already saved submission does not clear newer games.
create or replace function public.finish_cloud_live_game(
  p_match_id bigint, p_expected_revision bigint, p_draft_id uuid, p_payload jsonb
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_old public.match_live_drafts%rowtype;
  v_existing public.game_live_records%rowtype;
  v_game_id bigint;
begin
  if v_user is null or p_match_id is null or p_match_id <= 0 or
     p_expected_revision is null or p_expected_revision <= 0 or p_draft_id is null then
    raise exception '保存情報が不正です';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(p_match_id);
  if not exists (select 1 from public.matches m where m.id = p_match_id and m.user_id = v_user) then
    raise exception '対戦が見つかりません';
  end if;
  select * into v_existing from public.game_live_records
    where user_id = v_user and submission_id = p_draft_id;
  if found then
    if v_existing.payload is distinct from p_payload or not exists (
      select 1 from public.games g where g.id = v_existing.game_id and g.match_id = p_match_id
    ) then raise exception using errcode = '40001', message = 'この対局はすでに別の内容で成績登録されています'; end if;
    return v_existing.game_id;
  end if;

  select * into v_old from public.match_live_drafts where match_id = p_match_id;
  if not found or v_old.user_id is distinct from v_user or
     v_old.revision is distinct from p_expected_revision or
     v_old.draft_id is distinct from p_draft_id or v_old.draft is null then
    raise exception using errcode = '40001', message = '別の端末で下書きが更新されました';
  end if;
  -- Final payload deliberately drops redoHistory; require the exact current
  -- seat/rule/history snapshot otherwise.
  if (v_old.draft - 'redoHistory') is distinct from ((p_payload->'draft') - 'redoHistory') then
    raise exception 'クラウド下書きと最終成績の局履歴が一致しません';
  end if;
  v_game_id := public.save_live_game(p_match_id, p_draft_id, p_payload);
  update public.match_live_drafts set
    revision = revision + 1, draft_id = null, draft = null,
    last_write_id = p_draft_id, updated_at = pg_catalog.now()
    where match_id = p_match_id and user_id = v_user;
  return v_game_id;
end;
$$;

revoke all on function public.write_live_draft(bigint, bigint, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.write_live_draft(bigint, bigint, uuid, uuid, jsonb) to authenticated;
revoke all on function public.finish_cloud_live_game(bigint, bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.finish_cloud_live_game(bigint, bigint, uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
