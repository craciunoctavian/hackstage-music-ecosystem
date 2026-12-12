-- Explicit ONE-TIME, additive setup for the private review workspace.
-- Recovery source: e9bb3ce:prisma/migrations/20261212010000_review_workspace/migration.sql
-- The 613-line historical file's DDL is preserved byte-for-byte between the
-- markers below; only its header and outer transaction wrapper are replaced.
-- This is NOT a Prisma migration and does not read/write _prisma_migrations.
-- Do not restore the deleted migrations or replay the old text[] Auth baseline:
-- public.hub_profiles already uses the current Prisma HubRole enum model.
-- This script neither creates nor changes Auth, profiles, role types, Storage
-- objects/buckets/policies, or the library view. No existing review object is
-- replaced, edited or dropped, including on a second/partially applied run.
--
-- Connect explicitly to the intended Supabase project as a trusted database
-- administrator (normally postgres, with BYPASSRLS), then run the ENTIRE file:
--   psql -X -v ON_ERROR_STOP=1 -f prisma/setup-review.sql
-- Alternatively run the entire file in the Supabase SQL editor as that admin.
-- A failure rolls back all review DDL; resolve the reported prerequisite first.
-- Successful application is not repeatable: existing review objects must be
-- inspected manually, never deleted just to make this setup pass.
--
-- Prerequisites: PostgreSQL 15+, Supabase Auth/users/auth.uid(), hub_profiles,
-- storage.objects, a security_invoker hub_audio view, and a PRIVATE hub-audio
-- bucket with the separately provisioned owner-only upload/read policies.
-- A missing hub_audio (PGRST205) is a separate library/Storage setup problem:
-- this script intentionally refuses to invent that prerequisite or modify Auth.
-- No Storage SELECT policy is added or widened. The reviewed functions still
-- assume hub-audio objects named <auth.uid()>/<canonical UUID>.<audio extension>,
-- text owner_id matching auth.uid(), size/mimetype in metadata (max 50 MiB), and
-- duration in seconds in user_metadata. Metadata is not proof of uploaded bytes.
-- Verified auth.users emails are used for membership; hub_profiles is read only
-- for id/display_name, never its role type. Shared playback still requires the
-- web backend's server-only signing credentials; clients get no shared Storage
-- SELECT. tests/review-rls.sql assumes those owner-only Storage prerequisites
-- (including "Hub listen to own audio") in a disposable LOCAL Supabase-shaped DB.

begin;
set local search_path = '';
set local lock_timeout = '10s';

-- Serialize this one-time setup through commit/rollback, including preflight.
-- Contention, including this advisory lock, fails after 10s rather than hanging.
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hackstage:setup-review', 0));

do $preflight$
declare
  problem text;
begin
  if pg_catalog.current_setting('server_version_num')::integer < 150000 then
    raise exception 'Review setup requires PostgreSQL 15 or newer'
      using hint = 'The existing hub_audio view must support security_invoker. Use a compatible Supabase project; do not substitute a definer view.';
  end if;
  if current_user in ('anon', 'authenticated', 'service_role', 'authenticator')
    or not exists (select 1 from pg_catalog.pg_roles
      where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'Run review setup as a trusted database administrator with BYPASSRLS (normally postgres)'
      using hint = 'The SECURITY DEFINER functions will be owned by this role and must read Auth/Storage and bypass review RLS. Do not use an application role or an API key.';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_roles
      where rolname in ('anon', 'authenticated')) <> 2 then
    raise exception 'Review setup requires the Supabase anon and authenticated roles'
      using hint = 'Connect to the intended Supabase database; this script does not create platform roles.';
  end if;
  if pg_catalog.to_regnamespace('public') is null then
    raise exception 'Review setup requires the existing public schema';
  end if;
  if not pg_catalog.has_schema_privilege(current_user, 'public', 'USAGE')
    or not pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') then
    raise exception 'Review setup administrator requires USAGE and CREATE on public'
      using hint = 'Use the trusted database administrator that should own all review tables and functions.';
  end if;

  -- Reject every relation kind and every function signature under these exact
  -- public prefixes, not LIKE patterns whose underscores act as wildcards.
  select pg_catalog.string_agg(pg_catalog.format('%I.%I', n.nspname, c.relname), ', ' order by c.relname)
    into problem
  from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and pg_catalog.starts_with(c.relname, 'hub_review_');
  if problem is not null then
    raise exception 'Review setup refused: existing or partial hub_review_* relations'
      using detail = problem,
        hint = 'This is one-time additive setup, not a repair or upgrade. Inspect the existing objects with an administrator; do not drop them or replay deleted migrations.';
  end if;
  select pg_catalog.string_agg(pg_catalog.format('%I.%I(%s)', n.nspname, p.proname,
      pg_catalog.oidvectortypes(p.proargtypes)), ', ' order by p.proname, p.oid)
    into problem
  from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and (pg_catalog.starts_with(p.proname, 'hub_review_')
    or pg_catalog.starts_with(p.proname, '_hub_review_'));
  if problem is not null then
    raise exception 'Review setup refused: existing or partial hub_review_* / _hub_review_* functions'
      using detail = problem,
        hint = 'This is one-time additive setup, not a repair or upgrade. Inspect all existing signatures with an administrator; no function will be replaced or dropped.';
  end if;

  if pg_catalog.to_regclass('auth.users') is null
    or pg_catalog.to_regprocedure('auth.uid()') is null
    or pg_catalog.to_regclass('public.hub_profiles') is null
    or pg_catalog.to_regclass('storage.objects') is null
    or pg_catalog.to_regclass('storage.buckets') is null then
    raise exception 'Review setup requires auth.users, auth.uid(), public.hub_profiles, storage.objects and storage.buckets'
      using hint = 'Provision the Supabase prerequisites and the current Prisma-shaped profiles separately. Do not restore the deleted text[] profile baseline.';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc
      where oid = pg_catalog.to_regprocedure('auth.uid()')
        and prorettype = 'pg_catalog.uuid'::regtype and not proretset) then
    raise exception 'Review setup requires auth.uid() returning a single UUID';
  end if;
  select pg_catalog.string_agg(expected.name, ', ' order by expected.name) into problem
  from (values ('auth.users'), ('public.hub_profiles'), ('storage.objects'), ('storage.buckets')) expected(name)
  join pg_catalog.pg_class c on c.oid = pg_catalog.to_regclass(expected.name)
  where c.relkind not in ('r', 'p');
  if problem is not null then
    raise exception 'Review prerequisites must be tables: %', problem
      using hint = 'Inspect the existing Supabase schema; this script does not replace prerequisite relations.';
  end if;
  if not exists (select 1 from pg_catalog.pg_class
      where oid = pg_catalog.to_regclass('public.hub_audio') and relkind = 'v') then
    raise exception 'Review setup requires the existing public.hub_audio library view (missing or not a view)'
      using hint = 'Resolve the hub_audio/PGRST205 library and owner-only Storage setup separately, without replaying the deleted Auth baseline. This script creates review objects only.';
  end if;
  if not exists (select 1 from pg_catalog.pg_class c,
      lateral pg_catalog.pg_options_to_table(c.reloptions) o
      where c.oid = pg_catalog.to_regclass('public.hub_audio')
        and o.option_name = 'security_invoker' and o.option_value::boolean) then
    raise exception 'public.hub_audio must be a security_invoker view'
      using hint = 'Have an administrator inspect the library view and owner-only Storage RLS; do not bypass Storage RLS with a definer view.';
  end if;

  -- Check only the columns actually consumed by the recovered SQL/library API.
  -- In particular, do not validate, cast or change profile roles/default_role.
  select pg_catalog.string_agg(expected.relation_name || '.' || expected.column_name,
      ', ' order by expected.relation_name, expected.column_name) into problem
  from (values
    ('auth.users', 'id', 'uuid'), ('auth.users', 'email', 'text'),
    ('auth.users', 'email_confirmed_at', 'timestamp with time zone'),
    ('public.hub_profiles', 'id', 'uuid'), ('public.hub_profiles', 'display_name', 'text'),
    ('storage.objects', 'id', 'uuid'), ('storage.objects', 'bucket_id', 'text'),
    ('storage.objects', 'name', 'text'), ('storage.objects', 'owner_id', 'text'),
    ('storage.objects', 'metadata', 'jsonb'), ('storage.objects', 'user_metadata', 'jsonb'),
    ('storage.buckets', 'id', 'text'), ('storage.buckets', 'public', 'boolean'),
    ('public.hub_audio', 'file', 'text'), ('public.hub_audio', 'title', 'text'),
    ('public.hub_audio', 'duration', 'text'), ('public.hub_audio', 'created_at', 'timestamp with time zone')
  ) expected(relation_name, column_name, type_name)
  left join pg_catalog.pg_attribute a
    on a.attrelid = pg_catalog.to_regclass(expected.relation_name)
      and a.attname = expected.column_name and a.attnum > 0 and not a.attisdropped
  where a.attnum is null or (case when a.atttypid = 'pg_catalog.varchar'::regtype
    then 'pg_catalog.text'::regtype else a.atttypid end) <> pg_catalog.to_regtype(expected.type_name);
  if problem is not null then
    raise exception 'Missing or incompatible review prerequisite columns: %', problem
      using hint = 'Inspect the existing schema. Expected UUID identities, text/varchar locators/names/emails, jsonb metadata, boolean bucket privacy and timestamptz timestamps; nothing is converted automatically.';
  end if;
  if not pg_catalog.has_schema_privilege(current_user, 'auth', 'USAGE')
    or not pg_catalog.has_schema_privilege(current_user, 'storage', 'USAGE')
    or not pg_catalog.has_function_privilege(current_user, 'auth.uid()', 'EXECUTE')
    or not pg_catalog.has_table_privilege(current_user, 'auth.users', 'SELECT')
    or not pg_catalog.has_table_privilege(current_user, 'auth.users', 'REFERENCES')
    or not pg_catalog.has_table_privilege(current_user, 'public.hub_profiles', 'SELECT')
    or not pg_catalog.has_table_privilege(current_user, 'storage.objects', 'SELECT')
    or not pg_catalog.has_table_privilege(current_user, 'storage.objects', 'REFERENCES')
    or not pg_catalog.has_table_privilege(current_user, 'storage.buckets', 'SELECT') then
    raise exception 'Review setup administrator lacks required Auth/profile/Storage privileges'
      using hint = 'Use a trusted BYPASSRLS administrator with schema USAGE, auth.uid EXECUTE, prerequisite SELECT and Auth/Storage identity REFERENCES; setup does not grant platform privileges.';
  end if;
  if not exists (select 1 from storage.buckets b where b.id = 'hub-audio' and b.public is false) then
    raise exception 'Review setup requires an existing PRIVATE hub-audio Storage bucket'
      using hint = 'Provision/inspect the private library bucket and owner-only Storage policies separately. This script never creates a bucket or changes its privacy/policies.';
  end if;
end;
$preflight$;

-- BEGIN EXACT REVIEW DDL (e9bb3ce)
create table public.hub_review_projects (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  title text not null check (pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 120 and title ~ '[^[:space:]]'),
  owner_id uuid not null references auth.users(id),
  latest_version_id uuid,
  approved_version_id uuid,
  decision_revision integer not null default 0 check (decision_revision >= 0),
  created_at timestamptz not null default pg_catalog.transaction_timestamp() check (pg_catalog.isfinite(created_at))
);
create index hub_review_projects_owner on public.hub_review_projects(owner_id);

create table public.hub_review_members (
  project_id uuid not null references public.hub_review_projects(id),
  user_id uuid not null references auth.users(id),
  role text not null check (role in ('owner', 'editor', 'reviewer', 'listener')),
  created_at timestamptz not null default pg_catalog.transaction_timestamp() check (pg_catalog.isfinite(created_at)),
  primary key (project_id, user_id)
);
create index hub_review_members_user on public.hub_review_members(user_id, project_id);

create table public.hub_review_versions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  project_id uuid not null references public.hub_review_projects(id),
  version_no integer not null check (version_no > 0),
  parent_id uuid,
  duration_ms integer not null check (duration_ms between 1 and 2147483000),
  summary text not null check (pg_catalog.char_length(summary) <= 1000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default pg_catalog.transaction_timestamp() check (pg_catalog.isfinite(created_at)),
  -- These four fields are deliberately NOT granted to authenticated readers.
  storage_object_id uuid not null references storage.objects(id),
  storage_owner_id uuid not null references auth.users(id),
  file text not null check (file ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|wav|flac|m4a|ogg|webm|aac)$'),
  request_key uuid not null,
  unique (project_id, id),
  unique (project_id, version_no),
  unique (project_id, created_by, request_key),
  unique (project_id, storage_owner_id, file),
  foreign key (project_id, parent_id) references public.hub_review_versions(project_id, id),
  check (parent_id is distinct from id),
  check (created_by = storage_owner_id)
);
alter table public.hub_review_projects
  add foreign key (id, latest_version_id) references public.hub_review_versions(project_id, id),
  add foreign key (id, approved_version_id) references public.hub_review_versions(project_id, id);
create index hub_review_versions_storage on public.hub_review_versions(storage_object_id);
create index hub_review_versions_creator on public.hub_review_versions(created_by);
create index hub_review_versions_owner on public.hub_review_versions(storage_owner_id);
create index hub_review_versions_parent on public.hub_review_versions(project_id, parent_id);
create index hub_review_projects_latest on public.hub_review_projects(latest_version_id);
create index hub_review_projects_approved on public.hub_review_projects(approved_version_id);

create table public.hub_review_comments (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  project_id uuid not null references public.hub_review_projects(id),
  version_id uuid not null,
  author_id uuid not null references auth.users(id),
  at_ms integer not null check (at_ms >= 0),
  end_ms integer check (end_ms > at_ms),
  parent_id uuid,
  body text not null check (pg_catalog.char_length(pg_catalog.btrim(body)) between 1 and 4000 and body ~ '[^[:space:]]'),
  resolved boolean not null default false,
  created_at timestamptz not null default pg_catalog.transaction_timestamp() check (pg_catalog.isfinite(created_at)),
  unique (project_id, version_id, id),
  foreign key (project_id, version_id) references public.hub_review_versions(project_id, id),
  foreign key (project_id, version_id, parent_id) references public.hub_review_comments(project_id, version_id, id),
  check (parent_id is distinct from id)
);
create index hub_review_comments_version on public.hub_review_comments(project_id, version_id, created_at, id);
create index hub_review_comments_parent on public.hub_review_comments(project_id, version_id, parent_id);
create index hub_review_comments_author on public.hub_review_comments(author_id);

create table public.hub_review_decisions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  project_id uuid not null references public.hub_review_projects(id),
  version_id uuid not null,
  revision_no integer not null check (revision_no > 0),
  decision text not null check (decision in ('approved', 'changes_requested')),
  actor_id uuid not null references auth.users(id),
  created_at timestamptz not null default pg_catalog.transaction_timestamp() check (pg_catalog.isfinite(created_at)),
  foreign key (project_id, version_id) references public.hub_review_versions(project_id, id),
  unique (project_id, revision_no)
);
create index hub_review_decisions_version on public.hub_review_decisions(project_id, version_id);
create index hub_review_decisions_actor on public.hub_review_decisions(actor_id);

-- Pure JSON validation is also a constraint: exact SplitEntry snake_case keys,
-- canonical UUID comparison, integer (not merely numeric) basis points.
create function public._hub_review_valid_entries(p_entries jsonb) returns boolean
language plpgsql immutable security definer set search_path = '' as $$
declare
  e jsonb; u uuid; seen uuid[] := array[]::uuid[]; total integer := 0; points numeric;
begin
  if p_entries is null or pg_catalog.jsonb_typeof(p_entries) <> 'array' then return false; end if;
  if pg_catalog.jsonb_array_length(p_entries) not between 1 and 100 then return false; end if;
  for e in select value from pg_catalog.jsonb_array_elements(p_entries) loop
    if pg_catalog.jsonb_typeof(e) <> 'object' then return false; end if;
    if not (e ?& array['user_id','name','role','basis_points'])
       or (e - array['user_id','name','role','basis_points']) <> '{}'::jsonb
       or pg_catalog.jsonb_typeof(e -> 'user_id') <> 'string'
       or (e ->> 'user_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or pg_catalog.jsonb_typeof(e -> 'name') <> 'string'
       or (e ->> 'name') !~ '[^[:space:]]' or pg_catalog.char_length(e ->> 'name') > 120
       or pg_catalog.jsonb_typeof(e -> 'role') <> 'string'
       or (e ->> 'role') !~ '[^[:space:]]' or pg_catalog.char_length(e ->> 'role') > 80
       or pg_catalog.jsonb_typeof(e -> 'basis_points') <> 'number' then return false; end if;
    u := (e ->> 'user_id')::uuid;
    points := (e ->> 'basis_points')::numeric;
    if u = any(seen) or points < 0 or points > 10000 or points <> pg_catalog.trunc(points) then return false; end if;
    seen := pg_catalog.array_append(seen, u);
    total := total + points::integer;
  end loop;
  return total = 10000;
end;
$$;

create table public.hub_review_splits (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  project_id uuid not null references public.hub_review_projects(id),
  kind text not null check (kind in ('master', 'composition')),
  revision_no integer not null check (revision_no > 0),
  previous_id uuid,
  entries jsonb not null check (public._hub_review_valid_entries(entries)),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default pg_catalog.transaction_timestamp() check (pg_catalog.isfinite(created_at)),
  unique (project_id, id),
  unique (project_id, kind, id),
  unique (project_id, kind, revision_no),
  foreign key (project_id, kind, previous_id) references public.hub_review_splits(project_id, kind, id),
  check (previous_id is distinct from id)
);
create index hub_review_splits_previous on public.hub_review_splits(project_id, kind, previous_id);
create index hub_review_splits_creator on public.hub_review_splits(created_by);

create table public.hub_review_signoffs (
  project_id uuid not null references public.hub_review_projects(id),
  revision_id uuid not null,
  user_id uuid not null references auth.users(id),
  created_at timestamptz not null default pg_catalog.transaction_timestamp() check (pg_catalog.isfinite(created_at)),
  primary key (revision_id, user_id),
  foreign key (project_id, revision_id) references public.hub_review_splits(project_id, id)
);
create index hub_review_signoffs_project on public.hub_review_signoffs(project_id, revision_id);
create index hub_review_signoffs_user on public.hub_review_signoffs(user_id);

-- Immutable history is protected even against accidental privileged updates.
create function public._hub_review_immutable() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  raise exception using errcode = '42501', message = 'Review history is immutable';
end;
$$;
create trigger hub_review_versions_immutable before update or delete on public.hub_review_versions
  for each row execute function public._hub_review_immutable();
create trigger hub_review_decisions_immutable before update or delete on public.hub_review_decisions
  for each row execute function public._hub_review_immutable();
create trigger hub_review_splits_immutable before update or delete on public.hub_review_splits
  for each row execute function public._hub_review_immutable();
create trigger hub_review_signoffs_immutable before update or delete on public.hub_review_signoffs
  for each row execute function public._hub_review_immutable();

create function public._hub_review_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_duration integer; v_parent public.hub_review_comments%rowtype;
begin
  if tg_table_name = 'hub_review_projects' then
    if new.id is distinct from old.id or new.owner_id is distinct from old.owner_id
       or new.created_at is distinct from old.created_at then
      raise exception using errcode = '42501', message = 'Project identity is immutable';
    end if;
  elsif tg_table_name = 'hub_review_members' then
    if tg_op in ('UPDATE', 'DELETE') then
      select p.owner_id into v_owner from public.hub_review_projects p where p.id = old.project_id;
      if old.user_id = v_owner then
        raise exception using errcode = '42501', message = 'The project owner cannot be changed or removed';
      end if;
      if tg_op = 'DELETE' then return old; end if;
      if new.project_id <> old.project_id or new.user_id <> old.user_id or new.created_at <> old.created_at then
        raise exception using errcode = '42501', message = 'Membership identity is immutable';
      end if;
    end if;
    select p.owner_id into v_owner from public.hub_review_projects p where p.id = new.project_id;
    if (new.role = 'owner') is distinct from (new.user_id = v_owner) then
      raise exception using errcode = '42501', message = 'Owner role is derived from the project';
    end if;
  elsif tg_table_name = 'hub_review_comments' then
    if tg_op = 'DELETE' then
      raise exception using errcode = '42501', message = 'Comment history is immutable';
    elsif tg_op = 'UPDATE' then
      if (pg_catalog.to_jsonb(new) - 'resolved') is distinct from (pg_catalog.to_jsonb(old) - 'resolved') then
        raise exception using errcode = '42501', message = 'Only comment resolution can change';
      end if;
    else
      select v.duration_ms into v_duration from public.hub_review_versions v
        where v.id = new.version_id and v.project_id = new.project_id;
      if v_duration is null or new.at_ms > v_duration or new.end_ms > v_duration then
        raise exception using errcode = '22023', message = 'Marker is outside the version duration';
      end if;
      if new.parent_id is not null then
        select c.* into v_parent from public.hub_review_comments c
          where c.id = new.parent_id and c.project_id = new.project_id and c.version_id = new.version_id;
        if not found or v_parent.parent_id is not null
           or new.at_ms is distinct from v_parent.at_ms or new.end_ms is distinct from v_parent.end_ms then
          raise exception using errcode = '22023', message = 'Replies must inherit a root marker on the same version';
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;
create trigger hub_review_project_guard before update on public.hub_review_projects
  for each row execute function public._hub_review_guard();
create trigger hub_review_member_guard before insert or update or delete on public.hub_review_members
  for each row execute function public._hub_review_guard();
create trigger hub_review_comment_guard before insert or update or delete on public.hub_review_comments
  for each row execute function public._hub_review_guard();

-- No recursive RLS: these fixed, definer queries read only review tables.
-- NULL auth.uid() must never match an owner or a membership.
create function public._hub_review_role(p_project uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when p.owner_id = auth.uid() then 'owner' else m.role end
  from public.hub_review_projects p
  left join public.hub_review_members m on m.project_id = p.id and m.user_id = auth.uid()
  where p.id = p_project and auth.uid() is not null
    and (p.owner_id = auth.uid() or m.user_id is not null)
$$;

-- All mutations, including revocation, acquire this same lock FIRST, then
-- re-read membership in a new statement. The no-op UPDATE also forces stale
-- REPEATABLE READ/SERIALIZABLE waiters to fail instead of retaining old authority.
create function public._hub_review_lock(p_project uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_role text;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_project is null then raise exception using errcode = '22023', message = 'Project is required'; end if;
  update public.hub_review_projects p set decision_revision = p.decision_revision where p.id = p_project;
  v_role := public._hub_review_role(p_project);
  if v_role is null then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  return v_role;
end;
$$;

create function public.hub_review_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(p) || pg_catalog.jsonb_build_object('role', public._hub_review_role(p.id))
    order by p.created_at desc, p.id), '[]'::jsonb) into result
  from public.hub_review_projects p where public._hub_review_role(p.id) is not null;
  return result;
end;
$$;

create function public.hub_review_workspace(p_project uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_role text; result jsonb;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_project is null then raise exception using errcode = '22023', message = 'Project is required'; end if;
  v_role := public._hub_review_role(p_project);
  if v_role is null then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  select pg_catalog.jsonb_build_object(
    'project', pg_catalog.to_jsonb(p), 'role', v_role,
    'versions', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', v.id, 'project_id', v.project_id, 'version_no', v.version_no, 'parent_id', v.parent_id,
      'duration_ms', v.duration_ms, 'summary', v.summary, 'created_by', v.created_by, 'created_at', v.created_at)
      order by v.version_no), '[]'::jsonb) from public.hub_review_versions v where v.project_id = p.id),
    'members', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'user_id', m.user_id, 'display_name', coalesce(n.display_name, 'Member'),
      'role', case when m.user_id = p.owner_id then 'owner' else m.role end)
      order by (m.user_id = p.owner_id) desc, m.created_at, m.user_id), '[]'::jsonb)
      from public.hub_review_members m left join public.hub_profiles n on n.id = m.user_id where m.project_id = p.id),
    'comments', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', c.id, 'version_id', c.version_id, 'author_id', c.author_id,
      'author_name', coalesce(n.display_name, 'Member'), 'at_ms', c.at_ms, 'end_ms', c.end_ms,
      'parent_id', c.parent_id, 'body', c.body, 'resolved', c.resolved, 'created_at', c.created_at)
      order by c.created_at, c.id), '[]'::jsonb) from public.hub_review_comments c
      left join public.hub_profiles n on n.id = c.author_id where c.project_id = p.id),
    'decisions', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', d.id, 'version_id', d.version_id, 'decision', d.decision, 'actor_id', d.actor_id,
      'actor_name', coalesce(n.display_name, 'Member'), 'created_at', d.created_at)
      order by d.revision_no), '[]'::jsonb) from public.hub_review_decisions d
      left join public.hub_profiles n on n.id = d.actor_id where d.project_id = p.id),
    'splits', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', s.id, 'project_id', s.project_id, 'kind', s.kind, 'revision_no', s.revision_no,
      'entries', s.entries, 'created_by', s.created_by, 'created_at', s.created_at,
      'signoffs', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'user_id', a.user_id, 'created_at', a.created_at) order by a.created_at, a.user_id), '[]'::jsonb)
        from public.hub_review_signoffs a where a.revision_id = s.id)) order by s.created_at, s.kind, s.revision_no), '[]'::jsonb)
      from public.hub_review_splits s where s.project_id = p.id)
  ) into result from public.hub_review_projects p where p.id = p_project;
  return result;
end;
$$;

create function public.hub_review_create(p_title text) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_title is null or pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 1 and 120 or p_title !~ '[^[:space:]]' then
    raise exception using errcode = '22023', message = 'Title must contain 1 to 120 characters';
  end if;
  insert into public.hub_review_projects(title, owner_id) values (pg_catalog.btrim(p_title), auth.uid()) returning id into v_id;
  insert into public.hub_review_members(project_id, user_id, role) values (v_id, auth.uid(), 'owner');
  return v_id;
end;
$$;

create function public.hub_review_member(p_project uuid, p_email text default null, p_user uuid default null,
  p_role text default null, p_remove boolean default false) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_role text; v_user uuid; v_owner uuid;
begin
  v_role := public._hub_review_lock(p_project);
  if v_role <> 'owner' then raise exception using errcode = '42501', message = 'Only the owner can manage members'; end if;
  if p_remove is null or (p_email is null) = (p_user is null) then
    raise exception using errcode = '22023', message = 'Specify exactly one email or existing member';
  end if;
  if p_remove then
    if p_user is null or p_role is not null then raise exception using errcode = '22023', message = 'Removal requires a user only'; end if;
    v_user := p_user;
  else
    if p_role is null or p_role not in ('editor','reviewer','listener') then
      raise exception using errcode = '22023', message = 'Invalid member role';
    end if;
    if p_email is not null then
      if pg_catalog.char_length(p_email) not between 3 and 254 or p_email <> pg_catalog.btrim(p_email)
         or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
        raise exception using errcode = '22023', message = 'Invalid email';
      end if;
      -- Equality, never LIKE/ILIKE or a prefix/claim-token invitation. Match the
      -- complete normalized email and require exactly one verified account.
      select u.id into v_user from auth.users u
        where pg_catalog.lower(u.email) = pg_catalog.lower(p_email) and u.email_confirmed_at is not null;
      if not found or (select pg_catalog.count(*) from auth.users u
          where pg_catalog.lower(u.email) = pg_catalog.lower(p_email) and u.email_confirmed_at is not null) <> 1 then
        raise exception using errcode = 'P0002', message = 'Verified account not found';
      end if;
    else
      v_user := p_user;
      if not exists (select 1 from public.hub_review_members m where m.project_id = p_project and m.user_id = v_user) then
        raise exception using errcode = 'P0002', message = 'Review member not found';
      end if;
    end if;
  end if;
  select p.owner_id into v_owner from public.hub_review_projects p where p.id = p_project;
  if v_user = v_owner then raise exception using errcode = '42501', message = 'The project owner cannot be changed or removed'; end if;
  if p_remove then
    delete from public.hub_review_members m where m.project_id = p_project and m.user_id = v_user;
    if not found then raise exception using errcode = 'P0002', message = 'Review member not found'; end if;
  else
    insert into public.hub_review_members(project_id, user_id, role) values (p_project, v_user, p_role)
      on conflict (project_id, user_id) do update set role = excluded.role;
  end if;
end;
$$;

create function public.hub_review_version(p_project uuid, p_file text, p_parent uuid, p_summary text, p_request_key uuid) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_role text; v_project public.hub_review_projects%rowtype; v_old public.hub_review_versions%rowtype;
  v_object storage.objects%rowtype; v_size numeric; v_seconds numeric; v_ms integer; v_id uuid; v_no integer;
begin
  v_role := public._hub_review_lock(p_project);
  if v_role not in ('owner','editor') then raise exception using errcode = '42501', message = 'Delivery requires owner or editor'; end if;
  if p_file is null or p_file !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(mp3|wav|flac|m4a|ogg|webm|aac)$'
     or p_summary is null or pg_catalog.char_length(p_summary) > 1000 or p_request_key is null then
    raise exception using errcode = '22023', message = 'Invalid version request';
  end if;
  select v.* into v_old from public.hub_review_versions v
    where v.project_id = p_project and v.created_by = auth.uid() and v.request_key = p_request_key;
  if found then
    if v_old.file is distinct from p_file or v_old.parent_id is distinct from p_parent or v_old.summary is distinct from p_summary then
      raise exception using errcode = '22023', message = 'Request key was already used with another payload';
    end if;
    return v_old.id;
  end if;
  select p.* into v_project from public.hub_review_projects p where p.id = p_project;
  if p_parent is distinct from v_project.latest_version_id then
    raise exception using errcode = '40001', message = 'Latest version changed; reload before delivering';
  end if;
  if exists (select 1 from public.hub_review_versions v where v.project_id = p_project and v.storage_owner_id = auth.uid() and v.file = p_file) then
    raise exception using errcode = '22023', message = 'This immutable mix is already attached';
  end if;
  select o.* into v_object from storage.objects o
    where o.bucket_id = 'hub-audio' and o.name = auth.uid()::text || '/' || p_file
      and o.owner_id = auth.uid()::text for share;
  if not found then raise exception using errcode = '22023', message = 'Owned audio object not found'; end if;
  if coalesce(v_object.metadata ->> 'size', '') !~ '^[0-9]{1,20}$'
     or coalesce(v_object.metadata ->> 'mimetype', '') not in ('audio/mpeg','audio/wav','audio/flac','audio/mp4','audio/ogg','audio/webm','audio/aac')
     or pg_catalog.char_length(coalesce(v_object.user_metadata ->> 'duration', '')) not between 1 and 100
     or coalesce(v_object.user_metadata ->> 'duration', '') !~ '^[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?$' then
    raise exception using errcode = '22023', message = 'Invalid stored audio metadata';
  end if;
  begin
    v_size := (v_object.metadata ->> 'size')::numeric;
    v_seconds := (v_object.user_metadata ->> 'duration')::numeric;
    if v_size <= 0 or v_size > 52428800 or v_seconds <= 0 or v_seconds > 2147483 then
      raise exception using errcode = '22023', message = 'Stored audio size or duration is outside limits';
    end if;
    -- Round up sub-millisecond durations; even a positive tiny mix has 1 ms.
    v_ms := pg_catalog.ceil(v_seconds * 1000)::integer;
  exception when numeric_value_out_of_range or invalid_text_representation then
    raise exception using errcode = '22023', message = 'Invalid stored audio size or duration';
  end;
  select coalesce(pg_catalog.max(v.version_no), 0) + 1 into v_no from public.hub_review_versions v where v.project_id = p_project;
  insert into public.hub_review_versions(project_id, version_no, parent_id, duration_ms, summary, created_by,
    storage_object_id, storage_owner_id, file, request_key)
  values (p_project, v_no, p_parent, v_ms, p_summary, auth.uid(), v_object.id, auth.uid(), p_file, p_request_key)
  returning id into v_id;
  update public.hub_review_projects set latest_version_id = v_id where id = p_project;
  return v_id;
end;
$$;

create function public.hub_review_comment(p_version uuid, p_body text, p_at_ms integer, p_end_ms integer default null, p_parent uuid default null) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_project uuid; v_duration integer; v_role text; v_parent public.hub_review_comments%rowtype; v_id uuid;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_version is null then raise exception using errcode = '22023', message = 'Version is required'; end if;
  select v.project_id, v.duration_ms into v_project, v_duration from public.hub_review_versions v where v.id = p_version;
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  v_role := public._hub_review_lock(v_project);
  if v_role not in ('owner','editor','reviewer') then raise exception using errcode = '42501', message = 'Listener cannot comment'; end if;
  if p_body is null or pg_catalog.char_length(pg_catalog.btrim(p_body)) not between 1 and 4000 or p_body !~ '[^[:space:]]' then
    raise exception using errcode = '22023', message = 'Comment must contain 1 to 4000 characters';
  end if;
  if p_parent is not null then
    select c.* into v_parent from public.hub_review_comments c where c.id = p_parent and c.project_id = v_project and c.version_id = p_version;
    if not found or v_parent.parent_id is not null then
      raise exception using errcode = '22023', message = 'Reply parent must be a root on the same version';
    end if;
    p_at_ms := v_parent.at_ms;
    p_end_ms := v_parent.end_ms;
  end if;
  if p_at_ms is null or p_at_ms < 0 or p_at_ms > v_duration
     or (p_end_ms is not null and (p_end_ms <= p_at_ms or p_end_ms > v_duration)) then
    raise exception using errcode = '22023', message = 'Marker is outside the version duration';
  end if;
  insert into public.hub_review_comments(project_id, version_id, author_id, at_ms, end_ms, parent_id, body)
    values (v_project, p_version, auth.uid(), p_at_ms, p_end_ms, p_parent, pg_catalog.btrim(p_body)) returning id into v_id;
  return v_id;
end;
$$;

create function public.hub_review_resolve(p_comment uuid, p_resolved boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_comment public.hub_review_comments%rowtype; v_role text;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_comment is null then raise exception using errcode = '22023', message = 'Comment is required'; end if;
  select c.* into v_comment from public.hub_review_comments c where c.id = p_comment;
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  v_role := public._hub_review_lock(v_comment.project_id);
  if v_role not in ('owner','editor') and not (v_role = 'reviewer' and v_comment.author_id = auth.uid()) then
    raise exception using errcode = '42501', message = 'Cannot resolve this comment';
  end if;
  if p_resolved is null then raise exception using errcode = '22023', message = 'Resolution is required'; end if;
  update public.hub_review_comments set resolved = p_resolved where id = p_comment;
end;
$$;

create function public.hub_review_decide(p_version uuid, p_decision text, p_revision integer) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_project uuid; v_role text; v_current integer;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_version is null then raise exception using errcode = '22023', message = 'Version is required'; end if;
  select v.project_id into v_project from public.hub_review_versions v where v.id = p_version;
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  v_role := public._hub_review_lock(v_project);
  if v_role <> 'owner' then raise exception using errcode = '42501', message = 'Only the owner can decide'; end if;
  if p_decision is null or p_decision not in ('approved','changes_requested') or p_revision is null or p_revision < 0 then
    raise exception using errcode = '22023', message = 'Invalid decision';
  end if;
  select p.decision_revision into v_current from public.hub_review_projects p where p.id = v_project;
  if p_revision <> v_current then raise exception using errcode = '40001', message = 'Decision changed; reload before deciding'; end if;
  insert into public.hub_review_decisions(project_id, version_id, revision_no, decision, actor_id)
    values (v_project, p_version, v_current + 1, p_decision, auth.uid());
  update public.hub_review_projects set decision_revision = v_current + 1,
    approved_version_id = case when p_decision = 'approved' then p_version
      when approved_version_id = p_version then null else approved_version_id end where id = v_project;
end;
$$;

create function public.hub_review_split(p_project uuid, p_kind text, p_entries jsonb, p_previous uuid default null) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_role text; v_latest uuid; v_no integer; v_id uuid;
begin
  v_role := public._hub_review_lock(p_project);
  if v_role <> 'owner' then raise exception using errcode = '42501', message = 'Only the owner can revise splits'; end if;
  if p_kind is null or p_kind not in ('master','composition') or not public._hub_review_valid_entries(p_entries) then
    raise exception using errcode = '22023', message = 'Invalid split; unique named parties must total 10000 basis points';
  end if;
  if exists (select 1 from pg_catalog.jsonb_array_elements(p_entries) e
    where not exists (select 1 from public.hub_review_members m where m.project_id = p_project and m.user_id = (e.value ->> 'user_id')::uuid)) then
    raise exception using errcode = '22023', message = 'All split parties must be active project members';
  end if;
  select s.id, s.revision_no into v_latest, v_no from public.hub_review_splits s
    where s.project_id = p_project and s.kind = p_kind order by s.revision_no desc limit 1;
  if p_previous is distinct from v_latest then raise exception using errcode = '40001', message = 'Split revision changed; reload before revising'; end if;
  -- JSON UUIDs must use the same canonical spelling as signoff.user_id, so
  -- clients can compare them directly even if an input used uppercase hex.
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_set(e.value, '{user_id}',
    pg_catalog.to_jsonb((e.value ->> 'user_id')::uuid::text)) order by e.ordinality)
    into p_entries from pg_catalog.jsonb_array_elements(p_entries) with ordinality e;
  insert into public.hub_review_splits(project_id, kind, revision_no, previous_id, entries, created_by)
    values (p_project, p_kind, coalesce(v_no, 0) + 1, v_latest, p_entries, auth.uid()) returning id into v_id;
  -- No signoffs are copied: every revision requires fresh consent.
  return v_id;
end;
$$;

create function public.hub_review_sign(p_revision uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_split public.hub_review_splits%rowtype;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_revision is null then raise exception using errcode = '22023', message = 'Split revision is required'; end if;
  select s.* into v_split from public.hub_review_splits s where s.id = p_revision;
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  perform public._hub_review_lock(v_split.project_id);
  if not exists (select 1 from pg_catalog.jsonb_array_elements(v_split.entries) e where (e.value ->> 'user_id')::uuid = auth.uid()) then
    raise exception using errcode = '42501', message = 'Only a named party can sign for themselves';
  end if;
  if exists (select 1 from public.hub_review_splits s
    where s.project_id = v_split.project_id and s.kind = v_split.kind and s.revision_no > v_split.revision_no) then
    raise exception using errcode = '40001', message = 'Only the latest split revision can be signed';
  end if;
  insert into public.hub_review_signoffs(project_id, revision_id, user_id) values (v_split.project_id, p_revision, auth.uid())
    on conflict (revision_id, user_id) do nothing;
end;
$$;

create function public.hub_review_media(p_version uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_version public.hub_review_versions%rowtype;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_version is null then raise exception using errcode = '22023', message = 'Version is required'; end if;
  select v.* into v_version from public.hub_review_versions v where v.id = p_version;
  if not found or public._hub_review_role(v_version.project_id) is null then
    raise exception using errcode = 'P0002', message = 'Review resource not found';
  end if;
  return pg_catalog.jsonb_build_object('owner_id', v_version.storage_owner_id, 'file', v_version.file);
end;
$$;


alter table public.hub_review_projects enable row level security;
alter table public.hub_review_members enable row level security;
alter table public.hub_review_versions enable row level security;
alter table public.hub_review_comments enable row level security;
alter table public.hub_review_decisions enable row level security;
alter table public.hub_review_splits enable row level security;
alter table public.hub_review_signoffs enable row level security;

revoke all on public.hub_review_projects, public.hub_review_members, public.hub_review_versions,
  public.hub_review_comments, public.hub_review_decisions, public.hub_review_splits, public.hub_review_signoffs
  from public, anon, authenticated;
grant select on public.hub_review_projects, public.hub_review_members, public.hub_review_comments,
  public.hub_review_decisions, public.hub_review_splits, public.hub_review_signoffs to authenticated;
grant select (id, project_id, version_no, parent_id, duration_ms, summary, created_by, created_at)
  on public.hub_review_versions to authenticated;

create policy "Review members read projects" on public.hub_review_projects for select to authenticated
  using (public._hub_review_role(id) is not null);
create policy "Review members read members" on public.hub_review_members for select to authenticated
  using (public._hub_review_role(project_id) is not null);
create policy "Review members read versions" on public.hub_review_versions for select to authenticated
  using (public._hub_review_role(project_id) is not null);
create policy "Review members read comments" on public.hub_review_comments for select to authenticated
  using (public._hub_review_role(project_id) is not null);
create policy "Review members read decisions" on public.hub_review_decisions for select to authenticated
  using (public._hub_review_role(project_id) is not null);
create policy "Review members read splits" on public.hub_review_splits for select to authenticated
  using (public._hub_review_role(project_id) is not null);
create policy "Review members read signoffs" on public.hub_review_signoffs for select to authenticated
  using (public._hub_review_role(project_id) is not null);

-- Deliberately add NO Storage policies. Cross-owner SELECT would also permit
-- client-chosen signing lifetimes and copy-source reads under existing INSERT
-- permissions. Members obtain a locator through hub_review_media; only the web
-- backend signs short-lived URLs with server-only credentials. The baseline
-- owner's Storage SELECT and upload policies remain untouched.

-- Explicit ACLs also override Supabase installations with permissive defaults.
revoke all on function public._hub_review_valid_entries(jsonb), public._hub_review_immutable(),
  public._hub_review_guard(), public._hub_review_role(uuid), public._hub_review_lock(uuid),
  public.hub_review_list(), public.hub_review_workspace(uuid),
  public.hub_review_create(text), public.hub_review_member(uuid,text,uuid,text,boolean),
  public.hub_review_version(uuid,text,uuid,text,uuid), public.hub_review_comment(uuid,text,integer,integer,uuid),
  public.hub_review_resolve(uuid,boolean), public.hub_review_decide(uuid,text,integer),
  public.hub_review_split(uuid,text,jsonb,uuid), public.hub_review_sign(uuid), public.hub_review_media(uuid)
  from public, anon, authenticated;
grant execute on function public._hub_review_role(uuid),
  public.hub_review_list(), public.hub_review_workspace(uuid), public.hub_review_create(text),
  public.hub_review_member(uuid,text,uuid,text,boolean), public.hub_review_version(uuid,text,uuid,text,uuid),
  public.hub_review_comment(uuid,text,integer,integer,uuid), public.hub_review_resolve(uuid,boolean),
  public.hub_review_decide(uuid,text,integer), public.hub_review_split(uuid,text,jsonb,uuid),
  public.hub_review_sign(uuid), public.hub_review_media(uuid) to authenticated;

-- END EXACT REVIEW DDL (e9bb3ce)

-- PostgREST receives this only if the entire setup commits successfully.
notify pgrst, 'reload schema';
commit;
