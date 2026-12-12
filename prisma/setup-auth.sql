-- Explicit, repeatable Auth setup for the existing Prisma-shaped public.hub_profiles.
-- Run as the Supabase database administrator (normally postgres):
--   psql -v ON_ERROR_STOP=1 -f prisma/setup-auth.sql
-- This is not a Prisma migration: it creates no migration history, tables, enums,
-- accounts, profile backfill, review/storage objects or policies on other tables.
-- Existing accounts without profiles complete onboarding in the normal UI.
-- Unexpected schema/policies or invalid profile data abort the entire transaction.
-- Review reported rows manually; never delete/reset data just to apply this script.

begin;
set local search_path = '';
set local lock_timeout = '10s';

-- Validate before taking locks or changing anything. The deliberately partial
-- Prisma model must already exist; this script must not resurrect old baselines.
do $$
declare
  problem text;
begin
  if not exists (select 1 from pg_catalog.pg_roles
      where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'Run Auth setup as the database administrator with BYPASSRLS (normally postgres)'
      using hint = 'The trigger-only SECURITY DEFINER functions must be owned by a trusted administrator able to read Auth and bypass profile RLS.';
  end if;
  if pg_catalog.to_regclass('public.hub_profiles') is null
    or pg_catalog.to_regclass('auth.users') is null
    or pg_catalog.to_regprocedure('auth.uid()') is null then
    raise exception 'Auth setup requires public.hub_profiles, auth.users and auth.uid()'
      using hint = 'Use the existing Supabase project and the table matching prisma/schema.prisma; do not reset the database.';
  end if;
  if not exists (select 1 from pg_catalog.pg_class
    where oid = 'public.hub_profiles'::regclass and relkind = 'r' and not relispartition) then
    raise exception 'public.hub_profiles must be an ordinary, non-partitioned table';
  end if;
  if (select pg_catalog.array_agg(e.enumlabel::text order by e.enumsortorder)
      from pg_catalog.pg_enum e join pg_catalog.pg_type t on t.oid = e.enumtypid
      join pg_catalog.pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public' and t.typname = 'HubRole')
    is distinct from array['Artist','Producer','Sound engineer','Songwriter','DJ','Manager','Label','Music fan']::text[] then
    raise exception 'public."HubRole" must contain exactly the eight labels, in order, in prisma/schema.prisma'
      using hint = 'Inspect the existing enum; this setup does not rewrite role types or infer roles.';
  end if;
  select pg_catalog.string_agg(expected.name, ', ' order by expected.name) into problem
  from (values ('id','uuid'), ('email','text'), ('display_name','text'),
    ('roles','public."HubRole"[]'), ('default_role','public."HubRole"'),
    ('genre','text'), ('bio','text'), ('created_at','timestamp with time zone'),
    ('updated_at','timestamp with time zone')) expected(name, type_name)
  left join pg_catalog.pg_attribute a
    on a.attrelid = 'public.hub_profiles'::regclass and a.attname = expected.name and not a.attisdropped
  where a.attnum is null or a.atttypid <> pg_catalog.to_regtype(expected.type_name)
    or a.attgenerated <> '' or a.attidentity <> ''
    or (expected.name in ('created_at','updated_at') and a.atttypmod not in (-1,6));
  if problem is not null or (select pg_catalog.count(*) from pg_catalog.pg_attribute
      where attrelid = 'public.hub_profiles'::regclass and attnum > 0 and not attisdropped) <> 9 then
    raise exception 'hub_profiles does not match prisma/schema.prisma (missing/incompatible columns: %)', coalesce(problem, 'unexpected extra columns')
      using hint = 'Expected id, email, display_name, roles HubRole[], default_role HubRole, genre, bio, created_at and updated_at. No columns are converted or dropped automatically.';
  end if;
  if not exists (select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.hub_profiles'::regclass and contype = 'p'
      and conkey = array[(select attnum from pg_catalog.pg_attribute
        where attrelid = 'public.hub_profiles'::regclass and attname = 'id')]::smallint[]) then
    raise exception 'hub_profiles requires its Prisma primary key on id';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_roles
      where rolname in ('anon','authenticated','service_role')) <> 3 then
    raise exception 'Auth setup requires Supabase roles anon, authenticated and service_role';
  end if;
end;
$$;

-- Keep Auth writes and profile writes stable through validation/normalization.
-- A busy database fails after 10s rather than waiting indefinitely; retry later.
lock table auth.users in share row exclusive mode;
lock table public.hub_profiles in access exclusive mode;

do $$
declare
  problem text;
  bad_id uuid;
  reason text;
begin
  select pg_catalog.string_agg(policyname, ', ' order by policyname) into problem
  from pg_catalog.pg_policies where schemaname = 'public' and tablename = 'hub_profiles'
    and policyname not in ('Hub read own profile','Hub insert own profile','Hub edit own profile');
  if problem is not null then
    raise exception 'Unexpected hub_profiles policies: %', problem
      using hint = 'Inspect and explicitly resolve these policies first. Permissive policies combine with OR and could leak profiles.';
  end if;
  select pg_catalog.string_agg(tgname, ', ' order by tgname) into problem
  from pg_catalog.pg_trigger where tgrelid = 'public.hub_profiles'::regclass and not tgisinternal
    and tgname <> '_hub_profile_guard';
  if problem is not null then
    raise exception 'Unexpected hub_profiles triggers: %', problem
      using hint = 'Review these triggers before applying setup; they are not removed automatically.';
  end if;
  select pg_catalog.string_agg(conname, ', ') into problem
  from pg_catalog.pg_constraint where conrelid = 'public.hub_profiles'::regclass
    and conname in ('hub_profiles_auth_email_check','hub_profiles_auth_name_check',
      'hub_profiles_auth_roles_check','hub_profiles_auth_default_role_check',
      'hub_profiles_auth_genre_check','hub_profiles_auth_bio_check') and contype <> 'c';
  if problem is not null then
    raise exception 'Managed profile CHECK names conflict with non-CHECK constraints: %', problem
      using hint = 'Inspect these constraints manually; setup will not drop unrelated constraints.';
  end if;
  -- Existing matching cascade FKs are reused, not duplicated. Conflicting FKs
  -- require an explicit administrator decision rather than silent replacement.
  select pg_catalog.string_agg(c.conname, ', ') into problem
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.hub_profiles'::regclass and c.contype = 'f'
    and (select attnum from pg_catalog.pg_attribute where attrelid = c.conrelid and attname = 'id') = any(c.conkey)
    and not (c.conkey = array[(select attnum from pg_catalog.pg_attribute where attrelid = c.conrelid and attname = 'id')]::smallint[]
      and c.confrelid = 'auth.users'::regclass
      and c.confkey = array[(select attnum from pg_catalog.pg_attribute where attrelid = 'auth.users'::regclass and attname = 'id')]::smallint[]
      and c.confdeltype = 'c' and c.confupdtype = 'a' and not c.condeferrable);
  if problem is not null then
    raise exception 'Incompatible profile identity foreign keys: %', problem
      using hint = 'Expected id -> auth.users(id), ON DELETE CASCADE, ON UPDATE NO ACTION, NOT DEFERRABLE. Review these constraints manually.';
  end if;

  select p.id, case
    when u.id is null then 'profile id has no matching auth.users account'
    when u.email is null or pg_catalog.btrim(u.email) = '' then 'Auth account has no usable email'
    when p.display_name is null or pg_catalog.char_length(p.display_name) not between 1 and 60
      or p.display_name !~ '[^[:space:]]' then 'display_name must contain non-whitespace text, at most 60 characters'
    when p.roles is null or pg_catalog.cardinality(p.roles) not between 1 and 8
      or pg_catalog.array_ndims(p.roles) <> 1 or pg_catalog.array_lower(p.roles,1) <> 1
      or (select pg_catalog.count(distinct r) from pg_catalog.unnest(p.roles) r) <> pg_catalog.cardinality(p.roles)
      then 'roles must be a one-dimensional, 1-based selection of 1..8 distinct non-NULL roles'
    when p.default_role is null or not (p.default_role = any(p.roles)) then 'default_role must be explicitly selected in roles'
    when p.genre is null or pg_catalog.char_length(p.genre) > 80 then 'genre must be non-NULL and at most 80 characters'
    when p.bio is null or pg_catalog.char_length(p.bio) > 400 then 'bio must be non-NULL and at most 400 characters'
    end into bad_id, reason
  from public.hub_profiles p left join auth.users u on u.id = p.id
  where u.id is null or u.email is null or pg_catalog.btrim(u.email) = ''
    or p.display_name is null or pg_catalog.char_length(p.display_name) not between 1 and 60 or p.display_name !~ '[^[:space:]]'
    or p.roles is null or pg_catalog.cardinality(p.roles) not between 1 and 8
    or pg_catalog.array_ndims(p.roles) <> 1 or pg_catalog.array_lower(p.roles,1) <> 1
    or (select pg_catalog.count(distinct r) from pg_catalog.unnest(p.roles) r) <> pg_catalog.cardinality(p.roles)
    or p.default_role is null or not (p.default_role = any(p.roles))
    or p.genre is null or pg_catalog.char_length(p.genre) > 80 or p.bio is null or pg_catalog.char_length(p.bio) > 400
  order by p.id limit 1;
  if reason is not null then
    raise exception 'Invalid existing profile %: %', bad_id, reason
      using hint = 'Correct the reported row deliberately and rerun. Setup never deletes profiles, guesses roles, or changes onboarding fields.';
  end if;
  select u.email into problem from public.hub_profiles p join auth.users u on u.id = p.id
    group by u.email having pg_catalog.count(*) > 1 limit 1;
  if found then
    raise exception 'Multiple existing profiles would have the same Auth-derived email'
      using hint = 'Resolve the duplicate Auth identities manually; hub_profiles.email must remain unique.';
  end if;
end;
$$;

-- Only these managed triggers are replaced; unrelated Auth triggers are left alone.
drop trigger if exists _hub_profile_guard on public.hub_profiles;
drop trigger if exists _hub_profile_from_auth on auth.users;
drop trigger if exists _hub_profile_sync_email on auth.users;

-- Preserve all onboarding fields and already-correct timestamps. Normalize only
-- Auth-derived email/creation time or missing timestamps; never update auth.users.
do $$
begin
  update public.hub_profiles p set email = u.email,
    created_at = coalesce(u.created_at, p.created_at, pg_catalog.transaction_timestamp()),
    updated_at = coalesce(p.updated_at, u.updated_at, u.created_at, pg_catalog.transaction_timestamp())
  from auth.users u where u.id = p.id and (
    p.email is distinct from u.email
    or p.created_at is distinct from coalesce(u.created_at, p.created_at, pg_catalog.transaction_timestamp())
    or p.updated_at is null);
exception when unique_violation then
  raise exception 'Auth-derived profile email normalization conflicts with an existing unique value'
    using hint = 'Inspect profile/Auth email mappings and unique constraints. No changes were committed; resolve the conflict manually and rerun.';
end;
$$;

alter table public.hub_profiles
  alter column id drop default,
  alter column email drop default,
  alter column display_name drop default,
  alter column roles drop default,
  alter column default_role drop default,
  alter column genre set default '',
  alter column bio set default '',
  alter column created_at set default pg_catalog.now(),
  alter column updated_at set default pg_catalog.now(),
  alter column email set not null,
  alter column display_name set not null,
  alter column roles set not null,
  alter column default_role set not null,
  alter column genre set not null,
  alter column bio set not null,
  alter column created_at set not null,
  alter column updated_at set not null;

-- Rebuild only our named CHECKs, so a preexisting weaker definition cannot be
-- trusted accidentally. Repeated runs leave exactly one of each managed check.
alter table public.hub_profiles
  drop constraint if exists hub_profiles_auth_email_check,
  drop constraint if exists hub_profiles_auth_name_check,
  drop constraint if exists hub_profiles_auth_roles_check,
  drop constraint if exists hub_profiles_auth_default_role_check,
  drop constraint if exists hub_profiles_auth_genre_check,
  drop constraint if exists hub_profiles_auth_bio_check;
alter table public.hub_profiles
  add constraint hub_profiles_auth_email_check check ((pg_catalog.btrim(email) <> '') is true),
  add constraint hub_profiles_auth_name_check check ((pg_catalog.char_length(display_name) between 1 and 60 and display_name ~ '[^[:space:]]') is true),
  add constraint hub_profiles_auth_roles_check check ((
    pg_catalog.array_ndims(roles) = 1 and pg_catalog.array_lower(roles,1) = 1
    and pg_catalog.cardinality(roles) between 1 and 8
    -- Enum membership counting also rejects duplicates and NULL elements,
    -- without a mutable helper function or a subquery in a CHECK constraint.
    and pg_catalog.cardinality(roles) = (
      ('Artist'::public."HubRole" = any(roles))::integer +
      ('Producer'::public."HubRole" = any(roles))::integer +
      ('Sound engineer'::public."HubRole" = any(roles))::integer +
      ('Songwriter'::public."HubRole" = any(roles))::integer +
      ('DJ'::public."HubRole" = any(roles))::integer +
      ('Manager'::public."HubRole" = any(roles))::integer +
      ('Label'::public."HubRole" = any(roles))::integer +
      ('Music fan'::public."HubRole" = any(roles))::integer)
    ) is true),
  add constraint hub_profiles_auth_default_role_check check ((default_role = any(roles)) is true),
  add constraint hub_profiles_auth_genre_check check ((pg_catalog.char_length(genre) <= 80) is true),
  add constraint hub_profiles_auth_bio_check check ((pg_catalog.char_length(bio) <= 400) is true);

do $$
declare c record;
begin
  if not exists (select 1 from pg_catalog.pg_constraint
      where conrelid = 'public.hub_profiles'::regclass and contype = 'f'
        and conkey = array[(select attnum from pg_catalog.pg_attribute
          where attrelid = 'public.hub_profiles'::regclass and attname = 'id')]::smallint[]
        and confrelid = 'auth.users'::regclass) then
    alter table public.hub_profiles add constraint hub_profiles_id_fkey
      foreign key (id) references auth.users(id) on delete cascade;
  end if;
  for c in select conname from pg_catalog.pg_constraint
    where conrelid = 'public.hub_profiles'::regclass and contype = 'f' and not convalidated
      and confrelid = 'auth.users'::regclass
  loop
    execute pg_catalog.format('alter table public.hub_profiles validate constraint %I', c.conname);
  end loop;
  if pg_catalog.to_regclass('public.hub_profiles_email_key') is not null and not exists (
    select 1 from pg_catalog.pg_index i where i.indexrelid = pg_catalog.to_regclass('public.hub_profiles_email_key')
      and i.indrelid = 'public.hub_profiles'::regclass and i.indisunique and i.indisvalid and i.indisready
      and i.indnkeyatts = 1 and i.indexprs is null and i.indpred is null
      and i.indkey[0] = (select attnum from pg_catalog.pg_attribute where attrelid = i.indrelid and attname = 'email')
  ) then
    raise exception 'public.hub_profiles_email_key exists but is not a valid unique email index'
      using hint = 'Inspect the conflicting object; setup will not drop or silently trust it.';
  end if;
end;
$$;
create unique index if not exists hub_profiles_email_key on public.hub_profiles(email);

create or replace function public._hub_profile_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  account_email text;
  account_created_at timestamptz;
begin
  if tg_op = 'UPDATE' and new.id is distinct from old.id then
    raise exception 'Profile identity cannot change' using errcode = '23514';
  end if;
  if new.roles is null or pg_catalog.cardinality(new.roles) not between 1 and 8
    or pg_catalog.array_ndims(new.roles) <> 1 or pg_catalog.array_lower(new.roles,1) <> 1
    or (select pg_catalog.count(distinct r) from pg_catalog.unnest(new.roles) r) <> pg_catalog.cardinality(new.roles) then
    raise exception 'Select 1..8 distinct, non-NULL roles in a one-dimensional, 1-based array' using errcode = '23514';
  end if;
  if new.default_role is null or not (new.default_role = any(new.roles)) then
    raise exception 'An explicit default_role from the selected roles is required' using errcode = '23514';
  end if;
  select u.email, u.created_at into account_email, account_created_at
    from auth.users u where u.id = new.id for share;
  if not found then
    raise exception 'Profile requires an existing Auth account' using errcode = '23503';
  end if;
  if account_email is null or pg_catalog.btrim(account_email) = '' then
    raise exception 'Profile requires an Auth account email' using errcode = '23514';
  end if;
  new.email := account_email;
  if tg_op = 'INSERT' then
    new.created_at := coalesce(account_created_at, pg_catalog.transaction_timestamp());
  else
    new.created_at := old.created_at;
  end if;
  new.updated_at := pg_catalog.transaction_timestamp();
  return new;
end;
$$;

create or replace function public._hub_profile_from_auth() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  metadata jsonb := new.raw_user_meta_data;
  selected_roles public."HubRole"[];
begin
  -- Missing or arbitrary OAuth metadata is not an instruction to invent a role.
  if new.email is null or pg_catalog.btrim(new.email) = ''
    or pg_catalog.jsonb_typeof(metadata) is distinct from 'object' then
    return new;
  end if;
  if pg_catalog.jsonb_typeof(metadata -> 'display_name') is distinct from 'string'
    or pg_catalog.jsonb_typeof(metadata -> 'roles') is distinct from 'array'
    or pg_catalog.jsonb_typeof(metadata -> 'default_role') is distinct from 'string'
    or (metadata ? 'genre' and pg_catalog.jsonb_typeof(metadata -> 'genre') is distinct from 'string')
    or (metadata ? 'bio' and pg_catalog.jsonb_typeof(metadata -> 'bio') is distinct from 'string') then
    return new;
  end if;
  if pg_catalog.jsonb_array_length(metadata -> 'roles') not between 1 and 8
    or exists (select 1 from pg_catalog.jsonb_array_elements(metadata -> 'roles') r(value)
      where pg_catalog.jsonb_typeof(r.value) is distinct from 'string') then
    return new;
  end if;
  select pg_catalog.array_agg((r.value #>> '{}')::public."HubRole" order by r.ordinality)
    into selected_roles from pg_catalog.jsonb_array_elements(metadata -> 'roles') with ordinality r(value, ordinality);
  insert into public.hub_profiles(id,display_name,roles,default_role,genre,bio)
    values (new.id, metadata ->> 'display_name', selected_roles,
      (metadata ->> 'default_role')::public."HubRole",
      coalesce(metadata ->> 'genre',''), coalesce(metadata ->> 'bio',''));
  return new;
exception
  -- The subtransaction rolls back the profile INSERT, not the Auth signup.
  -- Infrastructure/permission errors deliberately remain visible to operators.
  when data_exception or integrity_constraint_violation then return new;
end;
$$;

create or replace function public._hub_profile_sync_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.hub_profiles set email = new.email where id = new.id;
  return new;
end;
$$;

-- CREATE OR REPLACE preserves an existing owner; explicitly use the trusted
-- administrator that passed the BYPASSRLS preflight, even on an existing setup.
alter function public._hub_profile_guard() owner to current_user;
alter function public._hub_profile_from_auth() owner to current_user;
alter function public._hub_profile_sync_email() owner to current_user;
revoke all on function public._hub_profile_guard() from public, anon, authenticated, service_role;
revoke all on function public._hub_profile_from_auth() from public, anon, authenticated, service_role;
revoke all on function public._hub_profile_sync_email() from public, anon, authenticated, service_role;

create trigger _hub_profile_guard before insert or update on public.hub_profiles
  for each row execute function public._hub_profile_guard();
create trigger _hub_profile_from_auth after insert on auth.users
  for each row execute function public._hub_profile_from_auth();
create trigger _hub_profile_sync_email after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public._hub_profile_sync_email();

grant usage on schema public to authenticated;
revoke all on table public.hub_profiles from public, anon, authenticated;
-- Table-level REVOKE alone does not remove preexisting column-level grants.
revoke all (id,email,display_name,roles,default_role,genre,bio,created_at,updated_at)
  on table public.hub_profiles from public, anon, authenticated;
grant select, insert, update on table public.hub_profiles to authenticated;
alter table public.hub_profiles enable row level security;

drop policy if exists "Hub read own profile" on public.hub_profiles;
create policy "Hub read own profile" on public.hub_profiles for select to authenticated
  using ((select auth.uid()) = id);
drop policy if exists "Hub insert own profile" on public.hub_profiles;
create policy "Hub insert own profile" on public.hub_profiles for insert to authenticated
  with check ((select auth.uid()) = id);
drop policy if exists "Hub edit own profile" on public.hub_profiles;
create policy "Hub edit own profile" on public.hub_profiles for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- Inherited grants cannot be revoked from these roles directly. Fail rather
-- than claim isolation if a nonstandard role hierarchy still grants access.
do $$
begin
  if pg_catalog.has_table_privilege('anon','public.hub_profiles','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    or pg_catalog.has_any_column_privilege('anon','public.hub_profiles','SELECT,INSERT,UPDATE,REFERENCES')
    or pg_catalog.has_table_privilege('authenticated','public.hub_profiles','DELETE,TRUNCATE,REFERENCES,TRIGGER') then
    raise exception 'Unexpected inherited profile privileges remain for anon or authenticated'
      using hint = 'Review role memberships and inherited grants. All changes in this setup will be rolled back.';
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
