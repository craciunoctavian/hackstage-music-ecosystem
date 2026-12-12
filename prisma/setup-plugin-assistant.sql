-- Explicit ONE-TIME, additive setup for the Hackstage Studio voice assistant.
-- Run AFTER setup-plugin.sql, as the same trusted database administrator
-- (normally postgres, with BYPASSRLS):
--   psql -X -v ON_ERROR_STOP=1 -f prisma/setup-plugin-assistant.sql
-- or `npm run db:plugin:assistant:setup`. A failure rolls everything back.
--
-- What it adds
--   * A usage log for POST /api/plugin/assistant, where a connected plugin
--     sends what the artist said (text only; the recording never leaves the
--     computer) plus its current chain, and gets chain changes back from the
--     AI model configured on the server.
--   * hub_plugin_assistant_use(credential hash): checks the device credential
--     exactly like the other plugin RPCs, enforces fair-use limits per owner,
--     and records the use. Limits: 40 requests per rolling hour and 200 per
--     rolling 24 hours, across all of the owner's devices. Over the limit it
--     raises 54000, which the server returns as HTTP 429.
--
-- Security model: the table has RLS and no grants. The function is executable
-- by service_role only; the web backend calls it with the server-only key.
-- Nothing here is reachable from a browser. Rows older than two days are
-- removed as the owner makes new requests.

begin;
set local search_path = '';
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hackstage:setup-plugin-assistant', 0));

do $preflight$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'Run assistant setup as a trusted database administrator with BYPASSRLS (normally postgres)';
  end if;
  if pg_catalog.to_regprocedure('public._hub_plugin_device(text)') is null then
    raise exception 'Assistant setup requires the plugin connection. Run prisma/setup-plugin.sql first';
  end if;
  if pg_catalog.to_regclass('public.hub_plugin_assistant_uses') is not null then
    raise exception 'Assistant setup was already applied. Inspect public.hub_plugin_assistant_uses; do not drop it to re-run';
  end if;
end;
$preflight$;

create table public.hub_plugin_assistant_uses (
  id bigint generated always as identity primary key,
  owner_id uuid not null,
  device_id uuid not null references public.hub_plugin_devices (id) on delete cascade,
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);
create index hub_plugin_assistant_uses_owner_time on public.hub_plugin_assistant_uses (owner_id, created_at desc);
alter table public.hub_plugin_assistant_uses enable row level security;
alter table public.hub_plugin_assistant_uses force row level security;
revoke all on table public.hub_plugin_assistant_uses from public, anon, authenticated, service_role;

create function public.hub_plugin_assistant_use(p_credential_hash text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_device public.hub_plugin_devices%rowtype;
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_hour integer;
  v_day integer;
begin
  v_device := public._hub_plugin_device(p_credential_hash);
  -- One owner's requests are counted one at a time, so limits can't be raced.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hackstage:assistant:' || v_device.owner_id::text, 0));
  select pg_catalog.count(*) filter (where u.created_at > v_now - interval '1 hour'), pg_catalog.count(*)
    into v_hour, v_day
    from public.hub_plugin_assistant_uses u
    where u.owner_id = v_device.owner_id and u.created_at > v_now - interval '24 hours';
  if v_hour >= 40 then
    raise exception using errcode = '54000', message = 'You’ve used the voice assistant a lot this hour. Try again later; simple commands still work.';
  end if;
  if v_day >= 200 then
    raise exception using errcode = '54000', message = 'You’ve reached today’s voice assistant limit. Simple commands still work.';
  end if;
  delete from public.hub_plugin_assistant_uses u
    where u.owner_id = v_device.owner_id and u.created_at < v_now - interval '2 days';
  insert into public.hub_plugin_assistant_uses (owner_id, device_id) values (v_device.owner_id, v_device.id);
  return pg_catalog.jsonb_build_object('deviceId', v_device.id, 'remainingThisHour', 39 - v_hour, 'remainingToday', 199 - v_day);
end;
$$;

revoke all on function public.hub_plugin_assistant_use(text) from public, anon, authenticated, service_role;
grant usage on schema public to service_role;
grant execute on function public.hub_plugin_assistant_use(text) to service_role;

notify pgrst, 'reload schema';
commit;
