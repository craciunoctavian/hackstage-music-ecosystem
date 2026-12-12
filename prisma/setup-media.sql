-- Explicit, additive, repeatable private-media setup for a dedicated Supabase prototype.
-- Run only as a trusted database administrator (normally postgres), after the
-- current Prisma-shaped profiles and Supabase Storage prerequisites exist:
--   psql -v ON_ERROR_STOP=1 -f prisma/setup-media.sql
-- Audio definitions recovered from e9bb3ce's initial_hub migration, not its old
-- text[] profile baseline. This is NOT a migration or a review-workspace setup.
-- No Auth/profile data, schema, policies or migration history are changed.
-- Existing objects and bucket configuration are preserved. Unexpected state
-- aborts atomically; review it deliberately rather than deleting/resetting data.

begin;
set local search_path = '';
set local lock_timeout = '10s';

do $$
declare
  problem text;
begin
  if pg_catalog.current_setting('server_version_num')::integer < 150000 then
    raise exception 'Media setup requires PostgreSQL 15+ for security_invoker views';
  end if;
  if current_user in ('anon','authenticated','service_role','authenticator')
    or not exists (select 1 from pg_catalog.pg_roles
      where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'Run media setup as a trusted database administrator with BYPASSRLS (normally postgres)'
      using hint = 'Do not run setup as an API role. The administrator must also be able to manage Storage policies and create public views.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_roles
      where rolname in ('anon','authenticated','service_role')) <> 3 then
    raise exception 'Media setup requires Supabase roles anon, authenticated and service_role';
  end if;
  if exists (select 1 from pg_catalog.pg_roles
      where rolname in ('anon','authenticated') and (rolsuper or rolbypassrls)) then
    raise exception 'Supabase client roles anon/authenticated must not bypass RLS';
  end if;
  if pg_catalog.to_regclass('public.hub_profiles') is null
    or pg_catalog.to_regclass('auth.users') is null
    or pg_catalog.to_regclass('storage.buckets') is null
    or pg_catalog.to_regclass('storage.objects') is null then
    raise exception 'Media setup requires current public.hub_profiles, auth.users, storage.buckets and storage.objects'
      using hint = 'Use the existing Supabase project and current prisma/schema.prisma. This script does not create or restore profile/Storage baselines.';
  end if;
  if exists (select 1 from pg_catalog.pg_class
      where oid in ('public.hub_profiles'::regclass, 'auth.users'::regclass,
        'storage.buckets'::regclass, 'storage.objects'::regclass)
        and (relkind <> 'r' or relispartition)) then
    raise exception 'Media prerequisites must be ordinary, non-partitioned tables';
  end if;

  -- Reject the deleted text[] profile baseline; profiles are a prerequisite only.
  if (select pg_catalog.array_agg(e.enumlabel::text order by e.enumsortorder)
      from pg_catalog.pg_enum e join pg_catalog.pg_type t on t.oid = e.enumtypid
      join pg_catalog.pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public' and t.typname = 'HubRole')
    is distinct from array['Artist','Producer','Sound engineer','Songwriter','DJ','Manager','Label','Music fan']::text[] then
    raise exception 'Media setup requires the current public."HubRole" enum from prisma/schema.prisma';
  end if;
  select pg_catalog.string_agg(expected.name, ', ' order by expected.name) into problem
  from (values ('id','uuid'), ('email','text'), ('display_name','text'),
    ('roles','public."HubRole"[]'), ('default_role','public."HubRole"'),
    ('genre','text'), ('bio','text'), ('created_at','timestamp with time zone'),
    ('updated_at','timestamp with time zone')) expected(name, type_name)
  left join pg_catalog.pg_attribute a
    on a.attrelid = 'public.hub_profiles'::regclass and a.attname = expected.name and not a.attisdropped
  where a.attnum is null or a.atttypid <> pg_catalog.to_regtype(expected.type_name)
    or not a.attnotnull or a.attgenerated <> '' or a.attidentity <> ''
    or (expected.name in ('created_at','updated_at') and a.atttypmod not in (-1,6));
  if problem is not null or (select pg_catalog.count(*) from pg_catalog.pg_attribute
      where attrelid = 'public.hub_profiles'::regclass and attnum > 0 and not attisdropped) <> 9 then
    raise exception 'hub_profiles does not match current prisma/schema.prisma (missing/incompatible columns: %)', coalesce(problem, 'unexpected extra columns')
      using hint = 'Expected enum roles, default_role, email and timestamps. Media setup never converts or mutates profiles.';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.hub_profiles'::regclass and contype = 'p'
      and conkey = array[(select attnum from pg_catalog.pg_attribute
        where attrelid = 'public.hub_profiles'::regclass and attname = 'id')]::smallint[]) then
    raise exception 'hub_profiles requires its current Prisma primary key on id';
  end if;

  select pg_catalog.string_agg(expected.relation || '.' || expected.name, ', ' order by expected.relation, expected.name) into problem
  from (values ('storage.buckets','id','text'), ('storage.buckets','name','text'),
    ('storage.buckets','public','boolean'), ('storage.buckets','file_size_limit','bigint'),
    ('storage.buckets','allowed_mime_types','text[]'), ('storage.objects','id','uuid'),
    ('storage.objects','bucket_id','text'), ('storage.objects','name','text'),
    ('storage.objects','owner_id','text'), ('storage.objects','created_at','timestamp with time zone'),
    ('storage.objects','user_metadata','jsonb'), ('auth.users','id','uuid')) expected(relation, name, type_name)
  left join pg_catalog.pg_attribute a
    on a.attrelid = pg_catalog.to_regclass(expected.relation) and a.attname = expected.name and not a.attisdropped
  where a.attnum is null or a.atttypid <> pg_catalog.to_regtype(expected.type_name)
    or a.attgenerated <> '' or a.attidentity <> '';
  if problem is not null then
    raise exception 'Missing/incompatible Supabase prerequisite columns: %', problem
      using hint = 'Inspect the installed Supabase Storage/Auth schema. This script never alters platform tables.';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc
      where oid = pg_catalog.to_regprocedure('auth.uid()')
        and prorettype = 'uuid'::regtype and prokind = 'f' and not proretset)
    or not exists (select 1 from pg_catalog.pg_proc
      where oid = pg_catalog.to_regprocedure('storage.foldername(text)')
        and prorettype = 'text[]'::regtype and prokind = 'f' and not proretset) then
    raise exception 'Media setup requires Supabase auth.uid() -> uuid and storage.foldername(text) -> text[]';
  end if;
  if not pg_catalog.has_schema_privilege('authenticated','public','USAGE')
    or not pg_catalog.has_schema_privilege('authenticated','auth','USAGE')
    or not pg_catalog.has_schema_privilege('authenticated','storage','USAGE')
    or not pg_catalog.has_function_privilege('authenticated','auth.uid()','EXECUTE')
    or not pg_catalog.has_function_privilege('authenticated','storage.foldername(text)','EXECUTE')
    or not pg_catalog.has_table_privilege('authenticated','storage.objects','SELECT')
    or not pg_catalog.has_table_privilege('authenticated','storage.objects','INSERT') then
    raise exception 'Authenticated lacks Supabase Storage invoker/upload prerequisites'
      using hint = 'Review platform schema USAGE, function EXECUTE and storage.objects SELECT/INSERT grants. Media setup grants only SELECT on its own view, not platform privileges.';
  end if;
end;
$$;

-- Stabilize bucket contents/configuration and policy/RLS inspection against
-- concurrent uploads or DDL. A busy database fails after 10s; retry later.
lock table storage.buckets in share row exclusive mode;
lock table storage.objects in access exclusive mode;

do $$
declare
  problem text;
begin
  if not (select relrowsecurity from pg_catalog.pg_class where oid = 'storage.objects'::regclass) then
    raise exception 'storage.objects RLS must already be enabled'
      using hint = 'Have a Supabase administrator review Storage security first; this script does not change platform RLS settings.';
  end if;
  if exists (select 1 from pg_catalog.pg_class c
      where c.oid = 'storage.objects'::regclass and (
        pg_catalog.pg_has_role('anon'::regrole, c.relowner, 'USAGE')
        or pg_catalog.pg_has_role('authenticated'::regrole, c.relowner, 'USAGE'))) then
    raise exception 'Client roles must not inherit ownership of storage.objects (RLS bypass)';
  end if;

  -- Never infer safety from a policy's name, command or bucket expression.
  -- Unknown policies for ANY command are rejected, even restrictive ones or
  -- policies apparently scoped to other buckets. Include inherited-role grants
  -- and PUBLIC (OID 0); permissive policies combine with OR, not AND.
  select pg_catalog.string_agg(pg_catalog.quote_ident(p.polname), ', ' order by p.polname) into problem
  from pg_catalog.pg_policy p
  where p.polrelid = 'storage.objects'::regclass
    and p.polname not in ('Hub upload own audio','Hub listen to own audio')
    and exists (select 1 from pg_catalog.unnest(p.polroles) as policy_role(role_oid)
      where case when policy_role.role_oid = 0 then true else
        pg_catalog.pg_has_role('anon'::regrole, policy_role.role_oid, 'USAGE')
        or pg_catalog.pg_has_role('authenticated'::regrole, policy_role.role_oid, 'USAGE') end);
  if problem is not null then
    raise exception 'Unexpected client-applicable storage.objects policies: %', problem
      using hint = 'Review pg_policies for storage.objects, including PUBLIC/anon/authenticated and inherited roles. Permissive policies OR together and can leak hub-audio. Do not blindly drop unrelated policies; use a dedicated project or explicitly review a combined security design before retrying.';
  end if;

  if exists (select 1 from storage.buckets
      where (id = 'hub-audio' or name = 'hub-audio')
        and (id is distinct from 'hub-audio' or name is distinct from 'hub-audio' or public is distinct from false)) then
    raise exception 'Existing hub-audio bucket must have id/name hub-audio and public = false'
      using hint = 'Review the bucket manually. Setup never renames, privatizes or overwrites an existing bucket or deletes its objects.';
  end if;
  if pg_catalog.to_regclass('public.hub_audio') is not null then
    if not exists (select 1 from pg_catalog.pg_class
        where oid = 'public.hub_audio'::regclass and relkind = 'v') then
      raise exception 'public.hub_audio already exists and is not an ordinary view'
        using hint = 'Review the conflicting relation manually. Setup will not drop or replace a table, materialized view or other unrelated object.';
    end if;
    lock table public.hub_audio in access exclusive mode;
  end if;
end;
$$;

-- Compare PostgreSQL's canonical view definitions, not SQL text formatting.
-- This temporary reference also checks output names/types against the recovered
-- Storage-only view. No unrelated same-shaped view is silently repurposed.
create temporary view _hub_audio_expected with (security_invoker = true) as
select pg_catalog.split_part(name, '/', 2) as file, created_at,
       pg_catalog.left(user_metadata ->> 'title', 120) as title,
       user_metadata ->> 'duration' as duration
from storage.objects
where bucket_id = 'hub-audio' and owner_id = (select auth.uid()::text)
  and (storage.foldername(name))[1] = (select auth.uid()::text);

do $$
begin
  if pg_catalog.to_regclass('public.hub_audio') is not null then
    if pg_catalog.pg_get_viewdef('public.hub_audio'::regclass, false)
        is distinct from pg_catalog.pg_get_viewdef('pg_temp._hub_audio_expected'::regclass, false)
      or exists (select 1 from pg_catalog.pg_trigger
        where tgrelid = 'public.hub_audio'::regclass and not tgisinternal)
      or exists (select 1 from pg_catalog.pg_rewrite
        where ev_class = 'public.hub_audio'::regclass and rulename <> '_RETURN') then
      raise exception 'public.hub_audio is an incompatible existing view'
        using hint = 'Compare pg_get_viewdef and inspect its rules/triggers. Only the recovered owner-filtered Storage view can be refreshed; unrelated views are never replaced.';
    end if;
  end if;
end;
$$;
drop view pg_temp._hub_audio_expected;

-- Insert only when absent: preserve existing limits/MIMEs and all stored objects.
-- A public/conflicting bucket was rejected above, never silently rewritten.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hub-audio', 'hub-audio', false, 52428800,
        array['audio/mpeg','audio/wav','audio/flac','audio/mp4','audio/ogg','audio/webm','audio/aac'])
on conflict (id) do nothing;

-- Only these two managed policies are replaced. No UPDATE/DELETE permission is
-- introduced. Supabase sets upload ownership; the JWT's own folder is mandatory.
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

-- Invoker execution honors Storage RLS; explicit owner/folder predicates provide
-- defense in depth. Tracks appear only after upload; no metadata backfill needed.
create or replace view public.hub_audio with (security_invoker = true) as
select pg_catalog.split_part(name, '/', 2) as file, created_at,
       pg_catalog.left(user_metadata ->> 'title', 120) as title,
       user_metadata ->> 'duration' as duration
from storage.objects
where bucket_id = 'hub-audio' and owner_id = (select auth.uid()::text)
  and (storage.foldername(name))[1] = (select auth.uid()::text);

revoke all on public.hub_audio from public, anon, authenticated;
grant select on public.hub_audio to authenticated;

-- Delivered only at COMMIT, so PostgREST reloads the complete new schema.
notify pgrst, 'reload schema';
commit;
