-- Run: psql -X -v ON_ERROR_STOP=1 -f tests/plugin-assistant-rls.sql
-- As a migration-capable role in a DISPOSABLE LOCAL Supabase-shaped database,
-- after setup-auth.sql, setup-media.sql, setup-review.sql, setup-plugin.sql and
-- setup-plugin-assistant.sql. All changes roll back.
begin;

create temporary table assist_values(label text primary key, value jsonb not null);
create temporary table assist_assertions(label text not null);
grant select, insert, update on pg_temp.assist_values to service_role, authenticated, anon;
grant select, insert on pg_temp.assist_assertions to service_role, authenticated, anon;
create function pg_temp.assist_value(p_label text) returns jsonb language sql as $$
  select value from pg_temp.assist_values where label = p_label
$$;
create function pg_temp.assist_save(p_label text, p_value jsonb) returns jsonb language sql as $$
  insert into pg_temp.assist_values values (p_label, p_value)
  on conflict (label) do update set value = excluded.value returning value
$$;
create function pg_temp.assist_assert(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if p_ok is distinct from true then raise exception 'Assertion failed: %', p_label; end if;
  insert into pg_temp.assist_assertions values (p_label);
end;
$$;
-- Dynamic SQL exists only in this invoker-only test helper, never an app RPC.
create function pg_temp.assist_throws(p_sql text, p_state text, p_label text, p_message text default null) returns void language plpgsql as $$
declare actual text; actual_message text;
begin
  begin execute p_sql;
  exception when others then
    get stacked diagnostics actual = returned_sqlstate, actual_message = message_text;
    if actual <> p_state then raise exception '%: expected %, got % (%)', p_label, p_state, actual, sqlerrm; end if;
    if p_message is not null and position(p_message in actual_message) = 0 then
      raise exception '%: message "%" does not contain "%"', p_label, actual_message, p_message;
    end if;
    insert into pg_temp.assist_assertions values (p_label);
    return;
  end;
  raise exception '%: expected %, but succeeded', p_label, p_state;
end;
$$;
-- Pairs a device for a project through the real RPCs; returns its credential hash.
create function pg_temp.assist_device(p_owner uuid, p_project uuid, p_seed text) returns text language plpgsql as $$
declare v_code text := repeat(p_seed, 64); v_poll text := repeat(chr(ascii(p_seed) + 1), 64); v_cred text := repeat(chr(ascii(p_seed) + 2), 64);
begin
  perform public.hub_plugin_pair_start(v_code, v_poll, 'Device ' || p_seed);
  perform set_config('request.jwt.claim.sub', p_owner::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.hub_plugin_pair_approve(v_code, p_project);
  perform set_config('role', 'service_role', true);
  perform public.hub_plugin_pair_claim(v_poll, v_cred);
  perform set_config('role', 'postgres', true);
  return v_cred;
end;
$$;

insert into auth.users(id,email,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  ('81000000-0000-4000-8000-000000000001','assist-a@example.invalid',now(),'{}','{}',now(),now()),
  ('81000000-0000-4000-8000-000000000002','assist-b@example.invalid',now(),'{}','{}',now(),now());
insert into public.hub_review_projects(id,title,owner_id) values
  ('82000000-0000-4000-8000-000000000001','Assistant A','81000000-0000-4000-8000-000000000001'),
  ('82000000-0000-4000-8000-000000000002','Assistant B','81000000-0000-4000-8000-000000000002');
insert into public.hub_review_members(project_id,user_id,role) values
  ('82000000-0000-4000-8000-000000000001','81000000-0000-4000-8000-000000000001','owner'),
  ('82000000-0000-4000-8000-000000000002','81000000-0000-4000-8000-000000000002','owner');

select pg_temp.assist_save('a1', to_jsonb(pg_temp.assist_device('81000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','1')));
select pg_temp.assist_save('a2', to_jsonb(pg_temp.assist_device('81000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','4')));
select pg_temp.assist_save('b1', to_jsonb(pg_temp.assist_device('81000000-0000-4000-8000-000000000002','82000000-0000-4000-8000-000000000002','7')));
reset role;

-- Shape and privileges --------------------------------------------------------
select pg_temp.assist_assert((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.hub_plugin_assistant_uses'::regclass),'usage table has forced RLS');
select pg_temp.assist_assert(not exists (select 1 from pg_policies where schemaname='public' and tablename='hub_plugin_assistant_uses'),'no client policies');
select pg_temp.assist_assert(not has_table_privilege(r,'public.hub_plugin_assistant_uses','select,insert,update,delete'),'no table grants to '||r)
  from unnest(array['anon','authenticated','service_role']) r;
select pg_temp.assist_assert((select prosecdef and proconfig=array['search_path=""'] from pg_proc where oid='public.hub_plugin_assistant_use(text)'::regprocedure),'security definer with empty search_path');
select pg_temp.assist_assert(has_function_privilege('service_role','public.hub_plugin_assistant_use(text)','execute'),'service_role may execute');
select pg_temp.assist_assert(not has_function_privilege(r,'public.hub_plugin_assistant_use(text)','execute'),r||' may not execute')
  from unnest(array['anon','authenticated','public']) r;

set local role authenticated;
select set_config('request.jwt.claim.sub','81000000-0000-4000-8000-000000000001',true);
select pg_temp.assist_throws($q$select public.hub_plugin_assistant_use(pg_temp.assist_value('a1')#>>'{}')$q$,'42501','browsers cannot use the assistant RPC');
select pg_temp.assist_throws($q$select count(*) from public.hub_plugin_assistant_uses$q$,'42501','browsers cannot read usage');
reset role;
set local role anon;
select pg_temp.assist_throws($q$select public.hub_plugin_assistant_use(pg_temp.assist_value('a1')#>>'{}')$q$,'42501','anon cannot use the assistant RPC');
reset role;

-- Credentials -------------------------------------------------------------------
set local role service_role;
select pg_temp.assist_throws($q$select count(*) from public.hub_plugin_assistant_uses$q$,'42501','even the server key cannot read usage directly');
select pg_temp.assist_throws($q$select public.hub_plugin_assistant_use(repeat('0',64))$q$,'28000','unknown credential');
select pg_temp.assist_throws($q$select public.hub_plugin_assistant_use('raw-token')$q$,'28000','raw token instead of hash');

-- Hourly limit, shared by all of one owner's devices -------------------------------
select pg_temp.assist_assert((public.hub_plugin_assistant_use(pg_temp.assist_value('a1')#>>'{}')->>'remainingThisHour')::int=39,'first use leaves 39 this hour');
select public.hub_plugin_assistant_use(pg_temp.assist_value(case when i % 2 = 0 then 'a1' else 'a2' end)#>>'{}') from generate_series(1,38) i;
select pg_temp.assist_assert((public.hub_plugin_assistant_use(pg_temp.assist_value('a2')#>>'{}')->>'remainingThisHour')::int=0,'fortieth use leaves none');
select pg_temp.assist_throws($q$select public.hub_plugin_assistant_use(pg_temp.assist_value('a1')#>>'{}')$q$,'54000','41st request in an hour is refused','this hour');
select pg_temp.assist_throws($q$select public.hub_plugin_assistant_use(pg_temp.assist_value('a2')#>>'{}')$q$,'54000','another device of the same owner is refused too','this hour');
select pg_temp.assist_assert((public.hub_plugin_assistant_use(pg_temp.assist_value('b1')#>>'{}')->>'remainingThisHour')::int=39,'other owners are not affected');
reset role;
select pg_temp.assist_assert((select count(*) from public.hub_plugin_assistant_uses where owner_id='81000000-0000-4000-8000-000000000001')=40,'refused requests are not recorded');
select pg_temp.assist_assert((select count(distinct device_id) from public.hub_plugin_assistant_uses where owner_id='81000000-0000-4000-8000-000000000001')=2,'uses record the device');

-- Old rows are cleaned up, and the daily limit counts the last 24 hours ---------------
insert into public.hub_plugin_assistant_uses(owner_id, device_id, created_at)
  select '81000000-0000-4000-8000-000000000002', d.id, clock_timestamp() - interval '3 days'
  from public.hub_plugin_devices d where d.owner_id='81000000-0000-4000-8000-000000000002';
insert into public.hub_plugin_assistant_uses(owner_id, device_id, created_at)
  select '81000000-0000-4000-8000-000000000002', d.id, clock_timestamp() - interval '2 hours'
  from public.hub_plugin_devices d, generate_series(1,198) where d.owner_id='81000000-0000-4000-8000-000000000002';
set local role service_role;
select pg_temp.assist_assert((public.hub_plugin_assistant_use(pg_temp.assist_value('b1')#>>'{}')->>'remainingToday')::int=0,'200th use today is the last');
select pg_temp.assist_throws($q$select public.hub_plugin_assistant_use(pg_temp.assist_value('b1')#>>'{}')$q$,'54000','the daily limit applies','today');
reset role;
select pg_temp.assist_assert(not exists (select 1 from public.hub_plugin_assistant_uses where created_at < clock_timestamp() - interval '2 days'),'rows older than two days are removed');

-- Revoked devices stop working -------------------------------------------------------
update public.hub_plugin_devices set revoked_at = clock_timestamp() where credential_hash = pg_temp.assist_value('b1')#>>'{}';
set local role service_role;
select pg_temp.assist_throws($q$select public.hub_plugin_assistant_use(pg_temp.assist_value('b1')#>>'{}')$q$,'28000','revoked device');
reset role;

select 'assistant fixture assertions: ' || count(*) from pg_temp.assist_assertions;
rollback;
