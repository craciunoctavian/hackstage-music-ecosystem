-- LOCAL/DISPOSABLE database ONLY; never run against a hosted project.
-- After setup-auth.sql and setup-connect.sql (review setup optional):
--   psql -X -v ON_ERROR_STOP=1 -f tests/connect-rls.sql
-- Run as a trusted BYPASSRLS administrator. Every fixture/assertion rolls back.
-- No HTTP backend, Prisma, real files or email delivery is involved.
-- This single-session suite checks durable budgets/idempotence, not parallel
-- races. Production serialization uses state/pair rows and unique indexes.
-- Optional review coverage includes @[UUID] member mentions, reply/mention
-- deduplication, actor/nonmember/block exclusions and revoked alert access.
-- Domain failures may return {_connect_error:{code}}; attempt accounting must
-- survive those failures while every failed action's partial writes roll back.
begin;
set local search_path = public, pg_catalog;
set local lock_timeout = '5s';

create temporary table connect_fixture_ids(label text primary key,id uuid not null);
create temporary table connect_fixture_assertions(label text not null);
grant select,insert,update on pg_temp.connect_fixture_ids to authenticated;
grant select,insert on pg_temp.connect_fixture_assertions to authenticated,anon;
create function pg_temp.connect_id(p_label text) returns uuid language sql as $$
  select id from pg_temp.connect_fixture_ids where label = p_label
$$;
create function pg_temp.connect_save(p_label text,p_id uuid) returns uuid language sql as $$
  insert into pg_temp.connect_fixture_ids values (p_label,p_id)
    on conflict (label) do update set id = excluded.id returning id
$$;
create function pg_temp.connect_assert(ok boolean,label text) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Assertion failed: %',label; end if;
  insert into pg_temp.connect_fixture_assertions values (label);
end;
$$;
create function pg_temp.connect_throws(p_sql text,p_state text,p_label text) returns void language plpgsql as $$
declare actual text; result jsonb;
begin
  begin execute p_sql into result;
  exception when others then
    get stacked diagnostics actual = returned_sqlstate;
    if actual <> p_state then raise exception '%: expected %, got % (%)',p_label,p_state,actual,sqlerrm; end if;
    insert into pg_temp.connect_fixture_assertions values (p_label);
    return;
  end;
  if result ? '_connect_error' then
    if result <> jsonb_build_object('_connect_error',jsonb_build_object('code',p_state)) then
      raise exception '%: expected only domain code %, got %',p_label,p_state,result;
    end if;
    insert into pg_temp.connect_fixture_assertions values (p_label);
    return;
  end if;
  raise exception '%: expected %, but succeeded',p_label,p_state;
end;
$$;
create function pg_temp.connect_draft(p_kind text,p_excerpt text default null,p_hidden boolean default false) returns jsonb language sql as $$
  select jsonb_build_object('kind',p_kind,'title','Fixture ' || p_kind,'description','Professional directory fixture',
    'role','Producer','genre','Electronic','language','English','location','Remote','service_type','Production',
    'rate',125.50,'availability','available','hidden',p_hidden,'cleared',p_excerpt is not null,'excerpt',p_excerpt)
$$;
create function pg_temp.connect_intro(p_key uuid,p_excerpt text default null) returns jsonb language sql as $$
  select jsonb_build_object('listingId',pg_temp.connect_id('b'),'role','Producer','scope','A professional collaboration',
    'date','2027-01-20','budget',500,'excerpt',p_excerpt,'requestKey',p_key)
$$;
create function pg_temp.connect_send(p_key uuid,p_body text default 'Hello',p_attachment text default null) returns jsonb language sql as $$
  select jsonb_build_object('threadId',pg_temp.connect_id('thread'),'body',p_body,'attachment',p_attachment,'requestKey',p_key)
$$;

insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select ('71000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
  'connect-fixture-' || i || '@example.invalid',now(),'{}','{}',now(),now() from generate_series(1,5) i;
insert into public.hub_profiles(id,email,display_name,roles,default_role)
select ('71000000-0000-4000-8000-' || lpad(i::text,12,'0'))::uuid,
  'connect-fixture-' || i || '@example.invalid','Connect fixture ' || i,array['Producer']::public."HubRole"[],'Producer'
  from generate_series(1,4) i;
-- A=...001, B=...002, outsider C=...003, D=...004; ...005 has no profile.

select pg_temp.connect_assert(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  join pg_roles owner on owner.oid = p.proowner
  where n.nspname = 'public' and (p.proname = 'hub_connect' or starts_with(p.proname,'_hub_connect_'))
    and (not p.prosecdef or not (owner.rolsuper or owner.rolbypassrls)
      or not ('search_path=""' = any(coalesce(p.proconfig,array[]::text[])))
      or has_function_privilege('anon',p.oid,'EXECUTE')
      or exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.grantee = 0 and a.privilege_type = 'EXECUTE'))
), 'every Connect function has trusted definer, empty search_path, no anon/PUBLIC execute');
select pg_temp.connect_assert(not exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and starts_with(p.proname,'_hub_connect_')
    and has_function_privilege('authenticated',p.oid,'EXECUTE')
), 'all internal helpers are revoked from authenticated');
select pg_temp.connect_assert(has_function_privilege('authenticated','public.hub_connect(text,jsonb)','EXECUTE'),
  'authenticated has the single RPC entrypoint');
select pg_temp.connect_assert(not exists (
  select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and starts_with(c.relname,'hub_connect_')
    and (not c.relrowsecurity or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
      or exists (select 1 from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a where a.grantee = 0))
), 'every Connect table uses RLS with zero direct client table grants');

set local role anon;
select pg_temp.connect_throws($q$select public.hub_connect('directory')$q$,'42501','anon cannot execute RPC');
set local role authenticated;
select set_config('request.jwt.claim.sub','',true);
select pg_temp.connect_throws($q$select public.hub_connect('directory')$q$,'42501','missing JWT subject rejected');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000005',true);
select pg_temp.connect_throws($q$select public.hub_connect('directory')$q$,'42501','profile required');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_throws($q$select public.hub_connect('approve','{}')$q$,'22023','action allowlist enforced');
select pg_temp.connect_throws($q$select public.hub_connect('directory','[]')$q$,'22023','non-object rejected');
select pg_temp.connect_throws($q$select public.hub_connect('directory',null)$q$,'22023','null data rejected');
select pg_temp.connect_throws($q$select public.hub_connect('directory','{"userId":"71000000-0000-4000-8000-000000000002"}')$q$,
  '22023','caller override fields rejected');
select pg_temp.connect_throws($q$select public._hub_connect_alert(auth.uid(),'fake','message','fake','fake','thread',gen_random_uuid())$q$,
  '42501','clients cannot fabricate SQL event alerts');
select pg_temp.connect_throws($q$select * from public.hub_connect_listings$q$,'42501','no table SELECT fallback');
select pg_temp.connect_throws($q$update public.hub_connect_listings set approved=true$q$,'42501','no direct moderation');
select pg_temp.connect_throws($q$select public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('person') || '{"approved":true}'))$q$,
  '22023','publish cannot supply approval');
select pg_temp.connect_throws($q$select public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('person') || '{"hidden":"false"}'))$q$,
  '22023','boolean strings rejected');
select pg_temp.connect_throws($q$select public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('person') || '{"rate":"125"}'))$q$,
  '22023','numeric strings rejected');
select pg_temp.connect_throws($q$select public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('project')))$q$,
  '22023','private project listing kind absent');
-- Excerpts are never URLs, files, locators, markup or arbitrary JSON.
do $$
declare bad text;
begin
  foreach bad in array array['https://example.invalid/file','www.example.invalid','song.wav','folder/file',
    '71000000-0000-4000-8000-000000000001','<b>private</b>',repeat('x',501)] loop
    perform pg_temp.connect_throws(format('select public.hub_connect(''publish'',jsonb_build_object(''listing'',pg_temp.connect_draft(''service'',%L)))',bad),
      '22023','unsafe excerpt rejected: ' || left(bad,40));
  end loop;
end;
$$;
select pg_temp.connect_save('a',(public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('service','My original production excerpt')))
  -> 'listing' ->> 'id')::uuid);
select pg_temp.connect_save('a-person',(public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('person')))
  -> 'listing' ->> 'id')::uuid);
select pg_temp.connect_assert(jsonb_array_length(public.hub_connect('directory')->'own') = 2,
  'caller sees own unapproved listings');
select pg_temp.connect_assert((public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('service','My original production excerpt')))
  -> 'listing' ->> 'id')::uuid = pg_temp.connect_id('a'),'upsert preserves one listing per kind');

select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.connect_save('b',(public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('person','A cleared beat description')))
  -> 'listing' ->> 'id')::uuid);
select pg_temp.connect_assert(public.hub_connect('directory')->'listings' = '[]'::jsonb,'unapproved others not discoverable');
select pg_temp.connect_save('b-beat',(public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('beat')))
  -> 'listing' ->> 'id')::uuid);
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
select pg_temp.connect_save('c',(public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('brief',null,true)))
  -> 'listing' ->> 'id')::uuid);
reset role;
update public.hub_connect_listings set approved = true where id in (pg_temp.connect_id('a'),pg_temp.connect_id('b'),pg_temp.connect_id('b-beat'),pg_temp.connect_id('c'));
-- Prepare a private project, if review is installed. Acceptance below must not
-- grant B membership, Storage access, invitations, or any project capability.
do $$
begin
  if to_regprocedure('public.hub_review_create(text)') is not null then
    set local role authenticated;
    perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
    perform pg_temp.connect_save('project',public.hub_review_create('Private Connect fixture'));
    reset role;
  end if;
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_assert(jsonb_array_length(public.hub_connect('directory')->'listings') = 1,'only approved nonhidden others appear, with uncleared beats excluded in SQL');
select pg_temp.connect_assert(public.hub_connect('directory')->'listings'->0->>'display_name' = 'Connect fixture 2','Listing display_name comes from profile');
select pg_temp.connect_assert((select array_agg(key order by key) = array[
  'approved','availability','cleared','created_at','description','display_name','excerpt','genre','hidden','id','kind',
  'language','location','owner_id','rate','role','service_type','title'] from jsonb_object_keys(public.hub_connect('directory')->'listings'->0) key),
  'Listing has exactly the contracted keys');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','save'));
select pg_temp.connect_assert(public.hub_connect('directory')->'saved' = jsonb_build_array(pg_temp.connect_id('b')),'save scoped to caller');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','unsave'));
select pg_temp.connect_assert(public.hub_connect('directory')->'saved' = '[]'::jsonb,'unsave works');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','dismiss'));
select pg_temp.connect_assert(public.hub_connect('directory')->'dismissed' = jsonb_build_array(pg_temp.connect_id('b')),'dismiss persists');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','restore'));
select pg_temp.connect_assert(public.hub_connect('directory')->'dismissed' = '[]'::jsonb,'restore works');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','save'));
reset role;
update public.hub_connect_listings set hidden = true where id = pg_temp.connect_id('b');
set local role authenticated;
select pg_temp.connect_assert(public.hub_connect('directory')->'saved' = jsonb_build_array(pg_temp.connect_id('b'))
  and public.hub_connect('directory')->'listings' = '[]'::jsonb,'hidden saved ID remains available without listing content');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','unsave'));
select pg_temp.connect_assert(public.hub_connect('directory')->'saved' = '[]'::jsonb,'hidden saved preference can be removed');
reset role;
update public.hub_connect_listings set hidden = false where id = pg_temp.connect_id('b');
set local role authenticated;
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','dismiss'));
reset role;
update public.hub_connect_listings set approved = false where id = pg_temp.connect_id('b');
set local role authenticated;
select pg_temp.connect_assert(public.hub_connect('directory')->'dismissed' = jsonb_build_array(pg_temp.connect_id('b'))
  and public.hub_connect('directory')->'listings' = '[]'::jsonb,'unapproved dismissed ID remains opaque and removable');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','restore'));
select pg_temp.connect_assert(public.hub_connect('directory')->'dismissed' = '[]'::jsonb,'unapproved dismissed preference can be removed');
reset role;
update public.hub_connect_listings set approved = true where id = pg_temp.connect_id('b');
set local role authenticated;
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','save'));
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid(),'A cleared beat description'))$q$,
  '22023','cannot send another user excerpt');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid(),'Arbitrary unapproved text'))$q$,
  '22023','cannot send arbitrary excerpt');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()) || '{"date":"2027-02-30"}')$q$,
  '22023','invalid calendar date rejected');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()) || '{"requestKey":"bad"}')$q$,
  '22023','invalid request key rejected');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()) || jsonb_build_object('listingId',pg_temp.connect_id('a')))$q$,
  'P0002','self request rejected');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()) || jsonb_build_object('listingId',pg_temp.connect_id('c')))$q$,
  'P0002','hidden listing cannot receive introductions');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()) || jsonb_build_object('listingId',pg_temp.connect_id('b-beat')))$q$,
  'P0002','approved uncleared beat cannot receive a new introduction');
reset role;
update public.hub_connect_listings set cleared = true where id = pg_temp.connect_id('b-beat');
set local role authenticated;
select pg_temp.connect_assert(exists (select 1 from jsonb_array_elements(public.hub_connect('directory')->'listings') x
  where x->>'id' = pg_temp.connect_id('b-beat')::text),'approved cleared beat is discoverable');
select pg_temp.connect_save('beat-request',(public.hub_connect('introduce',pg_temp.connect_intro('72000000-0000-4000-8000-000000000009')
  || jsonb_build_object('listingId',pg_temp.connect_id('b-beat')))->>'requestId')::uuid);
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('beat-request'),'decision','cancel'))
  = '{"threadId":null,"status":"cancelled"}'::jsonb,'cleared beat permits an introduction');
reset role;
update public.hub_connect_listings set cleared = false where id = pg_temp.connect_id('b-beat');
set local role authenticated;
select pg_temp.connect_assert((public.hub_connect('introduce',pg_temp.connect_intro('72000000-0000-4000-8000-000000000009')
  || jsonb_build_object('listingId',pg_temp.connect_id('b-beat')))->>'requestId')::uuid = pg_temp.connect_id('beat-request'),
  'idempotent introduction retry survives beat clearance revocation');
select pg_temp.connect_save('decline',(public.hub_connect('introduce',pg_temp.connect_intro('72000000-0000-4000-8000-000000000001','My original production excerpt'))->>'requestId')::uuid);
select pg_temp.connect_assert((public.hub_connect('introduce',pg_temp.connect_intro('72000000-0000-4000-8000-000000000001','My original production excerpt'))->>'requestId')::uuid = pg_temp.connect_id('decline'),
  'introduction retry returns original ID');
reset role;
update public.hub_connect_listings set availability = 'unavailable' where id = pg_temp.connect_id('b');
set local role authenticated;
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()))$q$,
  'P0002','unavailable listing cannot receive a new introduction');
select pg_temp.connect_assert((public.hub_connect('introduce',pg_temp.connect_intro('72000000-0000-4000-8000-000000000001','My original production excerpt'))->>'requestId')::uuid = pg_temp.connect_id('decline'),
  'idempotent introduction retry survives unavailable recipient listing');
reset role;
update public.hub_connect_listings set availability = 'available' where id = pg_temp.connect_id('b');
set local role authenticated;
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro('72000000-0000-4000-8000-000000000001','My original production excerpt') || '{"scope":"Changed"}')$q$,
  '22023','introduction idempotency detects payload mismatch');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()))$q$,'22023','pending pair prevents duplicate introductions');
select pg_temp.connect_throws($q$select public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('decline'),'decision','accept'))$q$,
  '42501','sender cannot accept own introduction');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
select pg_temp.connect_assert(public.hub_connect('inbox') = '{"requests":[],"threads":[],"unread":0}'::jsonb,'outsider inbox isolated');
select pg_temp.connect_throws($q$select public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('decline'),'decision','accept'))$q$,
  'P0002','outsider cannot respond by guessed request ID');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.connect_assert(public.hub_connect('directory')->'saved' = '[]'::jsonb,'preferences do not cross users');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()) || jsonb_build_object('listingId',pg_temp.connect_id('a')))$q$,
  '22023','pending pair also prevents reverse introduction');
select pg_temp.connect_assert((select array_agg(key order by key) = array[
  'budget','created_at','date','excerpt','expires_at','id','listing_title','recipient_id','recipient_name','role',
  'scope','sender_id','sender_name','status','thread_id'] from jsonb_object_keys(public.hub_connect('inbox')->'requests'->0) key),
  'Introduction has exactly contracted keys without internal keys/locators');
select pg_temp.connect_throws($q$select public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('decline'),'decision','cancel'))$q$,
  '42501','recipient cannot cancel sender request');
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('decline'),'decision','decline')) = '{"threadId":null,"status":"declined"}'::jsonb,'decline returns status and creates no thread');
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('decline'),'decision','decline')) = '{"threadId":null,"status":"declined"}'::jsonb,'decline retry idempotent');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_save('cancel',(public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()))->>'requestId')::uuid);
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('cancel'),'decision','cancel')) = '{"threadId":null,"status":"cancelled"}'::jsonb,'sender cancels pending request with explicit status');
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('cancel'),'decision','cancel')) = '{"threadId":null,"status":"cancelled"}'::jsonb,'cancel retry idempotent');
select pg_temp.connect_save('accepted',(public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()))->>'requestId')::uuid);
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.connect_throws($q$select public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('cancel'),'decision','accept'))$q$,
  '22023','cancelled request cannot be accepted');
select pg_temp.connect_save('thread',(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('accepted'),'decision','accept'))->>'threadId')::uuid);
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('accepted'),'decision','accept'))
  = jsonb_build_object('threadId',pg_temp.connect_id('thread'),'status','accepted'),'accept retry returns unique thread and accepted status');
select pg_temp.connect_assert(public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))->'messages' = '[]'::jsonb,'accepted thread initially empty');
do $$
begin
  if pg_temp.connect_id('project') is not null then
    perform pg_temp.connect_throws('select public.hub_review_workspace(pg_temp.connect_id(''project''))','P0002','accepted introduction never grants private project access');
  end if;
end;
$$;
reset role;
select pg_temp.connect_assert((select count(*) = 1 from public.hub_connect_threads),'one thread after retry');
do $$
begin
  if pg_temp.connect_id('project') is not null then
    perform pg_temp.connect_assert(not exists (select 1 from public.hub_review_members
      where project_id = pg_temp.connect_id('project') and user_id = '71000000-0000-4000-8000-000000000002'),
      'acceptance never inserts review membership');
  end if;
end;
$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_throws($q$select public.hub_connect('send',pg_temp.connect_send(gen_random_uuid(),'Hello','Unapproved attachment'))$q$,
  '22023','message cannot attach arbitrary text');
select pg_temp.connect_save('message',(public.hub_connect('send',pg_temp.connect_send('73000000-0000-4000-8000-000000000001','Hello','My original production excerpt'))->>'messageId')::uuid);
select pg_temp.connect_assert((public.hub_connect('send',pg_temp.connect_send('73000000-0000-4000-8000-000000000001','Hello','My original production excerpt'))->>'messageId')::uuid = pg_temp.connect_id('message'),
  'message retry idempotent');
select pg_temp.connect_throws($q$select public.hub_connect('send',pg_temp.connect_send('73000000-0000-4000-8000-000000000001','Different','My original production excerpt'))$q$,
  '22023','message key detects payload mismatch');
select public.hub_connect('read',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'messageIds',jsonb_build_array(pg_temp.connect_id('message'))));
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.connect_assert((public.hub_connect('inbox')->>'unread')::integer = 1,'sender read does not mark recipient message read');
select pg_temp.connect_assert((public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))->'messages'->0->>'attachment') = 'My original production excerpt',
  'only text excerpt attachment is returned');
select pg_temp.connect_assert((select array_agg(key order by key) = array['attachment','body','created_at','id','read_at','request_key','sender_id','thread_id']
  from jsonb_object_keys(public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))->'messages'->0) key),'Message exact keys');
select pg_temp.connect_assert((select array_agg(key order by key) = array['id','last_message','muted','peer_id','peer_name','unread','updated_at']
  from jsonb_object_keys(public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))->'thread') key),'ThreadSummary exact keys');
select pg_temp.connect_throws($q$select public.hub_connect('read',jsonb_build_object('threadId',pg_temp.connect_id('thread')))$q$,
  '22023','read requires explicit messageIds');
do $$
declare bad jsonb;
begin
  for bad in select value from jsonb_array_elements('[null,[],"not-an-array",[null],["not-a-uuid"],[7]]'::jsonb) loop
    perform pg_temp.connect_throws(format('select public.hub_connect(''read'',jsonb_build_object(''threadId'',pg_temp.connect_id(''thread''),''messageIds'',%L::jsonb))',bad::text),
      '22023','invalid read messageIds rejected: ' || bad::text);
  end loop;
end;
$$;
select pg_temp.connect_throws($q$select public.hub_connect('read',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'messageIds',
  jsonb_build_array(pg_temp.connect_id('message'),upper(pg_temp.connect_id('message')::text))))$q$,
  '22023','read rejects duplicate canonical message UUIDs');
select pg_temp.connect_throws($q$select public.hub_connect('read',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'messageIds',
  (select jsonb_agg(md5(i::text)::uuid) from generate_series(1,301) i)))$q$,'22023','read caps acknowledgements at 300');
-- The client fetched the first message above; a later arrival must stay unread.
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_save('late-message',(public.hub_connect('send',pg_temp.connect_send(gen_random_uuid(),'Later arrival'))->>'messageId')::uuid);
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select public.hub_connect('read',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'messageIds',jsonb_build_array(pg_temp.connect_id('message'))));
select pg_temp.connect_assert((public.hub_connect('inbox')->>'unread')::integer = 1,'acknowledging fetched IDs leaves later arrival unread');
select pg_temp.connect_assert(exists (select 1 from jsonb_array_elements(public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))->'messages') x
  where x->>'id' = pg_temp.connect_id('late-message')::text and x->>'read_at' is null),'later message retains null read_at');
do $$
declare foreign_thread uuid; foreign_message uuid; own_message uuid;
begin
  reset role;
  insert into public.hub_connect_threads(user_low,user_high)
    values ('71000000-0000-4000-8000-000000000002','71000000-0000-4000-8000-000000000003') returning id into foreign_thread;
  insert into public.hub_connect_messages(thread_id,sender_id,body,request_key)
    values (foreign_thread,'71000000-0000-4000-8000-000000000003','Other thread fixture',gen_random_uuid()) returning id into foreign_message;
  set local role authenticated;
  own_message := (public.hub_connect('send',pg_temp.connect_send(gen_random_uuid(),'Own receipt fixture'))->>'messageId')::uuid;
  perform pg_temp.connect_assert(public.hub_connect('read',jsonb_build_object('threadId',pg_temp.connect_id('thread'),
    'messageIds',jsonb_build_array(own_message,foreign_message,gen_random_uuid()))) = '{}'::jsonb,
    'read ignores outgoing, other-thread and unknown IDs without leaking existence');
  reset role;
  perform pg_temp.connect_assert((select read_at is null from public.hub_connect_messages where id = own_message),'read cannot acknowledge an outgoing message');
  perform pg_temp.connect_assert((select read_at is null from public.hub_connect_messages where id = foreign_message),'read cannot acknowledge a message in another thread');
  delete from public.hub_connect_messages where id = foreign_message;
  delete from public.hub_connect_threads where id = foreign_thread;
  set local role authenticated;
end;
$$;
select public.hub_connect('read',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'messageIds',jsonb_build_array(pg_temp.connect_id('late-message'))));
select pg_temp.connect_assert((public.hub_connect('inbox')->>'unread')::integer = 0,'received read clears only acknowledged unread');
select public.hub_connect('mute',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'muted',true));
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_save('muted-message',(public.hub_connect('send',pg_temp.connect_send(gen_random_uuid(),'Muted message'))->>'messageId')::uuid);
reset role;
select pg_temp.connect_assert(not exists (select 1 from public.hub_connect_alerts
  where event_key = 'message:' || pg_temp.connect_id('muted-message')),'muted thread suppresses new-message alert');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.connect_assert((public.hub_connect('inbox')->>'unread')::integer = 1,'mute does not suppress message/unread');
select public.hub_connect('mute',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'muted',false));
select public.hub_connect('send',pg_temp.connect_send(gen_random_uuid(),'A response'));
select pg_temp.connect_save('b-alert',(public.hub_connect('alerts')->'alerts'->0->>'id')::uuid);
select pg_temp.connect_assert((select array_agg(key order by key) = array['body','created_at','id','kind','read_at','title']
  from jsonb_object_keys(public.hub_connect('alerts')->'alerts'->0) key),'Alert exact safe keys without target/event/recipient');
select pg_temp.connect_assert((public.hub_connect('openAlert',jsonb_build_object('alertId',pg_temp.connect_id('b-alert')))->>'href') ~ '^/messages\?(request|thread)=[0-9a-f-]{36}$',
  'openAlert returns only allowlisted canonical message path');
select public.hub_connect('emailPreference','{"enabled":true}');
select pg_temp.connect_assert((public.hub_connect('alerts')->>'emailOptIn')::boolean,'email preference persisted');
select public.hub_connect('alertRead','{"alertId":null}');
select pg_temp.connect_assert((public.hub_connect('alerts')->>'unread')::integer = 0,'alertRead null marks all caller alerts');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
select pg_temp.connect_assert(public.hub_connect('alerts') = '{"alerts":[],"emailOptIn":false,"unread":0}'::jsonb,'outsider alerts/email preference isolated');
select pg_temp.connect_throws($q$select public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))$q$,
  'P0002','outsider cannot fetch thread by ID');
select pg_temp.connect_throws($q$select public.hub_connect('send',pg_temp.connect_send(gen_random_uuid()))$q$,'P0002','outsider cannot send');
select pg_temp.connect_throws($q$select public.hub_connect('read',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'messageIds',jsonb_build_array(pg_temp.connect_id('message'))))$q$,'P0002','outsider cannot mark read');
select pg_temp.connect_throws($q$select public.hub_connect('mute',jsonb_build_object('threadId',pg_temp.connect_id('thread'),'muted',true))$q$,'P0002','outsider cannot mute');
select pg_temp.connect_throws($q$select public.hub_connect('openAlert',jsonb_build_object('alertId',pg_temp.connect_id('b-alert')))$q$,'P0002','alert ownership enforced');
select pg_temp.connect_throws($q$select public.hub_connect('report',jsonb_build_object('userId','71000000-0000-4000-8000-000000000001','threadId',pg_temp.connect_id('thread'),'reason','Fake context'))$q$,
  'P0002','report cannot attach outsider thread');

-- Block enforcement is symmetric and checked on every read/mutation/open.
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select public.hub_connect('block','{"userId":"71000000-0000-4000-8000-000000000002","blocked":true}');
select pg_temp.connect_assert(public.hub_connect('directory')->'listings' = '[]'::jsonb,'block removes peer discovery');
select pg_temp.connect_assert(public.hub_connect('directory')->'saved' = jsonb_build_array(pg_temp.connect_id('b')),
  'blocked saved preference remains an opaque caller-owned ID');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('b'),'kind','unsave'));
select pg_temp.connect_assert(public.hub_connect('directory')->'saved' = '[]'::jsonb,'blocked preference can be removed');
select pg_temp.connect_assert(public.hub_connect('inbox') = '{"requests":[],"threads":[],"unread":0}'::jsonb,'block removes pair inbox/history');
select pg_temp.connect_throws($q$select public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))$q$,'P0002','blocker cannot fetch thread');
select pg_temp.connect_throws($q$select public.hub_connect('send',pg_temp.connect_send(gen_random_uuid()))$q$,'P0002','blocker cannot send');
select public.hub_connect('report',jsonb_build_object('userId','71000000-0000-4000-8000-000000000002','threadId',pg_temp.connect_id('thread'),'reason','Private safety report'));
select pg_temp.connect_throws($q$select * from public.hub_connect_reports$q$,'42501','reports never exposed');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.connect_throws($q$select public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))$q$,'P0002','blocked peer cannot fetch');
select pg_temp.connect_throws($q$select public.hub_connect('openAlert',jsonb_build_object('alertId',pg_temp.connect_id('b-alert')))$q$,'P0002','blocked alert destination rechecked');
select pg_temp.connect_throws($q$select public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()) || jsonb_build_object('listingId',pg_temp.connect_id('a')))$q$,
  'P0002','blocked reverse introductions denied');
select public.hub_connect('block','{"userId":"71000000-0000-4000-8000-000000000001","blocked":true}');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select public.hub_connect('block','{"userId":"71000000-0000-4000-8000-000000000002","blocked":false}');
select pg_temp.connect_throws($q$select public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))$q$,'P0002','one-sided unblock cannot undo reverse block');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select public.hub_connect('block','{"userId":"71000000-0000-4000-8000-000000000001","blocked":false}');
select pg_temp.connect_assert(public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))->'thread'->>'id' = pg_temp.connect_id('thread')::text,
  'mutual unblock restores existing thread');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_save('blocked-pending',(public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()))->>'requestId')::uuid);
select public.hub_connect('block','{"userId":"71000000-0000-4000-8000-000000000002","blocked":true}');
select public.hub_connect('block','{"userId":"71000000-0000-4000-8000-000000000002","blocked":false}');
reset role;
select pg_temp.connect_assert((select status = 'cancelled' from public.hub_connect_introductions where id = pg_temp.connect_id('blocked-pending')),'blocking cancels pending pair requests');
select pg_temp.connect_assert((select count(*) = 1 from public.hub_connect_reports),'safety report persisted privately');
-- SQL-generated duplicate event replay is ignored by the unique key.
select public._hub_connect_alert('71000000-0000-4000-8000-000000000002','fixture-dedup','message','New message','You received a message.','thread',pg_temp.connect_id('thread'));
select public._hub_connect_alert('71000000-0000-4000-8000-000000000002','fixture-dedup','message','New message','You received a message.','thread',pg_temp.connect_id('thread'));
select pg_temp.connect_assert((select count(*) = 1 from public.hub_connect_alerts where event_key = 'fixture-dedup'),'event_key plus recipient deduplicates alerts');

-- Lazy expiration on respond AND inbox; no failed-statement rollback of expiry.
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_save('expired-respond',(public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()))->>'requestId')::uuid);
reset role;
select pg_temp.connect_assert((select expires_at-created_at between interval '6 days 23 hours 59 minutes' and interval '7 days 1 minute'
  from public.hub_connect_introductions where id = pg_temp.connect_id('expired-respond')),'introduction expires seven days after creation');
update public.hub_connect_introductions set expires_at = clock_timestamp()-interval '1 second' where id = pg_temp.connect_id('expired-respond');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('expired-respond'),'decision','accept')) = '{"threadId":null,"status":"expired"}'::jsonb,
  'expired accept returns explicit expiry and cannot create a thread');
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('expired-respond'),'decision','decline')) = '{"threadId":null,"status":"expired"}'::jsonb,
  'expired decline also reports expiry');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_assert(public.hub_connect('respond',jsonb_build_object('requestId',pg_temp.connect_id('expired-respond'),'decision','cancel')) = '{"threadId":null,"status":"expired"}'::jsonb,
  'expired sender cancel also reports expiry');
select pg_temp.connect_save('expired-inbox',(public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()))->>'requestId')::uuid);
reset role;
select pg_temp.connect_assert((select status = 'expired' from public.hub_connect_introductions where id = pg_temp.connect_id('expired-respond')),'respond durably marks expired');
update public.hub_connect_introductions set expires_at = clock_timestamp()-interval '1 second' where id = pg_temp.connect_id('expired-inbox');
set local role authenticated;
select pg_temp.connect_assert(exists (select 1 from jsonb_array_elements(public.hub_connect('inbox')->'requests') x
  where x->>'id' = pg_temp.connect_id('expired-inbox')::text and x->>'status' = 'expired'),'inbox lazily expires requests');
-- Editing approval and hidden checks apply even after prior access.
select public.hub_connect('publish',jsonb_build_object('listing',pg_temp.connect_draft('service','My original production excerpt')));
select pg_temp.connect_throws($q$select public.hub_connect('send',pg_temp.connect_send(gen_random_uuid(),'Hello','My original production excerpt'))$q$,
  '22023','editing listing revokes excerpt permission until reapproval');
reset role;
update public.hub_connect_listings set approved = true,hidden = true where id = pg_temp.connect_id('a');
set local role authenticated;
select pg_temp.connect_throws($q$select public.hub_connect('send',pg_temp.connect_send(gen_random_uuid(),'Hello','My original production excerpt'))$q$,
  '22023','hidden own excerpt cannot be attached');
reset role;
update public.hub_connect_listings set hidden = false where id = pg_temp.connect_id('a');
-- Membership is not cached from an earlier successful fetch.
update public.hub_connect_threads set user_high = '71000000-0000-4000-8000-000000000004' where id = pg_temp.connect_id('thread');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.connect_throws($q$select public.hub_connect('thread',jsonb_build_object('threadId',pg_temp.connect_id('thread')))$q$,'P0002','thread membership rechecked after revocation');
select pg_temp.connect_throws($q$select public.hub_connect('send',pg_temp.connect_send(gen_random_uuid()))$q$,'P0002','revoked thread member cannot send');
select pg_temp.connect_throws($q$select public.hub_connect('openAlert',jsonb_build_object('alertId',pg_temp.connect_id('b-alert')))$q$,'P0002','thread alert membership rechecked');
reset role;
update public.hub_connect_threads set user_high = '71000000-0000-4000-8000-000000000002' where id = pg_temp.connect_id('thread');

-- Optional real review integration: private project access is separate from DM.
do $$
declare version uuid; root_note uuid; alert_id uuid;
  mention_once uuid; mention_duplicates uuid; mention_reply uuid; ignored_mentions uuid;
  blocked_mention uuid; blocked_reply uuid;
begin
  if pg_temp.connect_id('project') is null then
    raise notice 'Review integration assertions skipped (review not installed)'; return;
  end if;
  insert into storage.objects(id,bucket_id,name,owner_id,metadata,user_metadata) values
    ('74000000-0000-4000-8000-000000000001','hub-audio','71000000-0000-4000-8000-000000000001/75000000-0000-4000-8000-000000000001.wav',
      '71000000-0000-4000-8000-000000000001','{"size":1024,"mimetype":"audio/wav"}','{"duration":60}');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform public.hub_review_member(pg_temp.connect_id('project'),p_email=>'connect-fixture-2@example.invalid',p_role=>'reviewer');
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
  select (x->>'id')::uuid into alert_id from jsonb_array_elements(public.hub_connect('alerts')->'alerts') x where x->>'kind' = 'review_invitation';
  perform pg_temp.connect_assert(alert_id is not null,'review member invitation emits alert');
  perform pg_temp.connect_save('review-alert',alert_id);
  perform pg_temp.connect_assert(public.hub_connect('openAlert',jsonb_build_object('alertId',alert_id))->>'href' = '/projects/' || pg_temp.connect_id('project'),
    'authorized member opens canonical project path');
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform public.hub_review_member(pg_temp.connect_id('project'),p_user=>'71000000-0000-4000-8000-000000000002',p_role=>'editor');
  version := public.hub_review_version(pg_temp.connect_id('project'),'75000000-0000-4000-8000-000000000001.wav',null,'Private summary',gen_random_uuid());
  root_note := public.hub_review_comment(version,'Private comment body',1000);
  perform public.hub_review_decide(version,'approved',0);
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
  perform public.hub_review_comment(version,'Private response',0,null,root_note);
  perform pg_temp.connect_assert(exists (select 1 from jsonb_array_elements(public.hub_connect('alerts')->'alerts') x where x->>'kind' = 'review_assignment'),'review assignment emits alert');
  perform pg_temp.connect_assert(exists (select 1 from jsonb_array_elements(public.hub_connect('alerts')->'alerts') x where x->>'kind' = 'review_delivery'),'review delivery emits alert');
  perform pg_temp.connect_assert(exists (select 1 from jsonb_array_elements(public.hub_connect('alerts')->'alerts') x where x->>'kind' = 'review_decision'),'review decision emits alert');
  perform pg_temp.connect_assert(public.hub_connect('alerts')::text not like '%Private summary%','review alerts never copy project content');
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform pg_temp.connect_assert(exists (select 1 from jsonb_array_elements(public.hub_connect('alerts')->'alerts') x where x->>'kind' = 'review_reply'),'review reply emits parent-author alert');

  mention_once := public.hub_review_comment(version,'Private mention text @[71000000-0000-4000-8000-000000000002]',2000);
  mention_duplicates := public.hub_review_comment(version,
    'Private duplicate text @[71000000-0000-4000-8000-000000000002] @[71000000-0000-4000-8000-000000000002]',3000);
  ignored_mentions := public.hub_review_comment(version,
    'Private ignored tokens @[71000000-0000-4000-8000-000000000001] @[71000000-0000-4000-8000-000000000003] @[79999999-0000-4000-8000-000000000099] @[not-a-uuid]',4000);
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
  mention_reply := public.hub_review_comment(version,
    'Private reply mention @[71000000-0000-4000-8000-000000000001] @[71000000-0000-4000-8000-000000000001]',0,null,root_note);
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform public.hub_connect('block','{"userId":"71000000-0000-4000-8000-000000000002","blocked":true}');
  blocked_mention := public.hub_review_comment(version,'Private blocked mention @[71000000-0000-4000-8000-000000000002]',5000);
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
  blocked_reply := public.hub_review_comment(version,'Private blocked reply @[71000000-0000-4000-8000-000000000001]',0,null,root_note);
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform public.hub_connect('block','{"userId":"71000000-0000-4000-8000-000000000002","blocked":false}');

  reset role;
  perform pg_temp.connect_assert((select count(*) = 1 from public.hub_connect_alerts
    where event_key = 'review_comment:' || mention_once and recipient_id = '71000000-0000-4000-8000-000000000002'
      and kind = 'review_mention' and title = 'Review mention' and body = 'You were mentioned in a review comment.'
      and target_kind = 'project' and target_id = pg_temp.connect_id('project')),
    'single explicit member mention emits a generic project alert');
  perform pg_temp.connect_assert((select count(*) = 1 from public.hub_connect_alerts
    where event_key = 'review_comment:' || mention_duplicates),'duplicate mention tokens produce one comment event per recipient');
  perform pg_temp.connect_assert((select count(*) = 1 and bool_and(kind = 'review_reply'
      and recipient_id = '71000000-0000-4000-8000-000000000001') from public.hub_connect_alerts
    where event_key = 'review_comment:' || mention_reply),'mentioned parent author receives one shared reply event');
  perform pg_temp.connect_assert(not exists (select 1 from public.hub_connect_alerts
    where event_key = 'review_comment:' || ignored_mentions and recipient_id = '71000000-0000-4000-8000-000000000003'),
    'mention of existing account outside the project is ignored');
  perform pg_temp.connect_assert(not exists (select 1 from public.hub_connect_alerts
    where event_key = 'review_comment:' || ignored_mentions and recipient_id = '71000000-0000-4000-8000-000000000001'),
    'self mention is ignored');
  perform pg_temp.connect_assert(not exists (select 1 from public.hub_connect_alerts
    where event_key = 'review_comment:' || ignored_mentions),'nonexistent and malformed mentions are also ignored');
  perform pg_temp.connect_assert(not exists (select 1 from public.hub_connect_alerts
    where event_key = 'review_comment:' || blocked_mention),'actor blocking member suppresses mention alert');
  perform pg_temp.connect_assert(not exists (select 1 from public.hub_connect_alerts
    where event_key = 'review_comment:' || blocked_reply),'recipient blocking actor suppresses reply and mention alert');
  select id into alert_id from public.hub_connect_alerts where event_key = 'review_comment:' || mention_once
    and recipient_id = '71000000-0000-4000-8000-000000000002';
  perform pg_temp.connect_save('mention-alert',alert_id);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
  perform pg_temp.connect_assert(public.hub_connect('openAlert',jsonb_build_object('alertId',alert_id))->>'href' = '/projects/' || pg_temp.connect_id('project'),
    'current member can open mention alert');
  perform pg_temp.connect_assert(public.hub_connect('alerts')::text not like '%Private mention text%'
    and public.hub_connect('alerts')::text not like '%@[%','mention alerts do not copy comment text or tokens');
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform public.hub_review_member(pg_temp.connect_id('project'),p_user=>'71000000-0000-4000-8000-000000000002',p_remove=>true);
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
  perform pg_temp.connect_throws('select public.hub_connect(''openAlert'',jsonb_build_object(''alertId'',pg_temp.connect_id(''review-alert'')))',
    'P0002','review membership rechecked on open after revocation');
  perform pg_temp.connect_throws('select public.hub_connect(''openAlert'',jsonb_build_object(''alertId'',pg_temp.connect_id(''mention-alert'')))',
    'P0002','mention alert access rechecked after membership revocation');
  perform pg_temp.connect_assert(not exists (select 1 from jsonb_array_elements(public.hub_connect('alerts')->'alerts') x where x->>'kind' like 'review_%'),
    'revoked project alerts are not fetched');
  reset role;
end;
$$;

-- Isolate budgets from earlier fixtures using privileged SQL (clients cannot).
delete from public.hub_connect_rate_events where user_id = '71000000-0000-4000-8000-000000000001' and action in ('introduce','send','rpc');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
do $$
declare i integer; request_id uuid;
begin
  for i in 1..10 loop
    request_id := (public.hub_connect('introduce',pg_temp.connect_intro(gen_random_uuid()))->>'requestId')::uuid;
    perform public.hub_connect('respond',jsonb_build_object('requestId',request_id,'decision','cancel'));
  end loop;
  perform pg_temp.connect_throws('select public.hub_connect(''introduce'',pg_temp.connect_intro(gen_random_uuid()))','54000','durable ten introductions per rolling day');
  for i in 1..30 loop perform public.hub_connect('send',pg_temp.connect_send(gen_random_uuid(),'Rate fixture')); end loop;
  perform pg_temp.connect_throws('select public.hub_connect(''send'',pg_temp.connect_send(gen_random_uuid()))','54000','durable thirty messages per rolling minute');
  perform pg_temp.connect_assert((public.hub_connect('send',pg_temp.connect_send('73000000-0000-4000-8000-000000000001','Hello','My original production excerpt'))->>'messageId')::uuid = pg_temp.connect_id('message'),
    'idempotent retry works even with exhausted send budget');
end;
$$;
reset role;
select pg_temp.connect_assert((select count(*) = 10 from public.hub_connect_rate_events
  where user_id = '71000000-0000-4000-8000-000000000001' and action = 'introduce'),'daily limit is durable rows, not session state');
select pg_temp.connect_assert((select count(*) = 30 from public.hub_connect_rate_events
  where user_id = '71000000-0000-4000-8000-000000000001' and action = 'send'),'message rate limit durable and retries do not count');

-- Account D has no prior RPC traffic: domain errors must charge its outer
-- budget, while action-local rate rows, pair rows and lazy-expiry writes vanish.
do $$
declare before_counts jsonb; after_counts jsonb; expired_request uuid; result jsonb; i integer; authorization_attempts bigint;
begin
  select count(*) into authorization_attempts from public.hub_connect_rate_events
    where user_id = '71000000-0000-4000-8000-000000000001' and action = 'rpc';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
  perform pg_temp.connect_throws('select public.hub_connect(''respond'',jsonb_build_object(''requestId'',pg_temp.connect_id(''accepted''),''decision'',''accept''))',
    '42501','participant authorization failure returns sanitized code');
  reset role;
  perform pg_temp.connect_assert((select count(*) = authorization_attempts + 1 from public.hub_connect_rate_events
    where user_id = '71000000-0000-4000-8000-000000000001' and action = 'rpc'),'authorization failure retains outer RPC accounting');
  insert into public.hub_connect_rate_events(user_id,action)
    select '71000000-0000-4000-8000-000000000004','introduce' from generate_series(1,10);
  insert into public.hub_connect_introductions(listing_id,sender_id,recipient_id,sender_name,recipient_name,
    listing_title,role,scope,date,request_key,request_payload,expires_at)
  values (pg_temp.connect_id('b'),'71000000-0000-4000-8000-000000000004','71000000-0000-4000-8000-000000000002',
    'Connect fixture 4','Connect fixture 2','Fixture person','Producer','Expired action rollback fixture','2027-01-20',
    gen_random_uuid(),'{}',clock_timestamp()-interval '1 second') returning id into expired_request;
  select jsonb_build_object('requests',(select count(*) from public.hub_connect_introductions),
    'listings',(select count(*) from public.hub_connect_listings),'threads',(select count(*) from public.hub_connect_threads),
    'messages',(select count(*) from public.hub_connect_messages),'alerts',(select count(*) from public.hub_connect_alerts),
    'pairs',(select count(*) from public.hub_connect_pairs)) into before_counts;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000004',true);
  perform pg_temp.connect_throws('select public.hub_connect(''approve'')','22023','invalid action returns sanitized error and charges an attempt');
  perform pg_temp.connect_throws('select public.hub_connect(null)','22023','null action is charged');
  perform pg_temp.connect_throws('select public.hub_connect(''directory'',''[]'')','22023','nonobject body is charged');
  perform pg_temp.connect_throws('select public.hub_connect(''directory'',null)','22023','null body is charged');
  perform pg_temp.connect_throws('select public.hub_connect(''directory'',jsonb_build_object(''ignored'',repeat(''x'',33000)))',
    '22023','oversized body is charged');
  perform pg_temp.connect_throws('select public.hub_connect(''thread'',jsonb_build_object(''threadId'',gen_random_uuid()))',
    'P0002','resource-not-found failure is charged');
  perform pg_temp.connect_throws('select public.hub_connect(''publish'',jsonb_build_object(''listing'',pg_temp.connect_draft(''person'') || jsonb_build_object(''title'',''   '')))',
    '22023','publish failure after action rate accounting is charged');
  perform pg_temp.connect_throws('select public.hub_connect(''introduce'',pg_temp.connect_intro(gen_random_uuid()))',
    '54000','action rate failure after lazy expiry is charged');
  reset role;
  perform pg_temp.connect_assert((select count(*) = 8 from public.hub_connect_rate_events
    where user_id = '71000000-0000-4000-8000-000000000004' and action = 'rpc'),
    'all eight handled failures retain outer RPC accounting');
  perform pg_temp.connect_assert(exists (select 1 from public.hub_connect_state
    where user_id = '71000000-0000-4000-8000-000000000004'),'caller state survives first failing action');
  perform pg_temp.connect_assert(not exists (select 1 from public.hub_connect_rate_events
    where user_id = '71000000-0000-4000-8000-000000000004' and action = 'publish'),
    'failed publish rolls back its action-local rate insertion');
  perform pg_temp.connect_assert((select status = 'pending' from public.hub_connect_introductions where id = expired_request),
    'failed introduction rolls back partial lazy-expiry update');
  select jsonb_build_object('requests',(select count(*) from public.hub_connect_introductions),
    'listings',(select count(*) from public.hub_connect_listings),'threads',(select count(*) from public.hub_connect_threads),
    'messages',(select count(*) from public.hub_connect_messages),'alerts',(select count(*) from public.hub_connect_alerts),
    'pairs',(select count(*) from public.hub_connect_pairs)) into after_counts;
  perform pg_temp.connect_assert(after_counts = before_counts,'handled action failures leave no partial domain or pair writes');
  set local role authenticated;
  for i in 9..240 loop
    result := public.hub_connect('not-an-action');
    if result <> '{"_connect_error":{"code":"22023"}}'::jsonb then
      raise exception 'Expected sanitized charged validation error, got %',result;
    end if;
  end loop;
  perform pg_temp.connect_throws('select public.hub_connect(''directory'')','54000','total RPC limiter also caps failing-action attacks');
  reset role;
  perform pg_temp.connect_assert((select count(*) = 240 from public.hub_connect_rate_events
    where user_id = '71000000-0000-4000-8000-000000000004' and action = 'rpc'),
    'exhausted total budget stays at 240 after rejected overlimit attempt');
end;
$$;

-- A large moderated directory remains bounded; synthetic accounts roll back.
insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select md5('connect-directory-fixture-' || i)::uuid,'connect-directory-' || i || '@example.invalid',now(),'{}','{}',now(),now()
  from generate_series(1,301) i;
insert into public.hub_profiles(id,email,display_name,roles,default_role)
select md5('connect-directory-fixture-' || i)::uuid,'connect-directory-' || i || '@example.invalid','Bounded directory ' || i,
  array['Producer']::public."HubRole"[],'Producer' from generate_series(1,301) i;
insert into public.hub_connect_listings(owner_id,kind,title,description,role,genre,language,location,service_type,availability,approved)
select md5('connect-directory-fixture-' || i)::uuid,'person','Directory fixture','','','','','','','available',true from generate_series(1,301) i;
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.connect_assert(jsonb_array_length(public.hub_connect('directory')->'listings') = 300,'directory hard bound of 300');
reset role;
-- Fill the preference quota, then withdraw every referenced listing. Returning
-- opaque IDs must still make both preference kinds removable to recover quota.
insert into public.hub_connect_preferences(user_id,listing_id,kind)
select '71000000-0000-4000-8000-000000000001',l.id,case when i % 2 = 1 then 'save' else 'dismiss' end
  from generate_series(1,300) i join public.hub_connect_listings l on l.owner_id = md5('connect-directory-fixture-' || i)::uuid;
update public.hub_connect_listings set hidden = true,approved = false
  where owner_id in (select md5('connect-directory-fixture-' || i)::uuid from generate_series(1,300) i);
select pg_temp.connect_save('quota-save',(select id from public.hub_connect_listings where owner_id = md5('connect-directory-fixture-1')::uuid));
select pg_temp.connect_save('quota-dismiss',(select id from public.hub_connect_listings where owner_id = md5('connect-directory-fixture-2')::uuid));
select pg_temp.connect_save('quota-new',(select id from public.hub_connect_listings where owner_id = md5('connect-directory-fixture-301')::uuid));
set local role authenticated;
select pg_temp.connect_assert(jsonb_array_length(public.hub_connect('directory')->'saved') = 150
  and jsonb_array_length(public.hub_connect('directory')->'dismissed') = 150,'all 300 undiscoverable preference IDs remain available');
select pg_temp.connect_assert(not exists (select 1 from jsonb_array_elements(public.hub_connect('directory')->'listings') x
  where (public.hub_connect('directory')->'saved') ? (x->>'id') or (public.hub_connect('directory')->'dismissed') ? (x->>'id')),
  'opaque preference retention exposes no withdrawn listing content');
select pg_temp.connect_throws($q$select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('quota-new'),'kind','save'))$q$,
  '54000','preference quota remains enforced');
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('quota-save'),'kind','unsave'));
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('quota-dismiss'),'kind','restore'));
select public.hub_connect('preference',jsonb_build_object('listingId',pg_temp.connect_id('quota-new'),'kind','save'));
select pg_temp.connect_assert(jsonb_array_length(public.hub_connect('directory')->'saved') = 150
  and jsonb_array_length(public.hub_connect('directory')->'dismissed') = 149,'removing opaque preferences recovers usable quota');
reset role;
select count(*) as passed_connect_assertions from pg_temp.connect_fixture_assertions;
rollback;
