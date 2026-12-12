-- Run: psql -v ON_ERROR_STOP=1 -f tests/plugin-rls.sql
-- As a migration-capable role in a DISPOSABLE LOCAL Supabase-shaped database,
-- after baseline, review and plugin migrations. No hosted database is needed.
-- All changes roll back. Storage rows below are SYNTHETIC metadata, not WAVs:
-- the server must independently verify real bytes before calling commit.
-- Single-session optimistic/lock-order checks do not prove parallel scheduling.
begin;

create temporary table plugin_fixture_values(label text primary key, value jsonb not null);
create temporary table plugin_fixture_assertions(label text not null);
grant select, insert, update on pg_temp.plugin_fixture_values to service_role, authenticated, anon;
grant select, insert on pg_temp.plugin_fixture_assertions to service_role, authenticated, anon;
create function pg_temp.plugin_value(p_label text) returns jsonb language sql as $$
  select value from pg_temp.plugin_fixture_values where label = p_label
$$;
create function pg_temp.plugin_id(p_label text) returns uuid language sql as $$
  select (value #>> '{}')::uuid from pg_temp.plugin_fixture_values where label = p_label
$$;
create function pg_temp.plugin_save(p_label text, p_value jsonb) returns jsonb language sql as $$
  insert into pg_temp.plugin_fixture_values values (p_label, p_value)
  on conflict (label) do update set value = excluded.value returning value
$$;
create function pg_temp.plugin_assert(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'Assertion failed: %', p_label; end if;
  insert into pg_temp.plugin_fixture_assertions values (p_label);
end;
$$;
-- Dynamic SQL exists only in this invoker-only test helper, never an app RPC.
create function pg_temp.plugin_throws(p_sql text, p_state text, p_label text) returns void language plpgsql as $$
declare actual text;
begin
  begin execute p_sql;
  exception when others then
    get stacked diagnostics actual = returned_sqlstate;
    if actual <> p_state then raise exception '%: expected %, got % (%)', p_label, p_state, actual, sqlerrm; end if;
    insert into pg_temp.plugin_fixture_assertions values (p_label);
    return;
  end;
  raise exception '%: expected %, but succeeded', p_label, p_state;
end;
$$;
create function pg_temp.plugin_manifest(p_key text, p_parent uuid default null, p_bytes bigint default 1024) returns jsonb language sql as $$
  select jsonb_build_object('schema', 1, 'requestKey', p_key, 'projectId', pg_temp.plugin_id('project'),
    'trackId', pg_temp.plugin_id('project'), 'parentVersionId', p_parent,
    'files', jsonb_build_array(jsonb_build_object('kind', 'mix', 'name', 'Studio mix.wav', 'bytes', p_bytes, 'sha256', repeat('d', 64))))
$$;

insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  ('71000000-0000-4000-8000-000000000001','plugin-owner@example.invalid',now(),'{}','{}',now(),now()),
  ('71000000-0000-4000-8000-000000000002','plugin-member@example.invalid',now(),'{}','{}',now(),now()),
  ('71000000-0000-4000-8000-000000000003','plugin-outsider@example.invalid',now(),'{}','{}',now(),now()),
  ('71000000-0000-4000-8000-000000000004','plugin-unverified@example.invalid',null,'{}','{}',now(),now());
select pg_temp.plugin_save('owner', to_jsonb('71000000-0000-4000-8000-000000000001'::text));
select pg_temp.plugin_save('member', to_jsonb('71000000-0000-4000-8000-000000000002'::text));
select pg_temp.plugin_save('outsider', to_jsonb('71000000-0000-4000-8000-000000000003'::text));
select pg_temp.plugin_save('unverified', to_jsonb('71000000-0000-4000-8000-000000000004'::text));
select pg_temp.plugin_save('project', to_jsonb('72000000-0000-4000-8000-000000000001'::text));
select pg_temp.plugin_save('other_project', to_jsonb('72000000-0000-4000-8000-000000000002'::text));
insert into public.hub_review_projects(id,title,owner_id) values
  (pg_temp.plugin_id('project'),'Plugin fixture',pg_temp.plugin_id('owner')),
  (pg_temp.plugin_id('other_project'),'Other project',pg_temp.plugin_id('outsider'));
insert into public.hub_review_members(project_id,user_id,role) values
  (pg_temp.plugin_id('project'),pg_temp.plugin_id('owner'),'owner'),
  (pg_temp.plugin_id('project'),pg_temp.plugin_id('member'),'editor'),
  (pg_temp.plugin_id('other_project'),pg_temp.plugin_id('outsider'),'owner');

select pg_temp.plugin_assert((select count(*) = 4 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname like 'hub_plugin_%' and c.relkind='r' and c.relrowsecurity), 'all four plugin tables have RLS');
select pg_temp.plugin_assert(not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role')) roles(name)
  where n.nspname='public' and c.relname like 'hub_plugin_%' and c.relkind='r'
    and has_table_privilege(roles.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')), 'no direct plugin table grants, even service_role');
select pg_temp.plugin_assert(not exists (select 1 from pg_policies where schemaname='public' and tablename like 'hub_plugin_%'), 'no client plugin table policies');
select pg_temp.plugin_assert(not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and (p.proname like 'hub_plugin_%' or p.proname like '\_hub_plugin_%' escape '\')
    and (not p.prosecdef or not ('search_path=""'=any(coalesce(p.proconfig,array[]::text[])))
      or has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE')
      or exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'))), 'all plugin functions hardened and denied to PUBLIC/anon/authenticated');
select pg_temp.plugin_assert((select count(*)=12 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like 'hub_plugin_%' and has_function_privilege('service_role',p.oid,'EXECUTE')), 'exactly twelve service RPCs');
select pg_temp.plugin_assert(not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like '\_hub_plugin_%' escape '\' and has_function_privilege('service_role',p.oid,'EXECUTE')), 'internal helpers not service RPCs');
select pg_temp.plugin_assert((select not public and file_size_limit=10485760 from storage.buckets where id='hub-plugin-uploads'), 'private ten-MiB plugin bucket');

set local role anon;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('b',64),'Studio')$q$,'42501','anonymous pairing RPC denied');
select pg_temp.plugin_throws($q$select * from public.hub_plugin_pairings$q$,'42501','anonymous pairings hidden');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_throws($q$select public.hub_plugin_devices(pg_temp.plugin_id('owner'))$q$,'42501','browser cannot supply an actor to service RPC');
select pg_temp.plugin_throws($q$select * from public.hub_plugin_devices$q$,'42501','browser device hashes hidden');
select pg_temp.plugin_throws($q$select * from public.hub_plugin_upload_intents$q$,'42501','browser upload grants hidden');
select pg_temp.plugin_throws($q$insert into storage.objects(bucket_id,name,owner_id) values ('hub-plugin-uploads','71000000-0000-4000-8000-000000000001/73000000-0000-4000-8000-000000000001.wav',auth.uid()::text)$q$,'42501','browser cannot upload into plugin bucket');

set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start('raw-code',repeat('b',64),'Studio')$q$,'22023','raw pairing code rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('A',64),repeat('b',64),'Studio')$q$,'22023','uppercase hash rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),null,'Studio')$q$,'22023','null poll hash rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('b',64),E'\t\n')$q$,'22023','blank name rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('b',64),repeat('x',81))$q$,'22023','overlong device name rejected');
select pg_temp.plugin_save('pair',public.hub_plugin_pair_start(repeat('a',64),repeat('b',64),'Studio desktop'));
select pg_temp.plugin_assert((pg_temp.plugin_value('pair')->>'expiresAt')::timestamptz between clock_timestamp()+interval '9 minutes' and clock_timestamp()+interval '11 minutes','pairing ten-minute lifetime');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('e',64),'Duplicate')$q$,'40001','pairing code cannot be reused');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(pg_temp.plugin_id('unverified'),repeat('a',64))$q$,'P0002','unverified actor cannot inspect');
select pg_temp.plugin_throws($q$select public.hub_plugin_devices(null)$q$,'P0002','null actor denied');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(pg_temp.plugin_id('owner'),repeat('0',64))$q$,'P0002','missing code hidden');
select pg_temp.plugin_assert(public.hub_plugin_pair_inspect(pg_temp.plugin_id('owner'),repeat('a',64))->>'deviceName'='Studio desktop','inspection gets requested device name');
select pg_temp.plugin_assert(public.hub_plugin_pair_claim(repeat('b',64),repeat('c',64))->>'status'='pending','unapproved polling returns pending');
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('early'))$q$,'28000','pending poll does not activate credential');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(pg_temp.plugin_id('member'),repeat('a',64),pg_temp.plugin_id('project'))$q$,'P0002','even editor cannot approve');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(pg_temp.plugin_id('unverified'),repeat('a',64),pg_temp.plugin_id('project'))$q$,'P0002','unverified approval denied');
select pg_temp.plugin_assert(public.hub_plugin_pair_approve(pg_temp.plugin_id('owner'),repeat('a',64),pg_temp.plugin_id('project'))='{"ok":true}'::jsonb,'owner approves');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(pg_temp.plugin_id('owner'),repeat('a',64),pg_temp.plugin_id('project'))$q$,'40001','approval once only');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(pg_temp.plugin_id('owner'),repeat('a',64))$q$,'40001','approved code cannot be inspected for another approval');
reset role;
select pg_temp.plugin_assert((select credential_hash is null and name='Studio desktop' and expires_at between clock_timestamp()+interval '89 days' and clock_timestamp()+interval '91 days'
  from public.hub_plugin_devices where pairing_id=(pg_temp.plugin_value('pair')->>'pairingId')::uuid),'approval reserves named ninety-day device without token');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('unclaimed'))$q$,'28000','approved credential unavailable before claim');
select pg_temp.plugin_save('claim',public.hub_plugin_pair_claim(repeat('b',64),repeat('c',64)));
select pg_temp.plugin_save('device',pg_temp.plugin_value('claim')->'deviceId');
select pg_temp.plugin_assert(pg_temp.plugin_value('claim')->>'status'='approved' and pg_temp.plugin_value('claim')->>'scope'='mix:upload'
  and (pg_temp.plugin_value('claim')->>'projectId')::uuid=pg_temp.plugin_id('project'),'claim activates fixed project and scope');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_claim(repeat('b',64),repeat('e',64))$q$,'40001','claim once only, no credential replacement');
select pg_temp.plugin_assert(jsonb_array_length(public.hub_plugin_devices(pg_temp.plugin_id('owner')))=1
  and public.hub_plugin_devices(pg_temp.plugin_id('owner'))->0->>'projectTitle'='Plugin fixture','own device listing');
select pg_temp.plugin_assert(public.hub_plugin_devices(pg_temp.plugin_id('outsider'))='[]'::jsonb,'foreign device listing empty');
select pg_temp.plugin_throws($q$select public.hub_plugin_revoke(pg_temp.plugin_id('outsider'),pg_temp.plugin_id('device'))$q$,'P0002','foreign revoke hidden');
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('0',64),pg_temp.plugin_manifest('invalid-device'))$q$,'28000','invalid device denied');

-- Strict JSON shape/type/path validation, including JSON null (not SQL NULL).
do $$
declare bad jsonb; n integer:=0;
begin
  for bad in select value from jsonb_array_elements(jsonb_build_array(
    null, '[]'::jsonb, pg_temp.plugin_manifest('bad')-'parentVersionId',
    pg_temp.plugin_manifest('bad')||'{"extra":true}', pg_temp.plugin_manifest('bad')||'{"schema":2}',
    pg_temp.plugin_manifest('bad')||'{"requestKey":"bad/key"}', pg_temp.plugin_manifest('bad')||'{"requestKey":null}',
    pg_temp.plugin_manifest('bad')||jsonb_build_object('requestKey',repeat('x',101)),
    pg_temp.plugin_manifest('bad')||'{"trackId":"71000000-0000-4000-8000-000000000002"}',
    pg_temp.plugin_manifest('bad')||'{"projectId":"not-uuid"}', pg_temp.plugin_manifest('bad')||'{"parentVersionId":false}',
    pg_temp.plugin_manifest('bad')||'{"summary":null}', pg_temp.plugin_manifest('bad')||jsonb_build_object('summary',repeat('x',1001)),
    pg_temp.plugin_manifest('bad')||'{"files":{}}', pg_temp.plugin_manifest('bad')||'{"files":[]}',
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0}','null'),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,kind}','null'),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,kind}','"stem"'),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,path}','"chosen/path"'),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,name}','"../mix.wav"'),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,name}','"mix.mp3"'),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,name}',to_jsonb(repeat('x',117)||'.wav')),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,bytes}','"1024"'),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,bytes}','44.5'),
    jsonb_set(pg_temp.plugin_manifest('bad'),'{files,0,sha256}',to_jsonb(repeat('D',64))),
    pg_temp.plugin_manifest('bad',null,43), pg_temp.plugin_manifest('bad',null,10485761)
  )) loop
    n:=n+1;
    perform pg_temp.plugin_throws(format('select public.hub_plugin_prepare(%L,%L::jsonb)',repeat('c',64),bad),'22023','invalid manifest '||n);
  end loop;
end;
$$;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('foreign')||jsonb_build_object('projectId',pg_temp.plugin_id('other_project'),'trackId',pg_temp.plugin_id('other_project')))$q$,'P0002','device cannot choose another project');
select pg_temp.plugin_save('u1',public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('first')));
select pg_temp.plugin_save('upload1',pg_temp.plugin_value('u1')->'uploadId');
select pg_temp.plugin_assert(pg_temp.plugin_value('u1')->>'file'=pg_temp.plugin_id('upload1')::text||'.wav'
  and (pg_temp.plugin_value('u1')->>'ownerId')::uuid=pg_temp.plugin_id('owner') and pg_temp.plugin_value('u1')->'versionId'='null'::jsonb
  and not (pg_temp.plugin_value('u1') ?| array['path','url','credentialHash','grantHash']),'prepare returns only server-generated locators');
select pg_temp.plugin_assert(public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('first'))=pg_temp.plugin_value('u1'),'prepare retry exact descriptor');
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('first')||'{"summary":"changed"}')$q$,'40001','same request key changed payload conflicts');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1'))$q$,'55000','completion requires issued grant');
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('upload1'),'raw')$q$,'22023','raw grant rejected');
select pg_temp.plugin_save('g1',public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('1',64)));
select pg_temp.plugin_assert(public.hub_plugin_transfer(pg_temp.plugin_id('upload1'),repeat('1',64))=pg_temp.plugin_value('g1'),'exact grant authorizes transfer');
select pg_temp.plugin_throws($q$select public.hub_plugin_transfer(pg_temp.plugin_id('upload1'),repeat('2',64))$q$,'28000','incorrect grant denied');
select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('2',64));
select pg_temp.plugin_throws($q$select public.hub_plugin_transfer(pg_temp.plugin_id('upload1'),repeat('1',64))$q$,'28000','rotation invalidates former grant');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),'73000000-0000-4000-8000-000000000099')$q$,'P0002','missing upload hidden');
select pg_temp.plugin_save('stale',public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('will-be-stale')));
select public.hub_plugin_grant(repeat('c',64),(pg_temp.plugin_value('stale')->>'uploadId')::uuid,repeat('3',64));
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('e',64),1024,1000)$q$,'22023','server checksum mismatch rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1025,1000)$q$,'22023','server size mismatch rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,0)$q$,'22023','invalid WAV duration rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,1000)$q$,'22023','commit requires exact stored object');
reset role;
-- A same-path legacy-bucket object must NOT satisfy plugin commit.
insert into storage.objects(bucket_id,name,owner_id,metadata) values
  ('hub-audio',pg_temp.plugin_id('owner')::text||'/'||pg_temp.plugin_id('upload1')::text||'.wav',pg_temp.plugin_id('owner')::text,'{"size":1024,"mimetype":"audio/wav"}');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,1000)$q$,'22023','wrong bucket cannot satisfy commit');
reset role;
insert into storage.objects(bucket_id,name,owner_id,metadata) values
  ('hub-plugin-uploads',pg_temp.plugin_id('owner')::text||'/'||pg_temp.plugin_id('upload1')::text||'.wav',null,'{"size":1023,"mimetype":"audio/wav"}');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,1000)$q$,'22023','stored size mismatch rejected');
reset role;
update storage.objects set metadata='{"size":1024,"mimetype":"application/octet-stream"}' where bucket_id='hub-plugin-uploads';
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,1000)$q$,'22023','stored mimetype mismatch rejected');
reset role;
update storage.objects set metadata='{"size":1024,"mimetype":"audio/wav"}' where bucket_id='hub-plugin-uploads';
set local role service_role;
select pg_temp.plugin_save('commit1',public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,1000));
select pg_temp.plugin_save('v1',pg_temp.plugin_value('commit1')->'versionId');
select pg_temp.plugin_assert(public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,1000)=pg_temp.plugin_value('commit1'),'duplicate commit returns original');
select pg_temp.plugin_assert((public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1'))->>'versionId')::uuid=pg_temp.plugin_id('v1'),'completed lookup returns original version');
select pg_temp.plugin_throws($q$select public.hub_plugin_transfer(pg_temp.plugin_id('upload1'),repeat('2',64))$q$,'40001','completed upload cannot be overwritten');
select pg_temp.plugin_assert((public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('will-be-stale'))->>'uploadId')::uuid=(pg_temp.plugin_value('stale')->>'uploadId')::uuid,'prepare retry preserves stale original');
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('c',64),(pg_temp.plugin_value('stale')->>'uploadId')::uuid,repeat('4',64))$q$,'40001','renewal rejects stale parent');
select pg_temp.plugin_throws($q$select public.hub_plugin_transfer((pg_temp.plugin_value('stale')->>'uploadId')::uuid,repeat('3',64))$q$,'40001','transfer rejects stale parent');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),(pg_temp.plugin_value('stale')->>'uploadId')::uuid)$q$,'40001','completion rejects stale parent');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),(pg_temp.plugin_value('stale')->>'uploadId')::uuid,repeat('d',64),1024,1000)$q$,'40001','commit rejects stale parent');
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('new-stale'))$q$,'40001','new request requires latest parent');
reset role;
select pg_temp.plugin_assert((select count(*)=1 from public.hub_review_versions where project_id=pg_temp.plugin_id('project')),'one immutable version after duplicate commits');
select pg_temp.plugin_assert((select v.summary='AI Studio export' and v.duration_ms=1000 and v.created_by=v.storage_owner_id
  and v.storage_owner_id=pg_temp.plugin_id('owner') and v.request_key=u.version_request_key and v.file=u.id::text||'.wav'
  from public.hub_review_versions v join public.hub_plugin_upload_intents u on u.version_id=v.id where v.id=pg_temp.plugin_id('v1')),'review adapter identity and random request key');
select pg_temp.plugin_assert((select latest_version_id=pg_temp.plugin_id('v1') from public.hub_review_projects where id=pg_temp.plugin_id('project')),'commit updates latest atomically');
select pg_temp.plugin_throws($q$update public.hub_review_versions set summary='rewrite' where id=pg_temp.plugin_id('v1')$q$,'42501','plugin version remains immutable');

-- Media authorization must use the exact linked object, not same path in legacy bucket.
-- First resolve with both same-path objects present, then remove the decoy.
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.plugin_assert(public.hub_review_media(pg_temp.plugin_id('v1'))=jsonb_build_object('bucket','hub-plugin-uploads','owner_id',pg_temp.plugin_id('owner'),'file',pg_temp.plugin_id('upload1')::text||'.wav'),'member gets exact plugin bucket');
reset role;
update storage.objects set name=pg_temp.plugin_id('owner')::text||'/73000000-0000-4000-8000-000000000003.wav' where bucket_id='hub-plugin-uploads';
set local role authenticated;
select pg_temp.plugin_throws($q$select public.hub_review_media(pg_temp.plugin_id('v1'))$q$,'P0002','media rejects changed linked object even with same-path legacy decoy');
reset role;
update storage.objects set name=pg_temp.plugin_id('owner')::text||'/'||pg_temp.plugin_id('upload1')::text||'.wav' where bucket_id='hub-plugin-uploads';
set local role authenticated;
select pg_temp.plugin_assert((select count(*)=0 from storage.objects where bucket_id='hub-plugin-uploads'),'membership grants no direct plugin Storage reads');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_assert((select count(*)=0 from storage.objects where bucket_id='hub-plugin-uploads'),'owner also has no direct plugin Storage reads');
reset role;
delete from storage.objects where bucket_id='hub-audio' and name=pg_temp.plugin_id('owner')::text||'/'||pg_temp.plugin_id('upload1')::text||'.wav';
set local role authenticated;
select pg_temp.plugin_assert((select count(*)=0 from public.hub_audio where file=pg_temp.plugin_id('upload1')::text||'.wav'),'plugin bucket not exposed as legacy library');
select public.hub_review_member(pg_temp.plugin_id('project'),p_user=>pg_temp.plugin_id('member'),p_remove=>true);
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.plugin_throws($q$select public.hub_review_media(pg_temp.plugin_id('v1'))$q$,'P0002','revoked member loses plugin media');
select set_config('request.jwt.claim.sub','',true);
select pg_temp.plugin_throws($q$select public.hub_review_media(pg_temp.plugin_id('v1'))$q$,'42501','anonymous identity cannot resolve media');
set local role anon;
select pg_temp.plugin_throws($q$select public.hub_review_media(pg_temp.plugin_id('v1'))$q$,'42501','anon role cannot execute media');
reset role;
-- A legacy review version still resolves hub-audio after replacement.
insert into storage.objects(bucket_id,name,owner_id,metadata) values ('hub-audio',
  pg_temp.plugin_id('owner')::text||'/73000000-0000-4000-8000-000000000002.wav',pg_temp.plugin_id('owner')::text,'{"size":1024,"mimetype":"audio/wav"}');
insert into public.hub_review_versions(id,project_id,version_no,parent_id,duration_ms,summary,created_by,storage_object_id,storage_owner_id,file,request_key)
select gen_random_uuid(),pg_temp.plugin_id('project'),2,pg_temp.plugin_id('v1'),1000,'Legacy mix',pg_temp.plugin_id('owner'),o.id,
  pg_temp.plugin_id('owner'),'73000000-0000-4000-8000-000000000002.wav',gen_random_uuid() from storage.objects o
  where o.bucket_id='hub-audio' and o.name=pg_temp.plugin_id('owner')::text||'/73000000-0000-4000-8000-000000000002.wav';
select pg_temp.plugin_save('v2',to_jsonb(id)) from public.hub_review_versions where project_id=pg_temp.plugin_id('project') and version_no=2;
update public.hub_review_projects set latest_version_id=pg_temp.plugin_id('v2') where id=pg_temp.plugin_id('project');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_assert(public.hub_review_media(pg_temp.plugin_id('v2'))->>'bucket'='hub-audio','legacy media retains legacy bucket');
set local role service_role;
select pg_temp.plugin_assert(public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,1000)=pg_temp.plugin_value('commit1'),'completed retry survives latest moving');
select pg_temp.plugin_assert((public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1'))->>'versionId')::uuid=pg_temp.plugin_id('v1'),'completed lookup survives latest moving');
select pg_temp.plugin_assert((public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('4',64))->>'versionId')::uuid=pg_temp.plugin_id('v1'),'grant skips stale parent only for completed upload');
select pg_temp.plugin_throws($q$select public.hub_plugin_transfer(pg_temp.plugin_id('upload1'),repeat('4',64))$q$,'40001','rotated completed grant still cannot transfer');
reset role;
update public.hub_plugin_devices set owner_id=pg_temp.plugin_id('outsider') where id=pg_temp.plugin_id('device');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1'))$q$,'P0002','completed lookup rechecks current project ownership');
reset role;
update public.hub_plugin_devices set owner_id=pg_temp.plugin_id('owner') where id=pg_temp.plugin_id('device');
update auth.users set email_confirmed_at=null where id=pg_temp.plugin_id('owner');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('lost-verification',pg_temp.plugin_id('v2')))$q$,'28000','device actor verification rechecked');
reset role;
update auth.users set email_confirmed_at=now() where id=pg_temp.plugin_id('owner');
set local role service_role;
select pg_temp.plugin_save('renew',public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('renew',pg_temp.plugin_id('v2'))));
select pg_temp.plugin_save('renew_id',pg_temp.plugin_value('renew')->'uploadId');
select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'),repeat('5',64));
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '1 minute' where id=pg_temp.plugin_id('renew_id');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_transfer(pg_temp.plugin_id('renew_id'),repeat('5',64))$q$,'55000','expired transfer grant');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('renew_id'))$q$,'55000','completion tells caller renew first');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('renew_id'),repeat('d',64),1024,1000)$q$,'55000','expired commit denied');
select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'),repeat('6',64));
select pg_temp.plugin_assert(public.hub_plugin_transfer(pg_temp.plugin_id('renew_id'),repeat('6',64))->>'uploadId'=pg_temp.plugin_id('renew_id')::text,'renewed transfer works');
select pg_temp.plugin_throws($q$select public.hub_plugin_transfer(pg_temp.plugin_id('renew_id'),repeat('5',64))$q$,'28000','renewal invalidates old grant');
reset role;
update public.hub_plugin_upload_intents set created_at=clock_timestamp()-interval '23 hours 55 minutes',expires_at=clock_timestamp()-interval '1 minute' where id=pg_temp.plugin_id('renew_id');
set local role service_role;
select pg_temp.plugin_save('capped_grant',public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'),repeat('7',64)));
select pg_temp.plugin_assert((pg_temp.plugin_value('capped_grant')->>'expiresAt')::timestamptz<clock_timestamp()+interval '6 minutes','renewal capped at intent twenty-four-hour lifetime');
reset role;
update public.hub_plugin_upload_intents set created_at=clock_timestamp()-interval '25 hours' where id=pg_temp.plugin_id('renew_id');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'),repeat('8',64))$q$,'55000','intent older than twenty-four hours cannot renew');

-- Active reservation quota and renewal must count the same locked device.
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '1 minute' where version_id is null;
set local role service_role;
do $$ declare i integer;
begin
  for i in 1..5 loop perform public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('reserved-'||i,pg_temp.plugin_id('v2'))); end loop;
end $$;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('reserved-6',pg_temp.plugin_id('v2')))$q$,'54000','sixth active reservation rejected');
reset role;
-- Use a renewable expired intent with a current parent to test quota on renew.
update public.hub_plugin_upload_intents set created_at=clock_timestamp()-interval '1 hour',expires_at=clock_timestamp()-interval '1 minute' where id=pg_temp.plugin_id('renew_id');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'),repeat('8',64))$q$,'54000','renewal cannot exceed five reservations');

-- Expired intents still consume the rolling ACTOR byte quota (no churn bypass).
-- Retain the first five real intents; synthetic age changes isolate the budget.
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '1 minute',created_at=clock_timestamp()-interval '25 hours';
set local role service_role;
do $$ declare i integer;
begin
  for i in 1..5 loop
    perform public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('daily-'||i,pg_temp.plugin_id('v2'),10485760));
  end loop;
end $$;
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '1 minute' where request_key like 'daily-%';
set local role service_role;
do $$ declare i integer;
begin for i in 6..10 loop perform public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('daily-'||i,pg_temp.plugin_id('v2'),10485760)); end loop; end $$;
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '1 minute' where request_key like 'daily-%';
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('daily-over',pg_temp.plugin_id('v2'),44))$q$,'54000','expired intents still fill hundred-MiB actor budget');
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('5',64))$q$,'55000','even completed intents cannot issue grants after twenty-four hours');
select pg_temp.plugin_assert((public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1'))->>'versionId')::uuid=pg_temp.plugin_id('v1'),'completed result remains readable after grant lifetime');
reset role;
-- A second device on the same actor must share that budget.
set local role service_role;
select public.hub_plugin_pair_start(repeat('e',64),repeat('f',64),'Second device');
select public.hub_plugin_pair_approve(pg_temp.plugin_id('owner'),repeat('e',64),pg_temp.plugin_id('project'));
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_claim(repeat('f',64),repeat('c',64))$q$,'40001','credential collision does not consume claim');
select pg_temp.plugin_save('claim2',public.hub_plugin_pair_claim(repeat('f',64),repeat('9',64)));
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('9',64),pg_temp.plugin_manifest('other-device-over',pg_temp.plugin_id('v2'),44))$q$,'54000','byte quota shared across devices');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('9',64),pg_temp.plugin_id('upload1'))$q$,'P0002','second own device cannot access first device upload');

-- Approval reservations count against ten devices even before claim.
do $$ declare i integer; code text; poll text;
begin
  for i in 1..8 loop
    code:=lpad(to_hex(100+i),64,'0'); poll:=lpad(to_hex(200+i),64,'0');
    perform public.hub_plugin_pair_start(code,poll,'Quota device '||i);
    perform public.hub_plugin_pair_approve(pg_temp.plugin_id('owner'),code,pg_temp.plugin_id('project'));
  end loop;
end $$;
select public.hub_plugin_pair_start(lpad(to_hex(999),64,'0'),lpad(to_hex(1999),64,'0'),'Over quota');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(pg_temp.plugin_id('owner'),lpad(to_hex(999),64,'0'),pg_temp.plugin_id('project'))$q$,'54000','eleventh device approval rejected');
reset role;
-- Approved but unclaimed pairing expiry releases its slot and forbids claiming.
update public.hub_plugin_pairings set expires_at=clock_timestamp()-interval '1 second' where code_hash=lpad(to_hex(101),64,'0');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_claim(lpad(to_hex(201),64,'0'),repeat('8',64))$q$,'55000','approved unclaimed pairing can expire');
select public.hub_plugin_pair_approve(pg_temp.plugin_id('owner'),lpad(to_hex(999),64,'0'),pg_temp.plugin_id('project'));
select pg_temp.plugin_assert(true,'expired unclaimed device frees quota');
reset role;
-- Isolate cleanup from earlier byte-quota fixtures; age does not erase history.
update public.hub_plugin_upload_intents set created_at=clock_timestamp()-interval '25 hours',expires_at=clock_timestamp()-interval '1 minute' where version_id is null;
set local role service_role;
select pg_temp.plugin_save('cleanup',public.hub_plugin_prepare(repeat('9',64),pg_temp.plugin_manifest('cleanup',pg_temp.plugin_id('v2'))));
select pg_temp.plugin_save('cleanup_id',pg_temp.plugin_value('cleanup')->'uploadId');
select public.hub_plugin_grant(repeat('9',64),pg_temp.plugin_id('cleanup_id'),repeat('8',64));
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '61 minutes' where id=pg_temp.plugin_id('cleanup_id');
insert into storage.objects(bucket_id,name,metadata) values ('hub-plugin-uploads',pg_temp.plugin_id('owner')::text||'/'||pg_temp.plugin_id('cleanup_id')::text||'.wav','{"size":1024,"mimetype":"audio/wav"}');
set local role service_role;
select pg_temp.plugin_save('candidates',public.hub_plugin_cleanup_candidates());
select pg_temp.plugin_assert(pg_temp.plugin_value('candidates') @> jsonb_build_array(jsonb_build_object('uploadId',pg_temp.plugin_id('cleanup_id'),'ownerId',pg_temp.plugin_id('owner'),'file',pg_temp.plugin_id('cleanup_id')::text||'.wav')),'cleanup returns expired server locator');
select pg_temp.plugin_assert(not (pg_temp.plugin_value('candidates') @> jsonb_build_array(jsonb_build_object('uploadId',pg_temp.plugin_id('upload1')))),'cleanup excludes committed uploads');
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('9',64),pg_temp.plugin_id('cleanup_id'),repeat('7',64))$q$,'55000','cleanup abandonment prevents renewal');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('9',64),pg_temp.plugin_id('cleanup_id'),repeat('d',64),1024,1000)$q$,'55000','cleanup abandonment prevents commit');
select pg_temp.plugin_assert(public.hub_plugin_cleanup_candidates() @> jsonb_build_array(jsonb_build_object('uploadId',pg_temp.plugin_id('cleanup_id'))),'cleanup repeats abandoned candidate for deletion retry');
reset role;
select pg_temp.plugin_assert((select abandoned_at is not null from public.hub_plugin_upload_intents where id=pg_temp.plugin_id('cleanup_id')),'candidate terminally abandoned before return');
select pg_temp.plugin_assert(exists(select 1 from storage.objects where bucket_id='hub-plugin-uploads' and name=pg_temp.plugin_id('owner')::text||'/'||pg_temp.plugin_id('cleanup_id')::text||'.wav'),'cleanup never deletes Storage metadata');
set local role service_role;
select pg_temp.plugin_save('revoked_upload',public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('revoked',pg_temp.plugin_id('v2'))));
select public.hub_plugin_grant(repeat('c',64),(pg_temp.plugin_value('revoked_upload')->>'uploadId')::uuid,repeat('6',64));
select pg_temp.plugin_assert(public.hub_plugin_revoke(pg_temp.plugin_id('owner'),pg_temp.plugin_id('device'))='{"ok":true}'::jsonb,'own revoke succeeds');
select pg_temp.plugin_assert(public.hub_plugin_revoke(pg_temp.plugin_id('owner'),pg_temp.plugin_id('device'))='{"ok":true}'::jsonb,'revoke idempotent');
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('after-revoke',pg_temp.plugin_id('v2')))$q$,'28000','revoked device cannot prepare');
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('c',64),(pg_temp.plugin_value('revoked_upload')->>'uploadId')::uuid,repeat('7',64))$q$,'28000','revoked device cannot renew');
select pg_temp.plugin_throws($q$select public.hub_plugin_transfer((pg_temp.plugin_value('revoked_upload')->>'uploadId')::uuid,repeat('6',64))$q$,'28000','revoked device grant cannot transfer');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1'))$q$,'28000','even completed lookup rechecks revoked device');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),repeat('d',64),1024,1000)$q$,'28000','completed commit cannot bypass revocation');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_claim(repeat('b',64),repeat('c',64))$q$,'40001','claim cannot resurrect revoked device');
select pg_temp.plugin_assert(public.hub_plugin_cleanup_candidates() @> jsonb_build_array(jsonb_build_object('uploadId',pg_temp.plugin_value('revoked_upload')->'uploadId')),'revocation immediately makes incomplete upload cleanup eligible');
reset role;
update public.hub_plugin_devices set expires_at=clock_timestamp()-interval '1 second' where id=(pg_temp.plugin_value('claim2')->>'deviceId')::uuid;
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('9',64),pg_temp.plugin_manifest('device-expired',pg_temp.plugin_id('v2')))$q$,'28000','ninety-day device expiry enforced');

-- Global pending cap, including approved-but-unclaimed requests.
reset role;
update public.hub_plugin_pairings set expires_at=clock_timestamp()-interval '1 second' where claimed_at is null;
set local role service_role;
do $$ declare i integer;
begin for i in 1..100 loop perform public.hub_plugin_pair_start(lpad(to_hex(10000+i),64,'0'),lpad(to_hex(20000+i),64,'0'),'Global pending'); end loop; end $$;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(lpad(to_hex(30001),64,'0'),lpad(to_hex(40001),64,'0'),'Over global cap')$q$,'54000','global pending cap exactly one hundred');
reset role;
update public.hub_plugin_pairings set expires_at=clock_timestamp()-interval '1 second' where code_hash=lpad(to_hex(10001),64,'0');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(pg_temp.plugin_id('owner'),lpad(to_hex(10001),64,'0'))$q$,'55000','expired inspect returns gone');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(pg_temp.plugin_id('owner'),lpad(to_hex(10001),64,'0'),pg_temp.plugin_id('project'))$q$,'55000','expired approval returns gone');
select public.hub_plugin_pair_start(lpad(to_hex(30001),64,'0'),lpad(to_hex(40001),64,'0'),'Replacement pending');
select pg_temp.plugin_assert(true,'expired pairing releases global pending capacity');
reset role;

-- A bounded batch cannot starve new cleanup work behind old deletion retries.
insert into public.hub_plugin_upload_intents(device_id,owner_id,project_id,request_key,manifest,parent_version_id,bytes,sha256,expires_at)
select (pg_temp.plugin_value('claim2')->>'deviceId')::uuid,pg_temp.plugin_id('owner'),pg_temp.plugin_id('project'),
  'cleanup-batch-'||i,pg_temp.plugin_manifest('cleanup-batch-'||i,pg_temp.plugin_id('v2')),
  pg_temp.plugin_id('v2'),1024,repeat('d',64),clock_timestamp()-interval '2 hours'
from generate_series(1,101) i;
set local role service_role;
select pg_temp.plugin_save('cleanup_batch',public.hub_plugin_cleanup_candidates());
select pg_temp.plugin_assert(jsonb_array_length(pg_temp.plugin_value('cleanup_batch'))=100,'cleanup batch capped at one hundred');
reset role;
select pg_temp.plugin_assert((select count(*)=100 from public.hub_plugin_upload_intents where request_key like 'cleanup-batch-%' and abandoned_at is not null),'returned batch abandoned under locks');
set local role service_role;
select public.hub_plugin_cleanup_candidates();
reset role;
select pg_temp.plugin_assert((select count(*)=101 from public.hub_plugin_upload_intents where request_key like 'cleanup-batch-%' and abandoned_at is not null),'retry-fair cleanup reaches work beyond first hundred');

select count(*) as plugin_assertions_passed from pg_temp.plugin_fixture_assertions;
rollback;
