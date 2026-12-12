-- Run: psql -X -v ON_ERROR_STOP=1 -f tests/plugin-rls.sql
-- As a migration-capable role in a DISPOSABLE LOCAL Supabase-shaped database,
-- after setup-auth.sql, setup-media.sql, setup-review.sql and setup-plugin.sql.
-- No hosted database is needed. All changes roll back. Storage rows below are
-- SYNTHETIC metadata, not WAVs: the web backend independently hashes the real
-- bytes and measures WAV duration before calling commit.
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
create function pg_temp.plugin_preset(p_name text default 'Verse vocal') returns jsonb language sql as $$
  select jsonb_build_object('schema', 1, 'plugin', jsonb_build_object('id', 'hackstage.studio', 'version', '0.1.0'),
    'meta', jsonb_build_object('name', p_name),
    'chain', jsonb_build_array(jsonb_build_object('slot', 1, 'module', 'eq', 'bypass', false, 'params', jsonb_build_object('hpf', 90)),
                               jsonb_build_object('slot', 2, 'module', 'comp.fet', 'bypass', false, 'params', jsonb_build_object('ratio', '4:1'))))
$$;
create function pg_temp.plugin_manifest(p_key text, p_parent uuid default null, p_bytes bigint default 1024) returns jsonb language sql as $$
  select jsonb_build_object('schema', 1, 'requestKey', p_key, 'projectId', pg_temp.plugin_id('project'),
    'parentVersionId', p_parent, 'summary', 'Rough mix with stems',
    'files', jsonb_build_array(
      jsonb_build_object('kind', 'mix', 'name', 'Studio mix.wav', 'bytes', p_bytes, 'sha256', repeat('d', 64)),
      jsonb_build_object('kind', 'stem', 'name', 'Lead Vox_dry_take01.wav', 'label', 'Lead vocal (dry)', 'bytes', 2048, 'sha256', repeat('e', 64)),
      jsonb_build_object('kind', 'stem', 'name', 'Beat.wav', 'bytes', 4096, 'sha256', repeat('f', 64))),
    'presets', jsonb_build_array(jsonb_build_object('name', 'Lead vocal chain', 'preset', pg_temp.plugin_preset())))
$$;
create function pg_temp.plugin_verified(p_upload jsonb, p_mix_sha text default repeat('d', 64), p_mix_bytes bigint default 1024, p_ms bigint default 1000) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('id', f ->> 'id',
    'sha256', case f ->> 'kind' when 'mix' then p_mix_sha else case when (f ->> 'bytes')::bigint = 2048 then repeat('e', 64) else repeat('f', 64) end end,
    'bytes', case f ->> 'kind' when 'mix' then p_mix_bytes else (f ->> 'bytes')::bigint end,
    'durationMs', p_ms))
  from jsonb_array_elements(p_upload -> 'files') f
$$;
-- Synthetic Storage rows for every file of an upload descriptor.
create function pg_temp.plugin_store(p_upload jsonb, p_bucket text default 'hub-plugin-uploads', p_mix_size bigint default 1024, p_mime text default 'audio/wav') returns void language sql as $$
  insert into storage.objects(bucket_id, name, owner_id, metadata)
  select p_bucket, (p_upload ->> 'ownerId') || '/' || (f ->> 'file'), null,
    jsonb_build_object('size', case f ->> 'kind' when 'mix' then p_mix_size else (f ->> 'bytes')::bigint end, 'mimetype', p_mime)
  from jsonb_array_elements(p_upload -> 'files') f
$$;

insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  ('71000000-0000-4000-8000-000000000001','plugin-owner@example.invalid',now(),'{}','{}',now(),now()),
  ('71000000-0000-4000-8000-000000000002','plugin-editor@example.invalid',now(),'{}','{}',now(),now()),
  ('71000000-0000-4000-8000-000000000003','plugin-outsider@example.invalid',now(),'{}','{}',now(),now()),
  ('71000000-0000-4000-8000-000000000004','plugin-unverified@example.invalid',null,'{}','{}',now(),now()),
  ('71000000-0000-4000-8000-000000000005','plugin-engineer@example.invalid',now(),'{}','{}',now(),now()),
  ('71000000-0000-4000-8000-000000000006','plugin-listener@example.invalid',now(),'{}','{}',now(),now());
select pg_temp.plugin_save('owner', to_jsonb('71000000-0000-4000-8000-000000000001'::text));
select pg_temp.plugin_save('editor', to_jsonb('71000000-0000-4000-8000-000000000002'::text));
select pg_temp.plugin_save('outsider', to_jsonb('71000000-0000-4000-8000-000000000003'::text));
select pg_temp.plugin_save('unverified', to_jsonb('71000000-0000-4000-8000-000000000004'::text));
select pg_temp.plugin_save('engineer', to_jsonb('71000000-0000-4000-8000-000000000005'::text));
select pg_temp.plugin_save('listener', to_jsonb('71000000-0000-4000-8000-000000000006'::text));
select pg_temp.plugin_save('project', to_jsonb('72000000-0000-4000-8000-000000000001'::text));
select pg_temp.plugin_save('other_project', to_jsonb('72000000-0000-4000-8000-000000000002'::text));
insert into public.hub_profiles(id,email,display_name,roles,default_role) values
  (pg_temp.plugin_id('owner'),'plugin-owner@example.invalid','Artist A','{Artist}','Artist'),
  (pg_temp.plugin_id('engineer'),'plugin-engineer@example.invalid','Mix Engineer','{"Sound engineer"}','Sound engineer')
on conflict (id) do nothing;
insert into public.hub_review_projects(id,title,owner_id) values
  (pg_temp.plugin_id('project'),'Plugin fixture',pg_temp.plugin_id('owner')),
  (pg_temp.plugin_id('other_project'),'Other project',pg_temp.plugin_id('outsider'));
insert into public.hub_review_members(project_id,user_id,role) values
  (pg_temp.plugin_id('project'),pg_temp.plugin_id('owner'),'owner'),
  (pg_temp.plugin_id('project'),pg_temp.plugin_id('editor'),'editor'),
  (pg_temp.plugin_id('project'),pg_temp.plugin_id('engineer'),'reviewer'),
  (pg_temp.plugin_id('project'),pg_temp.plugin_id('listener'),'listener'),
  (pg_temp.plugin_id('other_project'),pg_temp.plugin_id('outsider'),'owner');

-- Catalog hardening ------------------------------------------------------------
select pg_temp.plugin_assert((select count(*) = 5 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname in ('hub_plugin_pairings','hub_plugin_devices','hub_plugin_upload_intents','hub_review_assets','hub_review_recommendations')
    and c.relkind='r' and c.relrowsecurity), 'all five new tables have RLS');
select pg_temp.plugin_assert(not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
  cross join (values ('anon'),('authenticated'),('service_role')) roles(name)
  where n.nspname='public' and c.relname in ('hub_plugin_pairings','hub_plugin_devices','hub_plugin_upload_intents','hub_review_assets','hub_review_recommendations')
    and has_table_privilege(roles.name,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')), 'no direct grants on new tables, even service_role');
select pg_temp.plugin_assert(not exists (select 1 from pg_policies where schemaname='public'
  and tablename in ('hub_plugin_pairings','hub_plugin_devices','hub_plugin_upload_intents','hub_review_assets','hub_review_recommendations')), 'no client policies on new tables');
select pg_temp.plugin_assert(not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and (p.proname like 'hub\_plugin\_%' escape '\' or p.proname like '\_hub\_plugin\_%' escape '\'
    or p.proname in ('hub_review_assets','hub_review_asset_media','hub_review_recommend','hub_review_recommendations','hub_review_recommendation_status','hub_review_media'))
    and (not p.prosecdef or not ('search_path=""'=any(coalesce(p.proconfig,array[]::text[])))
      or has_function_privilege('anon',p.oid,'EXECUTE')
      or exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'))), 'all new functions hardened and denied to PUBLIC/anon');
select pg_temp.plugin_assert((select count(*)=10 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like 'hub\_plugin\_%' escape '\'
    and p.proname <> 'hub_plugin_assistant_use' -- added by the optional setup-plugin-assistant.sql
    and has_function_privilege('service_role',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE')), 'exactly ten service-only device RPCs');
select pg_temp.plugin_assert(not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname like '\_hub\_plugin\_%' escape '\'
    and (has_function_privilege('service_role',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE'))), 'internal helpers not callable');
select pg_temp.plugin_assert(has_schema_privilege('service_role','public','USAGE'),'server role can reach the plugin RPCs');
select pg_temp.plugin_assert((select not public and file_size_limit=209715200 and allowed_mime_types @> array['audio/wav'] from storage.buckets where id='hub-plugin-uploads'), 'private WAV-only plugin bucket');
select pg_temp.plugin_assert(not exists (select 1 from pg_policies where schemaname='storage' and (qual like '%hub-plugin-uploads%' or with_check like '%hub-plugin-uploads%')), 'no Storage policy opens the plugin bucket');

set local role anon;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('b',64),'Studio')$q$,'42501','anonymous pairing RPC denied');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(repeat('a',64))$q$,'42501','anonymous inspect denied');
select pg_temp.plugin_throws($q$select * from public.hub_plugin_pairings$q$,'42501','anonymous pairings hidden');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_throws($q$select public.hub_plugin_session(repeat('c',64))$q$,'42501','browser cannot call device RPCs');
select pg_temp.plugin_throws($q$select public.hub_plugin_cleanup_candidates()$q$,'42501','browser cannot run cleanup');
select pg_temp.plugin_throws($q$select * from public.hub_plugin_devices$q$,'42501','browser device hashes hidden');
select pg_temp.plugin_throws($q$select * from public.hub_plugin_upload_intents$q$,'42501','browser upload intents hidden');
select pg_temp.plugin_throws($q$select * from public.hub_review_assets$q$,'42501','browser asset locators hidden');
select pg_temp.plugin_throws($q$select * from public.hub_review_recommendations$q$,'42501','browser reads recommendations only through RPC');
select pg_temp.plugin_throws($q$insert into storage.objects(bucket_id,name,owner_id) values ('hub-plugin-uploads','71000000-0000-4000-8000-000000000001/73000000-0000-4000-8000-000000000001.wav',auth.uid()::text)$q$,'42501','browser cannot upload into plugin bucket');

-- Pairing ----------------------------------------------------------------------
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start('raw-code',repeat('b',64),'Studio')$q$,'22023','raw pairing code rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('A',64),repeat('b',64),'Studio')$q$,'22023','uppercase hash rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),null,'Studio')$q$,'22023','null poll hash rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('a',64),'Studio')$q$,'22023','code and poll hash must differ');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('b',64),E'\t\n')$q$,'22023','blank name rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('b',64),repeat('x',81))$q$,'22023','overlong device name rejected');
select pg_temp.plugin_save('pair',public.hub_plugin_pair_start(repeat('a',64),repeat('b',64),'Studio desktop'));
select pg_temp.plugin_assert((pg_temp.plugin_value('pair')->>'expiresAt')::timestamptz between clock_timestamp()+interval '9 minutes' and clock_timestamp()+interval '11 minutes','pairing ten-minute lifetime');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(repeat('a',64),repeat('e',64),'Duplicate')$q$,'40001','pairing code cannot be reused');
select pg_temp.plugin_assert(public.hub_plugin_pair_claim(repeat('b',64),repeat('c',64))->>'status'='pending','unapproved polling returns pending');
select pg_temp.plugin_throws($q$select public.hub_plugin_session(repeat('c',64))$q$,'28000','pending poll does not activate credential');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_claim(repeat('9',64),repeat('c',64))$q$,'P0002','unknown poll secret hidden');

set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000004',true);
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(repeat('a',64))$q$,'P0002','unverified account cannot inspect');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(repeat('0',64))$q$,'P0002','missing code hidden');
select pg_temp.plugin_assert(public.hub_plugin_pair_inspect(repeat('a',64))->>'deviceName'='Studio desktop','inspection shows requested device name');
select pg_temp.plugin_assert(public.hub_plugin_pair_inspect(repeat('a',64))->'projects'->0->>'title'='Plugin fixture'
  and jsonb_array_length(public.hub_plugin_pair_inspect(repeat('a',64))->'projects')=1,'inspection lists only owned projects');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000002',true);
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(repeat('a',64),pg_temp.plugin_id('project'))$q$,'P0002','even an editor cannot approve');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(repeat('a',64),pg_temp.plugin_id('project'))$q$,'P0002','outsider cannot attach to a foreign project');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_assert(public.hub_plugin_pair_approve(repeat('a',64),pg_temp.plugin_id('project'))='{"ok":true}'::jsonb,'owner approves');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(repeat('a',64),pg_temp.plugin_id('project'))$q$,'40001','approval once only');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(repeat('a',64))$q$,'40001','approved code cannot be inspected again');
reset role;
select pg_temp.plugin_assert((select credential_hash is null and name='Studio desktop' and expires_at between clock_timestamp()+interval '89 days' and clock_timestamp()+interval '91 days'
  from public.hub_plugin_devices where pairing_id=(pg_temp.plugin_value('pair')->>'pairingId')::uuid),'approval reserves a named ninety-day device without a credential');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_session(repeat('c',64))$q$,'28000','approved credential unusable before claim');
select pg_temp.plugin_save('claim',public.hub_plugin_pair_claim(repeat('b',64),repeat('c',64)));
select pg_temp.plugin_save('device',pg_temp.plugin_value('claim')->'deviceId');
select pg_temp.plugin_assert(pg_temp.plugin_value('claim')->>'status'='approved' and pg_temp.plugin_value('claim')->>'scope'='project:studio'
  and (pg_temp.plugin_value('claim')->>'projectId')::uuid=pg_temp.plugin_id('project') and pg_temp.plugin_value('claim')->>'projectTitle'='Plugin fixture','claim activates fixed project and scope');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_claim(repeat('b',64),repeat('e',64))$q$,'40001','claim once only, no credential replacement');
select pg_temp.plugin_assert(public.hub_plugin_session(repeat('c',64))->'project'->>'title'='Plugin fixture'
  and public.hub_plugin_session(repeat('c',64))->'owner'->>'displayName'='Artist A','session describes project and owner');
select pg_temp.plugin_throws($q$select public.hub_plugin_session(repeat('0',64))$q$,'28000','unknown credential denied');
select pg_temp.plugin_throws($q$select public.hub_plugin_session('raw-token')$q$,'28000','raw credential denied');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_assert(jsonb_array_length(public.hub_plugin_devices())=1 and public.hub_plugin_devices()->0->>'projectTitle'='Plugin fixture'
  and (public.hub_plugin_devices()->0->>'active')::boolean,'own device listing');
select pg_temp.plugin_assert(not (public.hub_plugin_devices()->0 ?| array['credentialHash','credential_hash','pairingId']),'device listing hides secrets');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
select pg_temp.plugin_assert(public.hub_plugin_devices()='[]'::jsonb,'foreign device listing empty');
select pg_temp.plugin_throws($q$select public.hub_plugin_revoke(pg_temp.plugin_id('device'))$q$,'P0002','foreign revoke hidden');

-- Manifest validation ------------------------------------------------------------
set local role service_role;
do $$
declare bad jsonb; n integer:=0; m jsonb := pg_temp.plugin_manifest('bad');
begin
  for bad in select value from jsonb_array_elements(jsonb_build_array(
    null, '[]'::jsonb, m-'parentVersionId', m-'files', m||'{"extra":true}', m||'{"schema":2}',
    m||'{"requestKey":"bad/key"}', m||'{"requestKey":null}', m||jsonb_build_object('requestKey',repeat('x',101)),
    m||'{"projectId":"not-uuid"}', m||'{"parentVersionId":false}', m||'{"summary":null}',
    m||jsonb_build_object('summary',repeat('x',1001)), m||'{"files":{}}', m||'{"files":[]}',
    jsonb_set(m,'{files,0}','null'), jsonb_set(m,'{files,0,kind}','null'), jsonb_set(m,'{files,0,kind}','"video"'),
    jsonb_set(m,'{files,1,kind}','"mix"'), jsonb_set(m,'{files,0,kind}','"stem"'),
    jsonb_set(m,'{files,0,path}','"chosen/path"'), jsonb_set(m,'{files,0,name}','"../mix.wav"'),
    jsonb_set(m,'{files,0,name}','"mix.mp3"'), jsonb_set(m,'{files,0,name}','".hidden.wav"'),
    jsonb_set(m,'{files,0,name}',to_jsonb(repeat('x',117)||'.wav')),
    jsonb_set(m,'{files,0,bytes}','"1024"'), jsonb_set(m,'{files,0,bytes}','44.5'), jsonb_set(m,'{files,0,bytes}','43'),
    jsonb_set(m,'{files,0,bytes}','209715201'), jsonb_set(m,'{files,0,sha256}',to_jsonb(repeat('D',64))),
    jsonb_set(m,'{files,1,label}','""'), jsonb_set(m,'{files,1,label}',to_jsonb(repeat('x',61))),
    m||'{"presets":{}}', jsonb_set(m,'{presets,0,name}','""'), jsonb_set(m,'{presets,0,preset,schema}','2'),
    jsonb_set(m,'{presets,0,preset,chain}','{}'), jsonb_set(m,'{presets,0,preset,chain,0,module}','"Bad Module!"'),
    jsonb_set(m,'{presets,0,extra}','true'),
    m||jsonb_build_object('presets',(select jsonb_agg(m->'presets'->0) from generate_series(1,17))),
    m||jsonb_build_object('files',(m->'files')||(select jsonb_agg(m->'files'->1) from generate_series(1,31)))
  )) loop
    n:=n+1;
    perform pg_temp.plugin_throws(format('select public.hub_plugin_prepare(%L,%L::jsonb)',repeat('c',64),bad),'22023','invalid manifest '||n);
  end loop;
end;
$$;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('foreign')||jsonb_build_object('projectId',pg_temp.plugin_id('other_project')))$q$,'P0002','device cannot choose another project');
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('0',64),pg_temp.plugin_manifest('invalid-device'))$q$,'28000','invalid device denied');

-- Prepare, grant, commit -----------------------------------------------------------
select pg_temp.plugin_save('u1',public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('first')));
select pg_temp.plugin_save('upload1',pg_temp.plugin_value('u1')->'uploadId');
select pg_temp.plugin_assert(jsonb_array_length(pg_temp.plugin_value('u1')->'files')=3
  and pg_temp.plugin_value('u1')->'files'->0->>'file'=pg_temp.plugin_id('upload1')::text||'.wav'
  and pg_temp.plugin_value('u1')->'files'->1->>'file' ~ '^[0-9a-f-]{36}\.wav$'
  and pg_temp.plugin_value('u1')->'files'->1->>'file'<>pg_temp.plugin_value('u1')->'files'->2->>'file'
  and (pg_temp.plugin_value('u1')->>'ownerId')::uuid=pg_temp.plugin_id('owner') and pg_temp.plugin_value('u1')->'versionId'='null'::jsonb
  and not (pg_temp.plugin_value('u1') ?| array['path','url','credentialHash','manifest'])
  and not (pg_temp.plugin_value('u1')->'files'->0 ? 'sha256'),'prepare returns only server-generated locators');
select pg_temp.plugin_assert(public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('first'))=pg_temp.plugin_value('u1'),'prepare retry returns exact descriptor');
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('first')||'{"summary":"changed"}')$q$,'40001','same request key with changed payload conflicts');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1'))$q$,'55000','completion requires a grant');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1')))$q$,'55000','commit requires a grant');
select pg_temp.plugin_save('g1',public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('upload1')));
select pg_temp.plugin_assert(pg_temp.plugin_value('g1')->>'uploadId'=pg_temp.plugin_id('upload1')::text
  and (pg_temp.plugin_value('g1')->>'expiresAt')::timestamptz between clock_timestamp()+interval '119 minutes' and clock_timestamp()+interval '121 minutes','grant opens a two-hour transfer window');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),'73000000-0000-4000-8000-000000000099')$q$,'P0002','missing upload hidden');
select pg_temp.plugin_save('done1',public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1')));
select pg_temp.plugin_assert(pg_temp.plugin_value('done1')->>'bucket'='hub-plugin-uploads' and pg_temp.plugin_value('done1')->'files'->0->>'sha256'=repeat('d',64)
  and (pg_temp.plugin_value('done1')->>'completed')::boolean = false,'completion tells the server exactly what to verify');
select pg_temp.plugin_save('stale',public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('will-be-stale')));
select public.hub_plugin_grant(repeat('c',64),(pg_temp.plugin_value('stale')->>'uploadId')::uuid);
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1')))$q$,'22023','commit requires stored objects');
reset role;
select pg_temp.plugin_store(pg_temp.plugin_value('u1'),'hub-audio');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1')))$q$,'22023','same path in the library bucket cannot satisfy commit');
reset role;
delete from storage.objects where bucket_id='hub-audio' and name like pg_temp.plugin_id('owner')::text||'/%';
select pg_temp.plugin_store(pg_temp.plugin_value('u1'),'hub-plugin-uploads',1023);
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1')))$q$,'22023','stored size mismatch rejected');
reset role;
update storage.objects set metadata='{"size":1024,"mimetype":"application/octet-stream"}' where bucket_id='hub-plugin-uploads' and name like '%'||pg_temp.plugin_id('upload1')::text||'.wav';
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1')))$q$,'22023','stored mimetype mismatch rejected');
reset role;
update storage.objects set metadata='{"size":1024,"mimetype":"audio/wav"}' where bucket_id='hub-plugin-uploads' and name like '%'||pg_temp.plugin_id('upload1')::text||'.wav';
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1'),repeat('9',64)))$q$,'22023','server checksum mismatch rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1'),repeat('d',64),1025))$q$,'22023','server size mismatch rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1'),repeat('d',64),1024,0))$q$,'22023','invalid WAV duration rejected');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1'))-0)$q$,'22023','every file must be verified');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),'{}'::jsonb)$q$,'22023','verification must be a list');
select pg_temp.plugin_save('commit1',public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1'))));
select pg_temp.plugin_save('v1',pg_temp.plugin_value('commit1')->'versionId');
select pg_temp.plugin_assert((pg_temp.plugin_value('commit1')->>'versionNo')::integer=1 and (pg_temp.plugin_value('commit1')->>'stems')::integer=2
  and (pg_temp.plugin_value('commit1')->>'presets')::integer=1,'commit creates version one with two stems and one preset');
select pg_temp.plugin_assert(public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),pg_temp.plugin_verified(pg_temp.plugin_value('u1')))=pg_temp.plugin_value('commit1'),'duplicate commit returns original');
select pg_temp.plugin_assert(public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('upload1'))->'result'=pg_temp.plugin_value('commit1'),'completed lookup returns original result');
select pg_temp.plugin_assert((public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('upload1'))->>'versionId')::uuid=pg_temp.plugin_id('v1'),'grant on a completed upload reports its version');
select pg_temp.plugin_assert((public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('first'))->>'versionId')::uuid=pg_temp.plugin_id('v1'),'prepare retry after completion reports the version');
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('c',64),(pg_temp.plugin_value('stale')->>'uploadId')::uuid)$q$,'40001','renewal rejects stale parent');
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),(pg_temp.plugin_value('stale')->>'uploadId')::uuid)$q$,'40001','completion rejects stale parent');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),(pg_temp.plugin_value('stale')->>'uploadId')::uuid,'[]'::jsonb)$q$,'40001','commit rejects stale parent');
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('new-stale'))$q$,'40001','new upload requires the latest parent');
select pg_temp.plugin_assert(public.hub_plugin_session(repeat('c',64))->'project'->>'latestVersionNo'='1','session reports the latest version');
reset role;
select pg_temp.plugin_assert((select count(*)=1 from public.hub_review_versions where project_id=pg_temp.plugin_id('project')),'one immutable version after duplicate commits');
select pg_temp.plugin_assert((select v.summary='Rough mix with stems' and v.duration_ms=1000 and v.created_by=pg_temp.plugin_id('owner')
  and v.storage_owner_id=pg_temp.plugin_id('owner') and v.request_key=u.version_request_key and v.file=u.id::text||'.wav'
  from public.hub_review_versions v join public.hub_plugin_upload_intents u on u.version_id=v.id where v.id=pg_temp.plugin_id('v1')),'review version identity and random request key');
select pg_temp.plugin_assert((select latest_version_id=pg_temp.plugin_id('v1') from public.hub_review_projects where id=pg_temp.plugin_id('project')),'commit updates latest atomically');
select pg_temp.plugin_throws($q$update public.hub_review_versions set summary='rewrite' where id=pg_temp.plugin_id('v1')$q$,'42501','plugin version remains immutable');
select pg_temp.plugin_throws($q$update public.hub_review_assets set name='rewrite' where version_id=pg_temp.plugin_id('v1')$q$,'42501','assets remain immutable');
select pg_temp.plugin_throws($q$delete from public.hub_review_assets where version_id=pg_temp.plugin_id('v1')$q$,'42501','assets cannot be deleted');

-- Members: media, stems, presets ------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000005',true);
select pg_temp.plugin_assert(public.hub_review_media(pg_temp.plugin_id('v1'))=jsonb_build_object('bucket','hub-plugin-uploads','owner_id',pg_temp.plugin_id('owner'),'file',pg_temp.plugin_id('upload1')::text||'.wav'),'engineer gets the exact plugin-bucket mix locator');
select pg_temp.plugin_save('assets',public.hub_review_assets(pg_temp.plugin_id('v1')));
select pg_temp.plugin_assert(jsonb_array_length(pg_temp.plugin_value('assets'))=3 and pg_temp.plugin_value('assets')->0->>'kind'='stem'
  and pg_temp.plugin_value('assets')->0->>'label'='Lead vocal (dry)' and pg_temp.plugin_value('assets')->2->>'kind'='preset'
  and pg_temp.plugin_value('assets')->2->'preset'->>'schema'='1','engineer lists stems and the preset');
select pg_temp.plugin_assert(not exists (select 1 from jsonb_array_elements(pg_temp.plugin_value('assets')) a where a ?| array['file','storage_object_id','storage_owner_id','sha256']),'asset listing hides storage locators');
select pg_temp.plugin_save('stem1',pg_temp.plugin_value('assets')->0->'id');
select pg_temp.plugin_assert(public.hub_review_asset_media(pg_temp.plugin_id('stem1'))->>'bucket'='hub-plugin-uploads','reviewer can play stems');
select pg_temp.plugin_throws($q$select public.hub_review_asset_media((pg_temp.plugin_value('assets')->2->>'id')::uuid)$q$,'P0002','presets have no media');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000006',true);
select pg_temp.plugin_assert(jsonb_array_length(public.hub_review_assets(pg_temp.plugin_id('v1')))=3,'listener sees what is attached');
select pg_temp.plugin_throws($q$select public.hub_review_asset_media(pg_temp.plugin_id('stem1'))$q$,'P0002','listener cannot play stems');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
select pg_temp.plugin_throws($q$select public.hub_review_assets(pg_temp.plugin_id('v1'))$q$,'P0002','outsider cannot list assets');
select pg_temp.plugin_throws($q$select public.hub_review_asset_media(pg_temp.plugin_id('stem1'))$q$,'P0002','outsider cannot play stems');
select pg_temp.plugin_throws($q$select public.hub_review_media(pg_temp.plugin_id('v1'))$q$,'P0002','outsider cannot play the mix');
select pg_temp.plugin_assert((select count(*)=0 from storage.objects where bucket_id='hub-plugin-uploads'),'no direct plugin Storage reads for outsiders');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_assert((select count(*)=0 from storage.objects where bucket_id='hub-plugin-uploads'),'owner also has no direct plugin Storage reads');
select pg_temp.plugin_assert((select count(*)=0 from public.hub_audio where file=pg_temp.plugin_id('upload1')::text||'.wav'),'plugin bucket not exposed as the legacy library');
reset role;
update storage.objects set name=pg_temp.plugin_id('owner')::text||'/73000000-0000-4000-8000-000000000003.wav'
  where bucket_id='hub-plugin-uploads' and name=pg_temp.plugin_id('owner')::text||'/'||pg_temp.plugin_id('upload1')::text||'.wav';
set local role authenticated;
select pg_temp.plugin_throws($q$select public.hub_review_media(pg_temp.plugin_id('v1'))$q$,'P0002','media rejects a moved linked object');
reset role;
update storage.objects set name=pg_temp.plugin_id('owner')::text||'/'||pg_temp.plugin_id('upload1')::text||'.wav'
  where bucket_id='hub-plugin-uploads' and name=pg_temp.plugin_id('owner')::text||'/73000000-0000-4000-8000-000000000003.wav';

-- Recommendations ---------------------------------------------------------------------
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000006',true);
select pg_temp.plugin_throws($q$select public.hub_review_recommend(pg_temp.plugin_id('v1'),'Try this',null,pg_temp.plugin_preset())$q$,'42501','listener cannot recommend');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
select pg_temp.plugin_throws($q$select public.hub_review_recommend(pg_temp.plugin_id('v1'),'Try this',null,pg_temp.plugin_preset())$q$,'P0002','outsider cannot recommend');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000005',true);
select pg_temp.plugin_throws($q$select public.hub_review_recommend(pg_temp.plugin_id('v1'),'  ',null,pg_temp.plugin_preset())$q$,'22023','title required');
select pg_temp.plugin_throws($q$select public.hub_review_recommend(pg_temp.plugin_id('v1'),'Try this',repeat('x',4001),pg_temp.plugin_preset())$q$,'22023','note length capped');
select pg_temp.plugin_throws($q$select public.hub_review_recommend(pg_temp.plugin_id('v1'),'Try this',null,'{"schema":1}'::jsonb)$q$,'22023','preset needs a chain');
select pg_temp.plugin_throws($q$select public.hub_review_recommend(pg_temp.plugin_id('v1'),'Try this',null,jsonb_set(pg_temp.plugin_preset(),'{pad}',to_jsonb(repeat('x',70000))))$q$,'22023','preset size capped');
select pg_temp.plugin_save('rec1',to_jsonb(public.hub_review_recommend(pg_temp.plugin_id('v1'),'Brighter verse vocal','Less mud at 300 Hz, faster attack for the plosives at 0:53.',pg_temp.plugin_preset('Engineer chain'))));
select pg_temp.plugin_assert(public.hub_review_recommendations(pg_temp.plugin_id('project'))->0->>'author_name'='Mix Engineer'
  and public.hub_review_recommendations(pg_temp.plugin_id('project'))->0->>'status'='proposed','engineer sees the recommendation as proposed');
select pg_temp.plugin_throws($q$select public.hub_review_recommendation_status(pg_temp.plugin_id('rec1'),'applied')$q$,'42501','only the owner decides on the web');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
select pg_temp.plugin_throws($q$select public.hub_review_recommendations(pg_temp.plugin_id('project'))$q$,'P0002','outsider cannot list recommendations');
reset role;
set local role service_role;
select pg_temp.plugin_assert(public.hub_plugin_recommendations(repeat('c',64))->0->>'title'='Brighter verse vocal'
  and public.hub_plugin_recommendations(repeat('c',64))->0->'preset'->>'schema'='1'
  and public.hub_plugin_recommendations(repeat('c',64))->0->>'versionNo'='1','plugin receives the recommendation with its preset');
select pg_temp.plugin_throws($q$select public.hub_plugin_recommendation_status(repeat('c',64),pg_temp.plugin_id('rec1'),'proposed')$q$,'22023','plugin cannot reset to proposed');
select public.hub_plugin_recommendation_status(repeat('c',64),pg_temp.plugin_id('rec1'),'auditioned');
select pg_temp.plugin_assert(public.hub_plugin_recommendations(repeat('c',64))->0->>'status'='auditioned','audition is reported');
select public.hub_plugin_recommendation_status(repeat('c',64),pg_temp.plugin_id('rec1'),'applied');
select public.hub_plugin_recommendation_status(repeat('c',64),pg_temp.plugin_id('rec1'),'auditioned');
select pg_temp.plugin_assert(public.hub_plugin_recommendations(repeat('c',64))->0->>'status'='applied','auditioning again never downgrades applied');
reset role;
select pg_temp.plugin_assert((select status_by=pg_temp.plugin_id('owner') and status_at is not null from public.hub_review_recommendations where id=pg_temp.plugin_id('rec1')),'status records the artist');
select pg_temp.plugin_throws($q$update public.hub_review_recommendations set title='rewrite' where id=pg_temp.plugin_id('rec1')$q$,'42501','recommendation content immutable');
select pg_temp.plugin_throws($q$delete from public.hub_review_recommendations where id=pg_temp.plugin_id('rec1')$q$,'42501','recommendation history kept');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select public.hub_review_recommendation_status(pg_temp.plugin_id('rec1'),'declined');
select pg_temp.plugin_assert(public.hub_review_recommendations(pg_temp.plugin_id('project'))->0->>'status'='declined','owner can decide on the web too');
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000003',true);
reset role;
set local role service_role;
-- A second project's device never sees this project's recommendations.
select public.hub_plugin_pair_start(repeat('1',64),repeat('2',64),'Outsider laptop');
reset role;
set local role authenticated;
select pg_temp.plugin_assert(public.hub_plugin_pair_approve(repeat('1',64),pg_temp.plugin_id('other_project'))='{"ok":true}'::jsonb,'outsider approves for own project');
reset role;
set local role service_role;
select public.hub_plugin_pair_claim(repeat('2',64),repeat('3',64));
select pg_temp.plugin_assert(public.hub_plugin_recommendations(repeat('3',64))='[]'::jsonb,'other device sees no foreign recommendations');
select pg_temp.plugin_throws($q$select public.hub_plugin_recommendation_status(repeat('3',64),pg_temp.plugin_id('rec1'),'applied')$q$,'P0002','other device cannot act on foreign recommendations');
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('3',64),pg_temp.plugin_id('upload1'))$q$,'P0002','other device cannot touch foreign uploads');

-- Expiry, renewal and quotas ----------------------------------------------------------
select pg_temp.plugin_save('renew',public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('renew',pg_temp.plugin_id('v1'))));
select pg_temp.plugin_save('renew_id',pg_temp.plugin_value('renew')->'uploadId');
select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'));
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '1 minute' where id=pg_temp.plugin_id('renew_id');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('renew_id'))$q$,'55000','expired grant: completion asks to renew');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('renew_id'),'[]'::jsonb)$q$,'55000','expired grant: commit denied');
select pg_temp.plugin_assert((public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'))->>'expiresAt')::timestamptz>clock_timestamp(),'renewal reopens the window');
select pg_temp.plugin_assert((public.hub_plugin_completion(repeat('c',64),pg_temp.plugin_id('renew_id'))->>'completed')::boolean=false,'renewed upload can complete');
reset role;
update public.hub_plugin_upload_intents set created_at=clock_timestamp()-interval '23 hours 55 minutes',expires_at=clock_timestamp()-interval '1 minute' where id=pg_temp.plugin_id('renew_id');
set local role service_role;
select pg_temp.plugin_assert((public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'))->>'expiresAt')::timestamptz<clock_timestamp()+interval '6 minutes','renewal capped at the twenty-four-hour lifetime');
reset role;
update public.hub_plugin_upload_intents set created_at=clock_timestamp()-interval '25 hours' where id=pg_temp.plugin_id('renew_id');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_grant(repeat('c',64),pg_temp.plugin_id('renew_id'))$q$,'55000','uploads older than twenty-four hours cannot renew');
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '1 minute' where version_id is null;
set local role service_role;
do $$ declare i integer;
begin
  for i in 1..5 loop perform public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('reserved-'||i,pg_temp.plugin_id('v1'))); end loop;
end $$;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('reserved-6',pg_temp.plugin_id('v1')))$q$,'54000','sixth unfinished upload rejected');
reset role;
update public.hub_plugin_upload_intents set expires_at=clock_timestamp()-interval '1 minute' where version_id is null;
update public.hub_plugin_upload_intents set created_at=clock_timestamp()-interval '25 hours';
set local role service_role;
select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('big-1',pg_temp.plugin_id('v1'),209715200));
reset role;
update public.hub_plugin_upload_intents set bytes=4294967296-1000 where request_key='big-1';
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_prepare(repeat('c',64),pg_temp.plugin_manifest('big-2',pg_temp.plugin_id('v1')))$q$,'54000','rolling daily byte quota per owner');
reset role;
update public.hub_plugin_upload_intents set created_at=clock_timestamp()-interval '25 hours' where request_key='big-1';

-- Device lifecycle ---------------------------------------------------------------------
update auth.users set email_confirmed_at=null where id=pg_temp.plugin_id('owner');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_session(repeat('c',64))$q$,'28000','owner verification rechecked on every use');
reset role;
update auth.users set email_confirmed_at=now() where id=pg_temp.plugin_id('owner');
update public.hub_plugin_devices set owner_id=pg_temp.plugin_id('outsider') where id=pg_temp.plugin_id('device');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_session(repeat('c',64))$q$,'P0002','project ownership rechecked on every use');
reset role;
update public.hub_plugin_devices set owner_id=pg_temp.plugin_id('owner') where id=pg_temp.plugin_id('device');
update public.hub_plugin_devices set expires_at=clock_timestamp()-interval '1 second' where id=pg_temp.plugin_id('device');
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_session(repeat('c',64))$q$,'28000','expired device denied');
reset role;
update public.hub_plugin_devices set expires_at=clock_timestamp()+interval '1 day' where id=pg_temp.plugin_id('device');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select public.hub_plugin_revoke(pg_temp.plugin_id('device'));
select pg_temp.plugin_assert(public.hub_plugin_devices()='[]'::jsonb,'revoked device leaves the listing');
select pg_temp.plugin_throws($q$select public.hub_plugin_revoke(pg_temp.plugin_id('device'))$q$,'P0002','revoke once');
reset role;
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_session(repeat('c',64))$q$,'28000','revoked device denied');
select pg_temp.plugin_throws($q$select public.hub_plugin_recommendations(repeat('c',64))$q$,'28000','revoked device gets no recommendations');
select pg_temp.plugin_throws($q$select public.hub_plugin_commit(repeat('c',64),pg_temp.plugin_id('upload1'),'[]'::jsonb)$q$,'28000','revoked device cannot commit');

-- Global pending cap and expiry ------------------------------------------------------------
reset role;
update public.hub_plugin_pairings set expires_at=clock_timestamp()-interval '1 second' where claimed_at is null;
set local role service_role;
do $$ declare i integer;
begin for i in 1..100 loop perform public.hub_plugin_pair_start(lpad(to_hex(10000+i),64,'0'),lpad(to_hex(20000+i),64,'0'),'Global pending'); end loop; end $$;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_start(lpad(to_hex(30001),64,'0'),lpad(to_hex(40001),64,'0'),'Over global cap')$q$,'54000','global pending cap exactly one hundred');
reset role;
update public.hub_plugin_pairings set expires_at=clock_timestamp()-interval '1 second' where code_hash=lpad(to_hex(10001),64,'0');
set local role authenticated;
select set_config('request.jwt.claim.sub','71000000-0000-4000-8000-000000000001',true);
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_inspect(lpad(to_hex(10001),64,'0'))$q$,'55000','expired inspect says expired');
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_approve(lpad(to_hex(10001),64,'0'),pg_temp.plugin_id('project'))$q$,'55000','expired approval says expired');
reset role;
set local role service_role;
select pg_temp.plugin_throws($q$select public.hub_plugin_pair_claim(lpad(to_hex(20001),64,'0'),repeat('7',64))$q$,'55000','expired poll says expired');
select public.hub_plugin_pair_start(lpad(to_hex(30001),64,'0'),lpad(to_hex(40001),64,'0'),'Replacement pending');
select pg_temp.plugin_assert(true,'expired pairing releases global pending capacity');

-- Cleanup ----------------------------------------------------------------------------------
reset role;
insert into public.hub_plugin_upload_intents(device_id,owner_id,project_id,request_key,manifest,files,parent_version_id,bytes,expires_at)
select pg_temp.plugin_id('device'),pg_temp.plugin_id('owner'),pg_temp.plugin_id('project'),
  'cleanup-batch-'||i,pg_temp.plugin_manifest('cleanup-batch-'||i,pg_temp.plugin_id('v1')),
  jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'position',0,'kind','mix','file',gen_random_uuid()::text||'.wav','bytes',1024,'sha256',repeat('d',64))),
  pg_temp.plugin_id('v1'),1024,clock_timestamp()-interval '2 hours'
from generate_series(1,101) i;
set local role service_role;
select pg_temp.plugin_save('cleanup_batch',public.hub_plugin_cleanup_candidates());
select pg_temp.plugin_assert(jsonb_array_length(pg_temp.plugin_value('cleanup_batch'))=100
  and jsonb_array_length(pg_temp.plugin_value('cleanup_batch')->0->'files')=1,'cleanup batch capped at one hundred, with files to delete');
reset role;
select pg_temp.plugin_assert((select count(*)=100 from public.hub_plugin_upload_intents where request_key like 'cleanup-batch-%' and abandoned_at is not null),'returned batch marked abandoned');
set local role service_role;
select public.hub_plugin_cleanup_candidates();
reset role;
select pg_temp.plugin_assert((select count(*)=101 from public.hub_plugin_upload_intents where request_key like 'cleanup-batch-%' and abandoned_at is not null),'cleanup reaches work beyond the first hundred');
select pg_temp.plugin_assert((select count(*)=0 from public.hub_plugin_upload_intents where completed_at is not null and abandoned_at is not null),'completed uploads are never abandoned');

select count(*) as plugin_assertions_passed from pg_temp.plugin_fixture_assertions;
rollback;
