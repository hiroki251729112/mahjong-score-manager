-- Run after 20261224_riichi_music.sql. Safe to rerun; preserves old MP3 records.
begin;

alter table public.riichi_music_tracks
  add column if not exists end_seconds double precision;

alter table public.riichi_music_tracks
  drop constraint if exists riichi_music_tracks_end_range;
alter table public.riichi_music_tracks
  add constraint riichi_music_tracks_end_range
  check (end_seconds is null or (start_seconds < end_seconds and end_seconds <= duration_seconds));

-- The old file-path check was unnamed in the original migration. Locate only
-- the MP3-only check, leaving the other score/music constraints intact.
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.riichi_music_tracks'::regclass and contype = 'c'
      and position('object_path' in pg_get_constraintdef(oid)) > 0
      and position('mp3$' in pg_get_constraintdef(oid)) > 0
  loop
    execute format('alter table public.riichi_music_tracks drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.riichi_music_tracks
  drop constraint if exists riichi_music_tracks_object_path_format;
alter table public.riichi_music_tracks
  add constraint riichi_music_tracks_object_path_format
  check (object_path ~ ('^' || user_id::text || '/' || member_id::text || '/[0-9a-f-]{36}[.](mp3|m4a|wav|aac)$'));

update storage.buckets
  set allowed_mime_types = array['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/aac']
  where id = 'riichi-music';

-- Same private per-user/member access as before; only extend audio formats.
drop policy if exists riichi_music_insert_own on storage.objects;
create policy riichi_music_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id = 'riichi-music'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and array_length(storage.foldername(name), 1) = 2
    and storage.filename(name) ~ '^[0-9a-f-]{36}[.](mp3|m4a|wav|aac)$'
    and exists (
      select 1 from public.members m where m.id::text = (storage.foldername(storage.objects.name))[2]
      and m.user_id = (select auth.uid())
    )
  );

commit;
