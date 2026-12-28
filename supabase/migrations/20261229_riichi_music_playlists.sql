-- Run after 20261229_riichi_music_media.sql. Existing files are not copied,
-- renamed, or deleted; the existing track becomes slot 1 of its member.
begin;

alter table public.riichi_music_tracks
  add column if not exists slot smallint not null default 1,
  add column if not exists random_enabled boolean not null default true;

alter table public.riichi_music_tracks
  drop constraint if exists riichi_music_tracks_slot_range;
alter table public.riichi_music_tracks
  add constraint riichi_music_tracks_slot_range check (slot between 1 and 10);

-- Exactly one row per member/slot. The bounded slots enforce the limit
-- of ten even when two devices try to add a track concurrently.
do $$
declare pk_name text; pk_columns text[];
begin
  select c.conname, array_agg(a.attname::text order by k.ordinality)
    into pk_name, pk_columns
    from pg_constraint c
    cross join lateral unnest(c.conkey) with ordinality as k(attnum, ordinality)
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum
    where c.conrelid = 'public.riichi_music_tracks'::regclass and c.contype = 'p'
    group by c.conname;
  if pk_columns = array['member_id']::text[] then
    execute format('alter table public.riichi_music_tracks drop constraint %I', pk_name);
    pk_name := null;
  elsif pk_name is not null and pk_columns <> array['member_id','slot']::text[] then
    raise exception 'Unexpected primary key on riichi_music_tracks';
  end if;
  if pk_name is null then
    alter table public.riichi_music_tracks add primary key (member_id, slot);
  end if;
end $$;

create table if not exists public.riichi_music_member_settings (
  member_id bigint primary key references public.members(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  mode text not null default 'fixed' check (mode in ('fixed', 'random')),
  fixed_slot smallint not null default 1 check (fixed_slot between 1 and 10)
);

alter table public.riichi_music_member_settings enable row level security;
revoke all on public.riichi_music_member_settings from anon;
grant select, insert, update, delete on public.riichi_music_member_settings to authenticated;
drop policy if exists riichi_music_member_settings_own on public.riichi_music_member_settings;
create policy riichi_music_member_settings_own on public.riichi_music_member_settings for all to authenticated
  using (user_id = (select auth.uid()) and exists (
    select 1 from public.members m where m.id = riichi_music_member_settings.member_id and m.user_id = (select auth.uid())
  ))
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.members m where m.id = riichi_music_member_settings.member_id and m.user_id = (select auth.uid())
  ));

-- Do not change existing storage buckets, paths, access policies, or files.
commit;
