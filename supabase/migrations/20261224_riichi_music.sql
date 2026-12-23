-- Run once (safe to rerun). No changes to existing match/game records.
begin;

create table if not exists public.riichi_music_settings (
  user_id uuid primary key references auth.users(id) on delete cascade default auth.uid(),
  enabled boolean not null default false,
  volume integer not null default 50 check (volume between 0 and 100),
  priority text not null default 'latest' check (priority in ('first', 'latest'))
);

create table if not exists public.riichi_music_tracks (
  member_id bigint primary key references public.members(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  object_path text not null unique,
  title text not null check (char_length(title) between 1 and 200),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  duration_seconds double precision not null check (duration_seconds > 0 and duration_seconds <= 86400),
  start_seconds double precision not null default 0,
  check (start_seconds >= 0 and start_seconds < duration_seconds),
  check (object_path ~ ('^' || user_id::text || '/' || member_id::text || '/[0-9a-f-]{36}\.mp3$'))
);

alter table public.riichi_music_settings enable row level security;
alter table public.riichi_music_tracks enable row level security;
revoke all on public.riichi_music_settings, public.riichi_music_tracks from anon;
grant select, insert, update, delete on public.riichi_music_settings, public.riichi_music_tracks to authenticated;

drop policy if exists riichi_settings_own on public.riichi_music_settings;
create policy riichi_settings_own on public.riichi_music_settings for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists riichi_tracks_own on public.riichi_music_tracks;
create policy riichi_tracks_own on public.riichi_music_tracks for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid()) and exists (
      select 1 from public.members m
      where m.id = riichi_music_tracks.member_id and m.user_id = (select auth.uid())
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('riichi-music', 'riichi-music', false, 10485760, array['audio/mpeg'])
on conflict (id) do update set public = false, file_size_limit = 10485760,
  allowed_mime_types = array['audio/mpeg'];

drop policy if exists riichi_music_read_own on storage.objects;
create policy riichi_music_read_own on storage.objects for select to authenticated
  using (bucket_id = 'riichi-music' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists riichi_music_insert_own on storage.objects;
create policy riichi_music_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id = 'riichi-music'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 2
    and storage.filename(name) ~ '^[0-9a-f-]{36}\.mp3$'
    and exists (
      select 1 from public.members m where m.id::text = (storage.foldername(storage.objects.name))[2]
      and m.user_id = (select auth.uid())
    )
  );

drop policy if exists riichi_music_delete_own on storage.objects;
create policy riichi_music_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'riichi-music' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
