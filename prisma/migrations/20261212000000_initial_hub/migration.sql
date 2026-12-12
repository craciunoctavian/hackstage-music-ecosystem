-- Hackstage schema for a dedicated Supabase project.
-- Audio is private. Storage owns object metadata and tracks appear only after upload.
begin;

create table if not exists public.hub_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  roles text[] not null check (
    cardinality(roles) between 1 and 8 and
    roles <@ array['Artist','Producer','Sound engineer','Songwriter','DJ','Manager','Label','Music fan']::text[]
  ),
  genre text not null default '' check (char_length(genre) <= 80),
  bio text not null default '' check (char_length(bio) <= 400)
);
alter table public.hub_profiles enable row level security;
revoke all on public.hub_profiles from public, anon, authenticated;
grant select, insert, update on public.hub_profiles to authenticated;

drop policy if exists "Hub read own profile" on public.hub_profiles;
create policy "Hub read own profile" on public.hub_profiles for select to authenticated
  using ((select auth.uid()) = id);
drop policy if exists "Hub insert own profile" on public.hub_profiles;
create policy "Hub insert own profile" on public.hub_profiles for insert to authenticated
  with check ((select auth.uid()) = id);
drop policy if exists "Hub edit own profile" on public.hub_profiles;
create policy "Hub edit own profile" on public.hub_profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hub-audio', 'hub-audio', false, 52428800,
        array['audio/mpeg','audio/wav','audio/flac','audio/mp4','audio/ogg','audio/webm','audio/aac'])
on conflict (id) do update set public = false,
  file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Hub upload own audio" on storage.objects;
create policy "Hub upload own audio" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'hub-audio' and (storage.foldername(name))[1] = (select auth.uid()::text)
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(mp3|wav|flac|m4a|ogg|webm|aac)$'
  );
drop policy if exists "Hub listen to own audio" on storage.objects;
create policy "Hub listen to own audio" on storage.objects for select to authenticated
  using (
    bucket_id = 'hub-audio' and (storage.foldername(name))[1] = (select auth.uid()::text)
    and owner_id = (select auth.uid()::text)
  );

-- An invoker view respects the caller's Storage policies. No second metadata
-- insert is needed, so a failed upload cannot leave a playable-looking row.
create or replace view public.hub_audio with (security_invoker = true) as
select split_part(name, '/', 2) as file, created_at,
       left(user_metadata ->> 'title', 120) as title,
       user_metadata ->> 'duration' as duration
from storage.objects
where bucket_id = 'hub-audio' and owner_id = (select auth.uid()::text)
  and (storage.foldername(name))[1] = (select auth.uid()::text);

revoke all on public.hub_audio from public, anon, authenticated;
grant select on public.hub_audio to authenticated;
commit;
