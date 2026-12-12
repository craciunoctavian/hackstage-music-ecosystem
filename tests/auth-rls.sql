-- Run: psql -v ON_ERROR_STOP=1 -f tests/auth-rls.sql
-- As an administrator in a DISPOSABLE LOCAL Supabase-shaped database, after
-- creating the table/enum matching prisma/schema.prisma and explicitly applying
-- prisma/setup-auth.sql (repeat application should also succeed).
-- Required Supabase stubs: anon/authenticated/service_role, auth.users (including
-- email, raw_user_meta_data and timestamps), and auth.uid() reading the JWT sub.
-- Review/plugin objects are optional. No hosted database or passwords needed.
-- Everything in this fixture rolls back, including Auth users and helper functions.
-- Standalone setup does not backfill profiles or infer roles for existing accounts.
-- The optional legacy-upgrade sentinel below is not a setup prerequisite; leave
-- id 81000000-0000-4000-8000-000000000009 unused in a fresh local fixture.
begin;

create temporary table auth_fixture_assertions(label text not null);
grant select, insert on pg_temp.auth_fixture_assertions to authenticated, anon;
create temporary table auth_fixture_policies as select * from pg_catalog.pg_policies;

create function pg_temp.auth_assert(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'Assertion failed: %', p_label; end if;
  insert into pg_temp.auth_fixture_assertions values (p_label);
end;
$$;
-- Invoker-only dynamic SQL, confined to the disposable test fixture.
create function pg_temp.auth_throws(p_sql text, p_state text, p_label text) returns void language plpgsql as $$
declare actual text;
begin
  begin execute p_sql;
  exception when others then
    get stacked diagnostics actual = returned_sqlstate;
    if actual <> p_state then raise exception '%: expected %, got % (%)', p_label, p_state, actual, sqlerrm; end if;
    insert into pg_temp.auth_fixture_assertions values (p_label);
    return;
  end;
  raise exception '%: expected %, but succeeded', p_label, p_state;
end;
$$;

select pg_temp.auth_assert((select relrowsecurity from pg_catalog.pg_class where oid = 'public.hub_profiles'::regclass), 'profile RLS enabled');
select pg_temp.auth_assert((select pg_catalog.count(*) = 3 from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('_hub_profile_guard','_hub_profile_from_auth','_hub_profile_sync_email')
    and p.prosecdef and 'search_path=""' = any(p.proconfig)
    and not pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
    and not pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
    and not pg_catalog.has_function_privilege('service_role', p.oid, 'EXECUTE')
    and not exists (select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
      where a.grantee = 0 and a.privilege_type = 'EXECUTE')), 'three locked-down trigger-only definer functions');
select pg_temp.auth_assert(pg_catalog.enum_range(null::public."HubRole")::text[] =
  array['Artist','Producer','Sound engineer','Songwriter','DJ','Manager','Label','Music fan'], 'all eight exact REST role labels');
select pg_temp.auth_assert(not exists (
  select 1 from public.hub_profiles p left join auth.users u on u.id = p.id
  where u.id is null or p.email is distinct from u.email or p.created_at is null or p.updated_at is null
    or p.default_role is null or not (p.default_role = any(p.roles))
), 'existing/backfilled profiles retain Auth identity and valid required fields');

do $$
begin
  if exists (select 1 from auth.users where id = '81000000-0000-4000-8000-000000000009'
    and email = 'auth-legacy@example.invalid') then
    perform pg_temp.auth_assert((select display_name = 'Legacy' and email = 'auth-legacy@example.invalid'
      and roles::text[] = array['Producer','Artist'] and default_role = 'Producer'
      and created_at = '2020-01-01Z'::timestamptz and updated_at = '2020-02-01Z'::timestamptz
      from public.hub_profiles where id = '81000000-0000-4000-8000-000000000009'), 'pre-upgrade row survives with first role default and Auth timestamps');
  else
    raise notice 'Backfill sentinel absent: seed the documented legacy row before the upgrade to test exact backfill values';
  end if;
end;
$$;

insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  ('81000000-0000-4000-8000-000000000001','auth-owner@example.invalid',now(),'{}',
    '{"display_name":"Registration","roles":["Artist","Sound engineer"],"default_role":"Sound engineer","genre":"","bio":"","email":"forged@example.invalid","role":"service_role","created_at":"1900-01-01"}',
    '2021-01-01Z','2021-02-01Z'),
  ('81000000-0000-4000-8000-000000000002','auth-outsider@example.invalid',now(),'{}','{}',now(),now()),
  ('81000000-0000-4000-8000-000000000003','auth-oauth@example.invalid',now(),'{}','{"full_name":"OAuth Name","avatar_url":"https://example.invalid/avatar"}',now(),now()),
  ('81000000-0000-4000-8000-000000000004',null,now(),'{}','{"display_name":"No email","roles":["Artist"],"default_role":"Artist"}',now(),now());
select pg_temp.auth_assert((select display_name = 'Registration' and email = 'auth-owner@example.invalid'
  and roles::text[] = array['Artist','Sound engineer'] and default_role = 'Sound engineer'
  and genre = '' and bio = '' and created_at = '2021-01-01Z'::timestamptz
  and updated_at >= pg_catalog.transaction_timestamp()
  from public.hub_profiles where id = '81000000-0000-4000-8000-000000000001'), 'valid registration metadata creates profile with derived email and timestamps');
select pg_temp.auth_assert(not exists (select 1 from public.hub_profiles where id in (
  '81000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000003','81000000-0000-4000-8000-000000000004')),
  'OAuth, absent onboarding metadata and email-less accounts keep absent profiles');

-- Malformed arbitrary metadata must neither break signup nor create a profile.
do $$
declare bad jsonb; fixture_id uuid; n integer := 0;
  valid jsonb := '{"display_name":"Valid","roles":["Artist"],"default_role":"Artist","genre":"","bio":""}';
begin
  for bad in select value from pg_catalog.jsonb_array_elements(pg_catalog.jsonb_build_array(
    null, 'null'::jsonb, '[]'::jsonb, '"scalar"'::jsonb, '{}'::jsonb,
    valid - 'display_name', valid || '{"display_name":null}', valid || '{"display_name":12}',
    valid || '{"display_name":"   "}', valid || pg_catalog.jsonb_build_object('display_name', E'\t\n'),
    valid || pg_catalog.jsonb_build_object('display_name', pg_catalog.repeat('x',61)),
    valid - 'roles', valid || '{"roles":null}', valid || '{"roles":{}}', valid || '{"roles":"Artist"}',
    valid || '{"roles":[]}', valid || '{"roles":["Artist","Artist"]}', valid || '{"roles":[null]}',
    valid || '{"roles":[1]}', valid || '{"roles":[true]}', valid || '{"roles":[["Artist"]]}',
    valid || '{"roles":["Administrator"]}', valid || '{"roles":["ARTIST"]}',
    valid || '{"roles":["Artist","Artist","Artist","Artist","Artist","Artist","Artist","Artist","Artist"]}',
    valid - 'default_role', valid || '{"default_role":null}', valid || '{"default_role":1}',
    valid || '{"default_role":"Producer"}', valid || '{"default_role":"Administrator"}',
    valid || '{"genre":null}', valid || '{"genre":{}}', valid || '{"bio":false}',
    valid || pg_catalog.jsonb_build_object('genre', pg_catalog.repeat('x',81)),
    valid || pg_catalog.jsonb_build_object('bio', pg_catalog.repeat('x',401))
  )) loop
    n := n + 1;
    fixture_id := pg_catalog.gen_random_uuid();
    insert into auth.users(id,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
      values (fixture_id, 'auth-invalid-' || n || '@example.invalid', '{}', bad, now(), now());
    perform pg_temp.auth_assert(exists (select 1 from auth.users where id = fixture_id)
      and not exists (select 1 from public.hub_profiles where id = fixture_id), 'invalid metadata signup survives without profile ' || n);
  end loop;
end;
$$;

-- An optional real review project proves self-selected roles do not confer
-- project membership. No review RPC, policy or grant is added/changed here.
do $$
begin
  if pg_catalog.to_regclass('public.hub_review_projects') is not null
    and pg_catalog.to_regclass('public.hub_review_members') is not null then
    insert into public.hub_review_projects(id,title,owner_id)
      values ('82000000-0000-4000-8000-000000000001','Auth role isolation','81000000-0000-4000-8000-000000000001');
    insert into public.hub_review_members(project_id,user_id,role)
      values ('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001','owner');
  end if;
end;
$$;

set local role anon;
select pg_temp.auth_throws('select * from public.hub_profiles', '42501', 'anonymous profiles denied');
set local role authenticated;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
select pg_temp.auth_assert((select pg_catalog.count(*) = 1 from public.hub_profiles), 'owner can see only own profile');
select pg_temp.auth_throws('select public._hub_profile_guard()', '42501', 'profile guard cannot be invoked as RPC');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = array['Administrator']::public."HubRole"[] where id = auth.uid()$q$, '22P02', 'unknown role rejected by enum');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = array[]::public."HubRole"[] where id = auth.uid()$q$, '23514', 'empty roles rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = null where id = auth.uid()$q$, '23514', 'NULL roles rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = array['Artist',null]::public."HubRole"[] where id = auth.uid()$q$, '23514', 'NULL role element rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = array['Artist','Artist']::public."HubRole"[] where id = auth.uid()$q$, '23514', 'duplicate roles rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = array_fill('Artist'::public."HubRole",array[9]) where id = auth.uid()$q$, '23514', 'more than eight roles rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = array[['Artist','Producer']]::public."HubRole"[] where id = auth.uid()$q$, '23514', 'multidimensional roles rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = '[0:0]={Artist}'::public."HubRole"[] where id = auth.uid()$q$, '23514', 'nonstandard array bounds rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set default_role = 'Producer' where id = auth.uid()$q$, '23514', 'default role outside selection rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set default_role = null where id = auth.uid()$q$, '23514', 'NULL default rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set roles = array['Producer']::public."HubRole"[] where id = auth.uid()$q$, '23514', 'removing selected default without replacing it rejected');
select pg_temp.auth_throws($q$update public.hub_profiles set id = '81000000-0000-4000-8000-000000000002' where id = auth.uid()$q$, '23514', 'profile identity immutable');
update public.hub_profiles set email = 'forged@example.invalid', created_at = '1900-01-01Z', updated_at = '1900-01-01Z',
  display_name = 'Updated owner' where id = auth.uid();
select pg_temp.auth_assert((select email = 'auth-owner@example.invalid' and display_name = 'Updated owner'
  and created_at = '2021-01-01Z'::timestamptz and updated_at >= pg_catalog.transaction_timestamp()
  from public.hub_profiles where id = auth.uid()), 'own profile edits preserve Auth email and creation time and derive updated time');

select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000002',true);
select pg_temp.auth_assert((select pg_catalog.count(*) = 0 from public.hub_profiles), 'outsider cannot read owner profile');
with changed as (update public.hub_profiles set display_name = 'Intruder' where id = '81000000-0000-4000-8000-000000000001' returning id)
  select pg_temp.auth_assert((select pg_catalog.count(*) = 0 from changed), 'outsider cannot update owner profile');
select pg_temp.auth_throws($q$insert into public.hub_profiles(id,display_name,roles,default_role)
  values ('81000000-0000-4000-8000-000000000003','Intruder',array['Artist']::public."HubRole"[],'Artist')$q$, '42501', 'outsider cannot insert another user profile');
select pg_temp.auth_throws($q$insert into public.hub_profiles(id,display_name,roles)
  values (auth.uid(),'Onboarding',array['Artist']::public."HubRole"[])$q$, '23514', 'onboarding requires explicit default role');
insert into public.hub_profiles(id,email,display_name,roles,default_role,created_at,updated_at)
  values (auth.uid(),'forged@example.invalid','Onboarding',array['Music fan']::public."HubRole"[],'Music fan','1900-01-01Z','1900-01-01Z');
select pg_temp.auth_assert((select email = 'auth-outsider@example.invalid' and created_at >= pg_catalog.transaction_timestamp()
  and updated_at >= pg_catalog.transaction_timestamp() from public.hub_profiles where id = auth.uid()), 'client onboarding derives insert email and timestamps');
update public.hub_profiles set roles = pg_catalog.enum_range(null::public."HubRole"), default_role = 'Manager' where id = auth.uid();
select pg_temp.auth_assert((select pg_catalog.to_jsonb(roles) =
  '["Artist","Producer","Sound engineer","Songwriter","DJ","Manager","Label","Music fan"]'::jsonb
  and default_role = 'Manager' from public.hub_profiles where id = auth.uid()), 'all eight roles self-selectable; JSON/REST labels unchanged');
select pg_temp.auth_assert((select pg_catalog.count(*) = 1 from public.hub_profiles), 'self-selecting all roles does not widen profile RLS');
do $$
begin
  if pg_catalog.to_regclass('public.hub_review_projects') is not null then
    perform pg_temp.auth_assert(not exists (select 1 from public.hub_review_projects
      where id = '82000000-0000-4000-8000-000000000001'), 'self-selected Manager and all roles grant no foreign project access');
  end if;
end;
$$;
reset role;

select pg_temp.auth_assert((select raw_app_meta_data = '{}'::jsonb from auth.users
  where id = '81000000-0000-4000-8000-000000000001'), 'registration metadata never grants Auth application roles');
do $$
begin
  if pg_catalog.to_regclass('public.hub_review_members') is not null then
    perform pg_temp.auth_assert(not exists (select 1 from public.hub_review_members
      where project_id = '82000000-0000-4000-8000-000000000001'
        and user_id = '81000000-0000-4000-8000-000000000002'), 'role edits create no project membership');
  end if;
end;
$$;

update auth.users set email = 'auth-renamed@example.invalid', updated_at = pg_catalog.clock_timestamp()
  where id = '81000000-0000-4000-8000-000000000001';
select pg_temp.auth_assert((select email = 'auth-renamed@example.invalid' and created_at = '2021-01-01Z'::timestamptz
  from public.hub_profiles where id = '81000000-0000-4000-8000-000000000001'), 'Auth email update synchronizes profile without changing created_at');
select pg_temp.auth_throws($q$update auth.users set email = null where id = '81000000-0000-4000-8000-000000000001'$q$, '23514', 'cannot clear Auth email while a required-email profile exists');
select pg_temp.auth_assert((select u.email = p.email from auth.users u join public.hub_profiles p on p.id = u.id
  where u.id = '81000000-0000-4000-8000-000000000001'), 'failed email change rolls back both Auth and profile');
update auth.users set email = 'auth-oauth-renamed@example.invalid',
  raw_user_meta_data = '{"display_name":"Later metadata","roles":["Artist"],"default_role":"Artist"}'
  where id = '81000000-0000-4000-8000-000000000003';
select pg_temp.auth_assert(not exists (select 1 from public.hub_profiles where id = '81000000-0000-4000-8000-000000000003'),
  'email or metadata update alone does not provision an absent OAuth profile');
insert into public.hub_profiles(id,email,display_name,roles,default_role)
  values ('81000000-0000-4000-8000-000000000003','auth-renamed@example.invalid','OAuth',array['Music fan']::public."HubRole"[],'Music fan');
select pg_temp.auth_assert((select email = 'auth-oauth-renamed@example.invalid' from public.hub_profiles
  where id = '81000000-0000-4000-8000-000000000003'), 'even a conflicting supplied email is replaced with the account email');
select pg_temp.auth_assert((select indisunique from pg_catalog.pg_index
  where indexrelid = 'public.hub_profiles_email_key'::regclass), 'profile emails have a unique index');

-- Policies are invariant under registration/onboarding/self-selected role edits.
select pg_temp.auth_assert(not exists (
  (select * from pg_catalog.pg_policies except select * from pg_temp.auth_fixture_policies)
  union all (select * from pg_temp.auth_fixture_policies except select * from pg_catalog.pg_policies)
), 'no access policies changed');
select pg_catalog.count(*) as auth_assertions_passed from pg_temp.auth_fixture_assertions;
rollback;
