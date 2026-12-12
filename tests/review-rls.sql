-- Run with psql -v ON_ERROR_STOP=1 as a migration-capable local test role,
-- AFTER the baseline and review migrations, in a disposable Supabase-shaped DB.
-- NO backend access is needed. Everything, including users/objects, rolls back.
-- These are SYNTHETIC storage metadata fixtures, NOT uploaded audio: passing
-- proves authorization/metadata handling, not that real object bytes exist.
-- This single-session fixture checks optimistic conflicts, not parallel races.
begin;

create temporary table review_fixture_ids (label text primary key, id uuid not null);
create temporary table review_fixture_assertions (label text not null);
grant select, insert, update on pg_temp.review_fixture_ids to authenticated;
grant select on pg_temp.review_fixture_ids to anon;
grant select, insert on pg_temp.review_fixture_assertions to authenticated, anon;

create function pg_temp.review_id(p_label text) returns uuid language sql as $$
  select id from pg_temp.review_fixture_ids where label = p_label
$$;
create function pg_temp.review_save(p_label text, p_id uuid) returns uuid language sql as $$
  insert into pg_temp.review_fixture_ids(label, id) values (p_label, p_id)
    on conflict (label) do update set id = excluded.id returning id
$$;
create function pg_temp.review_assert(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'Assertion failed: %', p_label; end if;
  insert into pg_temp.review_fixture_assertions values (p_label);
end;
$$;
-- Dynamic SQL is confined to this invoker-only test helper, never an app RPC.
create function pg_temp.review_throws(p_sql text, p_state text, p_label text) returns void language plpgsql as $$
declare actual text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics actual = returned_sqlstate;
    if actual <> p_state then raise exception '%: expected SQLSTATE %, got % (%)', p_label, p_state, actual, sqlerrm; end if;
    insert into pg_temp.review_fixture_assertions values (p_label);
    return;
  end;
  raise exception '%: expected SQLSTATE %, but succeeded', p_label, p_state;
end;
$$;
create function pg_temp.review_entries(p_user uuid, p_points integer default 10000) returns jsonb language sql as $$
  select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'user_id', p_user, 'name', 'Fixture party', 'role', 'Producer', 'basis_points', p_points))
$$;

insert into auth.users(id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('10000000-0000-4000-8000-000000000001', 'review-fixture-a@example.invalid', now(), '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-000000000002', 'review-fixture-b@example.invalid', now(), '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-000000000003', 'review-fixture-outsider@example.invalid', now(), '{}', '{}', now(), now()),
  ('10000000-0000-4000-8000-000000000004', 'review-fixture-unverified@example.invalid', null, '{}', '{}', now(), now());
insert into public.hub_profiles(id, display_name, roles, default_role) values
  ('10000000-0000-4000-8000-000000000001', 'Fixture A', array['Artist']::public."HubRole"[], 'Artist'),
  ('10000000-0000-4000-8000-000000000002', 'Fixture B', array['Producer']::public."HubRole"[], 'Producer'),
  ('10000000-0000-4000-8000-000000000003', 'Fixture Outsider', array['Music fan']::public."HubRole"[], 'Music fan');
insert into storage.objects(id, bucket_id, name, owner_id, metadata, user_metadata) values
  ('30000000-0000-4000-8000-000000000001', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000001.wav', '10000000-0000-4000-8000-000000000001', '{"size":1024,"mimetype":"audio/wav"}', '{"duration":60}'),
  ('30000000-0000-4000-8000-000000000002', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000002.wav', '10000000-0000-4000-8000-000000000001', '{"size":1024,"mimetype":"audio/wav"}', '{"duration":"30"}'),
  ('30000000-0000-4000-8000-000000000003', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000003.wav', '10000000-0000-4000-8000-000000000001', '{"size":1024,"mimetype":"audio/wav"}', '{"duration":90}'),
  ('30000000-0000-4000-8000-000000000004', 'hub-audio', '10000000-0000-4000-8000-000000000002/20000000-0000-4000-8000-000000000004.wav', '10000000-0000-4000-8000-000000000002', '{"size":1024,"mimetype":"audio/wav"}', '{"duration":45}'),
  ('30000000-0000-4000-8000-000000000005', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000005.wav', '10000000-0000-4000-8000-000000000001', '{"size":0,"mimetype":"audio/wav"}', '{"duration":60}'),
  ('30000000-0000-4000-8000-000000000006', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000006.wav', '10000000-0000-4000-8000-000000000001', '{"size":52428801,"mimetype":"audio/wav"}', '{"duration":60}'),
  ('30000000-0000-4000-8000-000000000007', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000007.wav', '10000000-0000-4000-8000-000000000001', '{"size":1024,"mimetype":"application/octet-stream"}', '{"duration":60}'),
  ('30000000-0000-4000-8000-000000000008', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000008.wav', '10000000-0000-4000-8000-000000000001', '{"size":1024,"mimetype":"audio/wav"}', '{"duration":"NaN"}'),
  ('30000000-0000-4000-8000-000000000009', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000009.wav', '10000000-0000-4000-8000-000000000001', '{"size":1024,"mimetype":"audio/wav"}', '{"duration":2147484}'),
  ('30000000-0000-4000-8000-000000000010', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000010.wav', '10000000-0000-4000-8000-000000000001', '{"size":1024,"mimetype":"audio/wav"}', '{"duration":0}'),
  ('30000000-0000-4000-8000-000000000011', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000011.wav', '10000000-0000-4000-8000-000000000001', '{"size":1024,"mimetype":"audio/wav"}', '{}'),
  ('30000000-0000-4000-8000-000000000012', 'hub-audio', '10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000012.wav', '10000000-0000-4000-8000-000000000002', '{"size":1024,"mimetype":"audio/wav"}', '{"duration":60}');

-- Check every production function's definer/search-path/ACL posture, not just
-- whether PostgREST happens to hide it. Internal mutators must not be callable.
select pg_temp.review_assert(not exists (
  select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and (p.proname like 'hub_review_%' or p.proname like '\_hub_review_%' escape '\')
    and (not p.prosecdef or not ('search_path=""' = any(coalesce(p.proconfig, array[]::text[])))
      or pg_catalog.has_function_privilege('anon', p.oid, 'EXECUTE')
      or exists (select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a
                 where a.grantee = 0 and a.privilege_type = 'EXECUTE'))
), 'all review functions are hardened SECURITY DEFINER with no PUBLIC/anon execute');
select pg_temp.review_assert(not exists (
  select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('_hub_review_lock','_hub_review_guard','_hub_review_immutable','_hub_review_valid_entries')
    and pg_catalog.has_function_privilege('authenticated', p.oid, 'EXECUTE')
), 'internal write/validation helpers are not client-callable');
select pg_temp.review_assert(not exists (
  select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname like 'hub_review_%' and c.relkind = 'r'
    and (not c.relrowsecurity or pg_catalog.has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
), 'all seven tables have RLS and no authenticated direct mutation grants');
select pg_temp.review_assert(not exists (
  select 1 from pg_catalog.pg_policies where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'Review members listen to linked mixes'
) and exists (
  select 1 from pg_catalog.pg_policies where schemaname = 'storage' and tablename = 'objects'
    and policyname = 'Hub listen to own audio'
), 'no shared Storage SELECT policy; baseline own-audio policy retained');
select pg_temp.review_assert(pg_catalog.to_regprocedure('public._hub_review_can_read_mix(uuid,text,text,text)') is null,
  'shared Storage read helper is absent');

set local role authenticated;
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select pg_temp.review_assert((select count(*) = 1 from storage.objects where id = '30000000-0000-4000-8000-000000000001'), 'owner retains baseline direct Storage SELECT');
select pg_temp.review_throws($q$select public.hub_review_create(null)$q$, '22023', 'null title rejected');
select pg_temp.review_throws($q$select public.hub_review_create('   ')$q$, '22023', 'blank title rejected');
select pg_temp.review_throws($q$select public.hub_review_create(E'\t\n')$q$, '22023', 'whitespace-only title rejected');
select pg_temp.review_save('project', public.hub_review_create('  Fixture review  '));
select pg_temp.review_assert((select title = 'Fixture review' and owner_id = auth.uid() from public.hub_review_projects where id = pg_temp.review_id('project')), 'owner can read project with normalized title');
select pg_temp.review_assert((select count(*) = 1 from public.hub_review_members where project_id = pg_temp.review_id('project') and user_id = auth.uid() and role = 'owner'), 'owner membership created atomically');
select pg_temp.review_assert(public.hub_review_workspace(pg_temp.review_id('project')) -> 'versions' = '[]'::jsonb, 'empty workspace arrays are arrays');
select pg_temp.review_assert(public.hub_review_list() -> 0 ->> 'role' = 'owner', 'owner list role is derived');
select pg_temp.review_throws($q$select public._hub_review_lock(pg_temp.review_id('project'))$q$, '42501', 'internal lock helper is private');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_email => 'review-fixture-unverified@example.invalid', p_role => 'reviewer')$q$, 'P0002', 'unverified account cannot be granted access');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_email => 'review-fixture-%@example.invalid', p_role => 'reviewer')$q$, 'P0002', 'email wildcards are literal, not invitations');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_user => '10000000-0000-4000-8000-000000000002', p_role => 'reviewer')$q$, 'P0002', 'user-id edits require an existing membership');
select public.hub_review_member(pg_temp.review_id('project'), p_email => 'REVIEW-FIXTURE-B@example.invalid', p_role => 'reviewer');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_user => auth.uid(), p_remove => true)$q$, '42501', 'owner cannot remove themselves');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_user => auth.uid(), p_role => 'listener')$q$, '42501', 'owner cannot demote themselves');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_user => '10000000-0000-4000-8000-000000000002', p_role => 'owner')$q$, '22023', 'member cannot be promoted to owner');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_email => 'review-fixture-b@example.invalid', p_user => auth.uid(), p_role => 'reviewer')$q$, '22023', 'ambiguous member selector rejected');

-- Reject metadata problems before creating any immutable mix rows.
do $$
declare f text;
begin
  foreach f in array array[
    '20000000-0000-4000-8000-000000000005.wav', '20000000-0000-4000-8000-000000000006.wav',
    '20000000-0000-4000-8000-000000000007.wav', '20000000-0000-4000-8000-000000000008.wav',
    '20000000-0000-4000-8000-000000000009.wav', '20000000-0000-4000-8000-000000000010.wav',
    '20000000-0000-4000-8000-000000000011.wav', '20000000-0000-4000-8000-000000000012.wav',
    '20000000-0000-4000-8000-000000000099.wav', '../20000000-0000-4000-8000-000000000001.wav'
  ] loop
    perform pg_temp.review_throws(pg_catalog.format(
      'select public.hub_review_version(pg_temp.review_id(''project''), %L, null, '''', pg_catalog.gen_random_uuid())', f),
      '22023', 'invalid/missing/foreign metadata: ' || f);
  end loop;
end;
$$;
select pg_temp.review_save('v1', public.hub_review_version(pg_temp.review_id('project'),
  '20000000-0000-4000-8000-000000000001.wav', null, 'First mix', '40000000-0000-4000-8000-000000000001'));
select pg_temp.review_assert(public.hub_review_version(pg_temp.review_id('project'),
  '20000000-0000-4000-8000-000000000001.wav', null, 'First mix', '40000000-0000-4000-8000-000000000001') = pg_temp.review_id('v1'), 'same actor/request/payload returns original version');
select pg_temp.review_assert((select count(id) = 1 from public.hub_review_versions), 'duplicate request creates one row');
select pg_temp.review_throws($q$select public.hub_review_version(pg_temp.review_id('project'), '20000000-0000-4000-8000-000000000001.wav', null, 'Changed payload', '40000000-0000-4000-8000-000000000001')$q$, '22023', 'request-key payload mismatch rejected');
select pg_temp.review_throws($q$select public.hub_review_version(pg_temp.review_id('project'), '20000000-0000-4000-8000-000000000001.wav', pg_temp.review_id('v1'), 'Duplicate asset', gen_random_uuid())$q$, '22023', 'same immutable asset cannot be attached again');
select pg_temp.review_throws($q$select public.hub_review_version(pg_temp.review_id('project'), '20000000-0000-4000-8000-000000000002.wav', null, 'Stale', gen_random_uuid())$q$, '40001', 'stale version parent rejected');
select pg_temp.review_throws($q$select file from public.hub_review_versions$q$, '42501', 'raw file column is private');
select pg_temp.review_throws($q$select storage_owner_id from public.hub_review_versions$q$, '42501', 'raw storage owner column is private');
select pg_temp.review_throws($q$select request_key from public.hub_review_versions$q$, '42501', 'raw idempotency key is private');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), E'\t\n', 0)$q$, '22023', 'whitespace-only comment rejected');
select pg_temp.review_save('owner_note', public.hub_review_comment(pg_temp.review_id('v1'), 'Owner note', 1000));
select public.hub_review_decide(pg_temp.review_id('v1'), 'approved', 0);
select pg_temp.review_throws($q$select public.hub_review_decide(pg_temp.review_id('v1'), 'changes_requested', 0)$q$, '40001', 'stale decision revision rejected');

-- B is a reviewer: reads and own-comment resolution, but no delivery/decisions.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select pg_temp.review_assert(public.hub_review_workspace(pg_temp.review_id('project')) ->> 'role' = 'reviewer', 'B has reviewer workspace');
select pg_temp.review_assert((select count(*) = 1 from public.hub_review_projects), 'member project SELECT RLS allows');
select pg_temp.review_assert((select count(id) = 1 from public.hub_review_versions), 'member version SELECT RLS allows safe columns');
-- setup-plugin.sql adds a "bucket" key; the locator itself must be unchanged.
select pg_temp.review_assert(public.hub_review_media(pg_temp.review_id('v1')) - 'bucket' = '{"owner_id":"10000000-0000-4000-8000-000000000001","file":"20000000-0000-4000-8000-000000000001.wav"}'::jsonb, 'media exposes exact locator only to member');
select pg_temp.review_assert((select count(*) = 0 from storage.objects where id = '30000000-0000-4000-8000-000000000001'), 'authorized media locator does not grant B direct Storage SELECT on A mix');
select pg_temp.review_assert((select count(*) = 0 from storage.objects where id = '30000000-0000-4000-8000-000000000003'), 'unlinked A upload is NOT shared');
select pg_temp.review_assert((select count(*) = 1 from storage.objects where id = '30000000-0000-4000-8000-000000000004'), 'B retains direct Storage SELECT on their own upload');
-- Model source lookup plus an INSERT into B's permitted upload folder. This
-- checks copy-source RLS, not the live Storage HTTP copy implementation.
with copied as (
  insert into storage.objects(bucket_id, name, owner_id, metadata, user_metadata)
  select 'hub-audio', auth.uid()::text || '/20000000-0000-4000-8000-000000000099.wav',
    auth.uid()::text, source.metadata, source.user_metadata
  from storage.objects source where source.id = '30000000-0000-4000-8000-000000000001'
  returning id
)
select pg_temp.review_assert(count(*) = 0, 'A mix is unavailable as a copy source despite allowed own-folder INSERT') from copied;
select pg_temp.review_throws($q$select public.hub_review_version(pg_temp.review_id('project'), '20000000-0000-4000-8000-000000000004.wav', pg_temp.review_id('v1'), 'No delivery', gen_random_uuid())$q$, '42501', 'reviewer cannot deliver');
select pg_temp.review_throws($q$select public.hub_review_decide(pg_temp.review_id('v1'), 'approved', 1)$q$, '42501', 'reviewer cannot decide');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_user => auth.uid(), p_role => 'editor')$q$, '42501', 'reviewer cannot self-promote');
select pg_temp.review_save('note53', public.hub_review_comment(pg_temp.review_id('v1'), 'Keep this v1 marker', 53000, 55000));
select pg_temp.review_save('reply', public.hub_review_comment(pg_temp.review_id('v1'), 'Root marker inherited', 0, null, pg_temp.review_id('note53')));
select pg_temp.review_assert((select at_ms = 53000 and end_ms = 55000 from public.hub_review_comments where id = pg_temp.review_id('reply')), 'reply inherits root marker and range');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), 'Nested reply', 0, null, pg_temp.review_id('reply'))$q$, '22023', 'reply-to-reply rejected');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), 'Out of bounds', 60001)$q$, '22023', 'marker after duration rejected');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), 'Bad range', 50000, 60001)$q$, '22023', 'range after duration rejected');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), 'Bad range', 50000, 50000)$q$, '22023', 'zero-length range rejected');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), 'Null marker', null)$q$, '22023', 'null root marker rejected');
select public.hub_review_resolve(pg_temp.review_id('note53'), true);
select pg_temp.review_assert((select resolved from public.hub_review_comments where id = pg_temp.review_id('note53')), 'reviewer resolves their own root');
select pg_temp.review_throws($q$select public.hub_review_resolve(pg_temp.review_id('owner_note'), true)$q$, '42501', 'reviewer cannot resolve someone else comment');
select pg_temp.review_throws($q$update public.hub_review_comments set resolved = true$q$, '42501', 'no direct comment DML');
select pg_temp.review_throws($q$insert into public.hub_review_members(project_id,user_id,role) values (pg_temp.review_id('project'),auth.uid(),'owner')$q$, '42501', 'no direct membership DML');
select pg_temp.review_throws($q$delete from public.hub_review_versions where id = pg_temp.review_id('v1')$q$, '42501', 'no direct version delete');
select pg_temp.review_throws($q$insert into storage.objects(bucket_id,name,owner_id) values ('hub-audio','10000000-0000-4000-8000-000000000001/20000000-0000-4000-8000-000000000099.wav',auth.uid()::text)$q$, '42501', 'review membership does not grant uploads into owner folder');
with changed as (update storage.objects set name = name where id = '30000000-0000-4000-8000-000000000001' returning id)
select pg_temp.review_assert(count(*) = 0, 'review membership grants no Storage UPDATE') from changed;
with removed as (delete from storage.objects where id = '30000000-0000-4000-8000-000000000001' returning id)
select pg_temp.review_assert(count(*) = 0, 'review membership grants no Storage DELETE') from removed;

-- A delivers a shorter revision; v1 markers and approval do not move to v2.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select pg_temp.review_save('v2', public.hub_review_version(pg_temp.review_id('project'),
  '20000000-0000-4000-8000-000000000002.wav', pg_temp.review_id('v1'), 'Shorter mix', '40000000-0000-4000-8000-000000000002'));
select pg_temp.review_assert((select duration_ms = 30000 and version_no = 2 from public.hub_review_versions where id = pg_temp.review_id('v2')), 'duration comes from stored v2 metadata');
select pg_temp.review_assert((select version_id = pg_temp.review_id('v1') and at_ms = 53000 and end_ms = 55000 from public.hub_review_comments where id = pg_temp.review_id('note53')), '53000ms v1 note survives shorter v2 unchanged');
select pg_temp.review_assert((select latest_version_id = pg_temp.review_id('v2') and approved_version_id = pg_temp.review_id('v1') from public.hub_review_projects where id = pg_temp.review_id('project')), 'approved and latest version pointers are independent');
select pg_temp.review_assert(public.hub_review_version(pg_temp.review_id('project'),
  '20000000-0000-4000-8000-000000000001.wav', null, 'First mix', '40000000-0000-4000-8000-000000000001') = pg_temp.review_id('v1'), 'old request retry succeeds even after latest changes');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v2'), 'v2 has shorter bounds', 53000)$q$, '22023', 'new notes use exact version duration');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v2'), 'Cross-version reply', 0, null, pg_temp.review_id('note53'))$q$, '22023', 'cross-version root rejected');
select public.hub_review_resolve(pg_temp.review_id('note53'), false);
select public.hub_review_decide(pg_temp.review_id('v2'), 'changes_requested', 1);
select pg_temp.review_assert((select approved_version_id = pg_temp.review_id('v1') from public.hub_review_projects where id = pg_temp.review_id('project')), 'changes requested on unapproved mix does not clear another approval');
select public.hub_review_decide(pg_temp.review_id('v1'), 'changes_requested', 2);
select pg_temp.review_assert((select approved_version_id is null and decision_revision = 3 from public.hub_review_projects where id = pg_temp.review_id('project')), 'changes requested on approved mix clears its approval');
select pg_temp.review_assert((select count(*) = 3 from public.hub_review_decisions), 'decisions are appended, not overwritten');

-- Split revisions and consent: owner is not a proxy for another named party.
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', pg_temp.review_entries('10000000-0000-4000-8000-000000000002', 9900))$q$, '22023', '9900 basis points rejected');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', pg_temp.review_entries('10000000-0000-4000-8000-000000000003'))$q$, '22023', 'non-member split party rejected');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', '[{"user_id":"10000000-0000-4000-8000-000000000002","name":"B","role":"Producer","basis_points":5000},{"user_id":"10000000-0000-4000-8000-000000000002","name":"B again","role":"Producer","basis_points":5000}]')$q$, '22023', 'duplicate split party rejected');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', '[{"user_id":"10000000-0000-4000-8000-000000000002","name":"B","role":"Producer","basis_points":9999.5}]')$q$, '22023', 'fractional basis points rejected');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', '[{"user_id":"10000000-0000-4000-8000-000000000002","name":" ","role":"Producer","basis_points":10000}]')$q$, '22023', 'blank split name rejected');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', '[{"user_id":"10000000-0000-4000-8000-000000000002","name":"B","role":"Producer","basis_points":10000,"email":"not allowed"}]')$q$, '22023', 'extra/camelCase split entry keys rejected');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', pg_catalog.jsonb_set(pg_temp.review_entries('10000000-0000-4000-8000-000000000002'), '{0,role}', pg_catalog.to_jsonb(E'\t\n'::text)))$q$, '22023', 'whitespace-only split role rejected');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', '[{"user_id":"10000000-0000-4000-8000-000000000002","name":"B","role":"Producer","basisPoints":10000}]')$q$, '22023', 'camelCase split keys rejected');
select pg_temp.review_save('master1', public.hub_review_split(pg_temp.review_id('project'), 'master', pg_temp.review_entries('10000000-0000-4000-8000-000000000002')));
select pg_temp.review_throws($q$select public.hub_review_sign(pg_temp.review_id('master1'))$q$, '42501', 'owner cannot approve another party split');
select pg_temp.review_save('composition1', public.hub_review_split(pg_temp.review_id('project'), 'composition', pg_temp.review_entries('10000000-0000-4000-8000-000000000001')));
select public.hub_review_sign(pg_temp.review_id('composition1'));
select pg_temp.review_assert((select revision_no = 1 from public.hub_review_splits where id = pg_temp.review_id('composition1')), 'master/composition have independent numbering');

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select public.hub_review_sign(pg_temp.review_id('master1'));
select public.hub_review_sign(pg_temp.review_id('master1'));
select pg_temp.review_assert((select count(*) = 1 from public.hub_review_signoffs where revision_id = pg_temp.review_id('master1') and user_id = auth.uid()), 'named reviewer signs only themselves and retries are no-op');
select pg_temp.review_throws($q$select public.hub_review_sign(pg_temp.review_id('composition1'))$q$, '42501', 'unnamed reviewer cannot sign composition');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', pg_temp.review_entries(auth.uid()), pg_temp.review_id('master1'))$q$, '42501', 'reviewer cannot revise splits');

select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', pg_temp.review_entries('10000000-0000-4000-8000-000000000002'))$q$, '40001', 'stale split predecessor rejected');
select pg_temp.review_save('master2', public.hub_review_split(pg_temp.review_id('project'), 'master', pg_temp.review_entries('10000000-0000-4000-8000-000000000002'), pg_temp.review_id('master1')));
select pg_temp.review_assert((select count(*) = 0 from public.hub_review_signoffs where revision_id = pg_temp.review_id('master2')), 'new split revision has zero signoffs');
select pg_temp.review_assert((select count(*) = 1 from public.hub_review_signoffs where revision_id = pg_temp.review_id('master1')), 'old revision retains old signoff');
select pg_temp.review_assert((select count(*) = 1 from public.hub_review_signoffs where revision_id = pg_temp.review_id('composition1')), 'master revision does not reset composition consent');
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select pg_temp.review_throws($q$select public.hub_review_sign(pg_temp.review_id('master1'))$q$, '40001', 'even already-signed old revision cannot be signed again');
select public.hub_review_sign(pg_temp.review_id('master2'));

-- Editors may deliver; listeners may obtain a media locator, not Storage SELECT.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select public.hub_review_member(pg_temp.review_id('project'), p_user => '10000000-0000-4000-8000-000000000002', p_role => 'editor');
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select pg_temp.review_save('v3', public.hub_review_version(pg_temp.review_id('project'), '20000000-0000-4000-8000-000000000004.wav', pg_temp.review_id('v2'), 'Editor mix', '40000000-0000-4000-8000-000000000001'));
select pg_temp.review_assert((select version_no = 3 and created_by = auth.uid() from public.hub_review_versions where id = pg_temp.review_id('v3')), 'editor can attach own object; request keys are actor-scoped');
select pg_temp.review_assert((select count(*) = 0 from storage.objects where id = '30000000-0000-4000-8000-000000000001'), 'editor role grants no direct Storage SELECT on A mix');
select public.hub_review_resolve(pg_temp.review_id('owner_note'), true);
select pg_temp.review_throws($q$select public.hub_review_decide(pg_temp.review_id('v3'), 'approved', 3)$q$, '42501', 'editor still cannot decide');
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select public.hub_review_member(pg_temp.review_id('project'), p_user => '10000000-0000-4000-8000-000000000002', p_role => 'listener');
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select pg_temp.review_assert(public.hub_review_workspace(pg_temp.review_id('project')) ->> 'role' = 'listener', 'role changes take effect');
select pg_temp.review_assert(public.hub_review_media(pg_temp.review_id('v1')) ->> 'file' = '20000000-0000-4000-8000-000000000001.wav', 'listener obtains authorized locator for backend-signed playback');
select pg_temp.review_assert((select count(*) = 0 from storage.objects where id = '30000000-0000-4000-8000-000000000001'), 'listener locator grants no direct Storage SELECT on A mix');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), 'Listener note', 1000)$q$, '42501', 'listener cannot comment');
select pg_temp.review_throws($q$select public.hub_review_resolve(pg_temp.review_id('note53'), true)$q$, '42501', 'listener cannot resolve even own previous comment');
select pg_temp.review_throws($q$select public.hub_review_version(pg_temp.review_id('project'), '20000000-0000-4000-8000-000000000004.wav', pg_temp.review_id('v3'), 'No', gen_random_uuid())$q$, '42501', 'listener cannot deliver');
select public.hub_review_sign(pg_temp.review_id('master2'));
select pg_temp.review_assert((select count(*) = 1 from public.hub_review_signoffs where revision_id = pg_temp.review_id('master2') and user_id = auth.uid()), 'named active listener may consent only as themselves');

-- Exact JSON shapes from lib/review.ts; no private locator or email leakage.
do $$
declare w jsonb; v jsonb;
begin
  w := public.hub_review_workspace(pg_temp.review_id('project'));
  perform pg_temp.review_assert(w ?& array['project','role','versions','members','comments','decisions','splits']
    and (w - array['project','role','versions','members','comments','decisions','splits']) = '{}', 'workspace top-level shape');
  perform pg_temp.review_assert((w -> 'project') ?& array['id','title','owner_id','latest_version_id','approved_version_id','decision_revision','created_at']
    and ((w -> 'project') - array['id','title','owner_id','latest_version_id','approved_version_id','decision_revision','created_at']) = '{}', 'project exact shape');
  for v in select value from jsonb_array_elements(w -> 'versions') loop
    perform pg_temp.review_assert(v ?& array['id','project_id','version_no','parent_id','duration_ms','summary','created_by','created_at']
      and (v - array['id','project_id','version_no','parent_id','duration_ms','summary','created_by','created_at']) = '{}', 'version exact public shape');
  end loop;
  for v in select value from jsonb_array_elements(w -> 'members') loop
    perform pg_temp.review_assert(v ?& array['user_id','display_name','role'] and (v - array['user_id','display_name','role']) = '{}', 'member exact shape without email');
  end loop;
  for v in select value from jsonb_array_elements(w -> 'comments') loop
    perform pg_temp.review_assert(v ?& array['id','version_id','author_id','author_name','at_ms','end_ms','parent_id','body','resolved','created_at']
      and (v - array['id','version_id','author_id','author_name','at_ms','end_ms','parent_id','body','resolved','created_at']) = '{}', 'comment exact shape');
  end loop;
  for v in select value from jsonb_array_elements(w -> 'decisions') loop
    perform pg_temp.review_assert(v ?& array['id','version_id','decision','actor_id','actor_name','created_at']
      and (v - array['id','version_id','decision','actor_id','actor_name','created_at']) = '{}', 'decision exact shape');
  end loop;
  for v in select value from jsonb_array_elements(w -> 'splits') loop
    perform pg_temp.review_assert(v ?& array['id','project_id','kind','revision_no','entries','created_by','created_at','signoffs']
      and (v - array['id','project_id','kind','revision_no','entries','created_by','created_at','signoffs']) = '{}', 'split revision exact shape');
    perform pg_temp.review_assert(not exists (select 1 from jsonb_array_elements(v -> 'signoffs') a
      where not (a.value ?& array['user_id','created_at']) or (a.value - array['user_id','created_at']) <> '{}'), 'signoff exact shape');
  end loop;
  perform pg_temp.review_assert(w::text not like '%@example.invalid%' and w::text not like '%storage_object_id%'
    and w::text not like '%request_key%' and w::text not like '%20000000-0000-%', 'workspace contains no email or private storage metadata');
end;
$$;

-- Outsider sees no rows in ANY review table, nor linked Storage objects.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000003', true);
select pg_temp.review_assert(public.hub_review_list() = '[]'::jsonb, 'outsider project list is empty');
select pg_temp.review_assert((select count(*) = 0 from public.hub_review_projects)
  and (select count(*) = 0 from public.hub_review_members) and (select count(id) = 0 from public.hub_review_versions)
  and (select count(*) = 0 from public.hub_review_comments) and (select count(*) = 0 from public.hub_review_decisions)
  and (select count(*) = 0 from public.hub_review_splits) and (select count(*) = 0 from public.hub_review_signoffs), 'all seven SELECT policies hide outsider rows');
select pg_temp.review_assert((select count(*) = 0 from storage.objects where bucket_id = 'hub-audio'), 'outsider has no direct Storage SELECT on linked mixes');
select pg_temp.review_throws($q$select public.hub_review_workspace(pg_temp.review_id('project'))$q$, 'P0002', 'private workspace not found');
select pg_temp.review_throws($q$select public.hub_review_workspace('ffffffff-ffff-4fff-8fff-ffffffffffff')$q$, 'P0002', 'missing workspace same SQLSTATE');
select pg_temp.review_throws($q$select public.hub_review_media(pg_temp.review_id('v1'))$q$, 'P0002', 'private media not found');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), 'Intruder', 1)$q$, 'P0002', 'outsider cannot comment');
select pg_temp.review_throws($q$select public.hub_review_resolve(pg_temp.review_id('note53'), true)$q$, 'P0002', 'outsider cannot resolve');
select pg_temp.review_throws($q$select public.hub_review_decide(pg_temp.review_id('v1'), 'approved', 3)$q$, 'P0002', 'outsider cannot decide');
select pg_temp.review_throws($q$select public.hub_review_sign(pg_temp.review_id('master2'))$q$, 'P0002', 'outsider cannot sign');
select pg_temp.review_throws($q$select public.hub_review_member(pg_temp.review_id('project'), p_email => 'review-fixture-outsider@example.invalid', p_role => 'owner')$q$, 'P0002', 'outsider cannot grant themselves access');
select pg_temp.review_throws($q$select public.hub_review_split(pg_temp.review_id('project'), 'master', pg_temp.review_entries(auth.uid()))$q$, 'P0002', 'outsider cannot create splits');
select pg_temp.review_throws($q$select public.hub_review_version(pg_temp.review_id('project'), '20000000-0000-4000-8000-000000000001.wav', pg_temp.review_id('v3'), 'Intruder', gen_random_uuid())$q$, 'P0002', 'outsider cannot deliver');

-- Removal blocks new media authorization and old author/named-party authority.
-- Already-issued signed URLs expire at their backend-enforced lifetime.
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000001', true);
select public.hub_review_member(pg_temp.review_id('project'), p_user => '10000000-0000-4000-8000-000000000002', p_remove => true);
select set_config('request.jwt.claim.sub', '10000000-0000-4000-8000-000000000002', true);
select pg_temp.review_assert(public.hub_review_list() = '[]'::jsonb, 'revoked member no longer lists project');
select pg_temp.review_assert((select count(*) = 0 from public.hub_review_comments), 'revoked author loses comment SELECT');
select pg_temp.review_assert((select count(*) = 0 from storage.objects where id = '30000000-0000-4000-8000-000000000001'), 'revoked member still has no direct Storage SELECT on owner mix');
select pg_temp.review_throws($q$select public.hub_review_media(pg_temp.review_id('v1'))$q$, 'P0002', 'revocation blocks media RPC');
select pg_temp.review_throws($q$select public.hub_review_comment(pg_temp.review_id('v1'), 'Revoked', 53000)$q$, 'P0002', 'revocation blocks new comments');
select pg_temp.review_throws($q$select public.hub_review_resolve(pg_temp.review_id('note53'), true)$q$, 'P0002', 'revocation blocks own old comment resolution');
select pg_temp.review_throws($q$select public.hub_review_sign(pg_temp.review_id('master2'))$q$, 'P0002', 'revocation blocks named party sign retry');
select pg_temp.review_throws($q$select public.hub_review_version(pg_temp.review_id('project'), '20000000-0000-4000-8000-000000000004.wav', pg_temp.review_id('v2'), 'Editor mix', '40000000-0000-4000-8000-000000000001')$q$, 'P0002', 'version idempotent retry still rechecks membership');
-- The baseline intentionally still permits B to read B's OWN uploaded asset.
select pg_temp.review_assert((select count(*) = 1 from storage.objects where id = '30000000-0000-4000-8000-000000000004'), 'revocation does not remove pre-existing own-storage rights');

-- Missing auth is forbidden even when the SQL role says authenticated.
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claims', '{}', true);
select pg_temp.review_assert((select count(*) = 0 from public.hub_review_projects), 'null uid matches no RLS membership');
do $$
declare q text;
begin
  foreach q in array array[
    'select public.hub_review_list()',
    'select public.hub_review_create(''Anonymous'')',
    'select public.hub_review_workspace(pg_temp.review_id(''project''))',
    'select public.hub_review_member(pg_temp.review_id(''project''))',
    'select public.hub_review_version(pg_temp.review_id(''project''), null, null, null, null)',
    'select public.hub_review_comment(pg_temp.review_id(''v1''), ''No uid'', 0)',
    'select public.hub_review_resolve(pg_temp.review_id(''note53''), true)',
    'select public.hub_review_decide(pg_temp.review_id(''v1''), ''approved'', 3)',
    'select public.hub_review_split(pg_temp.review_id(''project''), ''master'', null)',
    'select public.hub_review_sign(pg_temp.review_id(''master2''))',
    'select public.hub_review_media(pg_temp.review_id(''v1''))'
  ] loop
    perform pg_temp.review_throws(q, '42501', 'null uid rejected: ' || q);
  end loop;
end;
$$;

set local role anon;
select pg_temp.review_throws($q$select public.hub_review_list()$q$, '42501', 'anon has no RPC execute');
select pg_temp.review_throws($q$select public.hub_review_create('Anonymous')$q$, '42501', 'anon cannot create');
select pg_temp.review_throws($q$select public.hub_review_workspace(pg_temp.review_id('project'))$q$, '42501', 'anon cannot read workspace');
select pg_temp.review_throws($q$select public.hub_review_media(pg_temp.review_id('v1'))$q$, '42501', 'anon cannot request media');
select pg_temp.review_throws($q$select * from public.hub_review_projects$q$, '42501', 'anon has no raw table grant');
select pg_temp.review_assert((select count(*) = 0 from storage.objects where bucket_id = 'hub-audio'), 'anon Storage RLS hides private mixes');

reset role;
-- Privileged accidental edits still cannot rewrite history or transfer owner.
select pg_temp.review_throws($q$update public.hub_review_versions set summary = 'rewrite' where id = pg_temp.review_id('v1')$q$, '42501', 'version immutability trigger');
select pg_temp.review_throws($q$delete from public.hub_review_decisions where project_id = pg_temp.review_id('project')$q$, '42501', 'decision immutability trigger');
select pg_temp.review_throws($q$update public.hub_review_splits set entries = entries where id = pg_temp.review_id('master1')$q$, '42501', 'split immutability trigger');
select pg_temp.review_throws($q$delete from public.hub_review_signoffs where revision_id = pg_temp.review_id('master1')$q$, '42501', 'signoff immutability trigger');
select pg_temp.review_throws($q$update public.hub_review_comments set at_ms = 1 where id = pg_temp.review_id('note53')$q$, '42501', 'comment marker immutability trigger');
select pg_temp.review_throws($q$update public.hub_review_projects set owner_id = '10000000-0000-4000-8000-000000000003' where id = pg_temp.review_id('project')$q$, '42501', 'owner identity immutability trigger');
select pg_temp.review_throws($q$delete from public.hub_review_members where project_id = pg_temp.review_id('project') and role = 'owner'$q$, '42501', 'owner membership cannot be deleted directly');
select pg_temp.review_assert((select count(*) = 3 from public.hub_review_versions where project_id = pg_temp.review_id('project')), 'failed operations leave exactly three delivered versions');
select pg_temp.review_assert((select count(*) = 1 from public.hub_review_members where project_id = pg_temp.review_id('project') and role = 'owner'), 'owner membership survived all operations');
select count(*) as passed_assertions from pg_temp.review_fixture_assertions;
rollback;
