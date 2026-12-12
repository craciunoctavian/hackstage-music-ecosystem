-- Explicit ONE-TIME, additive Connect setup. NOT a Prisma migration.
-- Run the ENTIRE file as a trusted BYPASSRLS database administrator (postgres):
--   psql -X -v ON_ERROR_STOP=1 -f prisma/setup-connect.sql
-- Apply deliberately to the intended database; agents/tests must NOT apply this
-- to a hosted project. No Auth/profile/Storage objects or Prisma history change.
-- Existing/partial Connect objects cause refusal, never replacement or repair.
-- Prerequisites: PostgreSQL 15+, Supabase roles/auth.users/auth.uid(), hub_profiles.
-- Review tables are OPTIONAL: compatible existing tables receive additive alert
-- triggers. Install review first if those events are wanted; rerunning is refused.
--
-- Caller-JWT API: ONLY public.hub_connect(text,jsonb) is executable by authenticated.
-- No direct table access, service-key bypass, project sharing, files or realtime.
-- Publish returns {listing: Listing}; unspecified mutation results are {}.
-- Read REQUIRES {threadId,messageIds:UUID[]} with 1..300 distinct IDs; only
-- supplied incoming messages in that thread are acknowledged, never later arrivals.
-- Respond returns {threadId,status} for accepted/declined/cancelled/expired.
-- Expected action failures return ONLY {_connect_error:{code:SQLSTATE}}. The
-- authenticated caller's RPC attempt is charged OUTSIDE the action subtransaction;
-- failed action writes roll back, while attempts persist when the RPC commits.
-- Authentication, isolation and exhausted total-RPC-budget failures still raise.
-- Transport/JSON parse failures before dispatch and an enclosing SQL ROLLBACK
-- cannot be charged durably by this function (there are no autonomous transactions).
-- Every publish (including edits) resets approved=false; ONLY a trusted DB admin
-- may approve a listing with SQL. cleared is the publisher's rights affirmation,
-- NOT approval. A non-null excerpt requires cleared=true. Excerpts are <=500
-- plain-text characters with conservative rejection of links/UUIDs/paths/files;
-- approval is still a human moderation boundary, not semantic content scanning.
-- Collections are newest 300 (directory: newest approved listings, own separate;
-- thread: newest 300 messages returned chronologically). Counts include all
-- accessible unread records. Preferences/own blocklists are capped at 300 each.
-- Saved/dismissed return ALL caller-owned opaque IDs, including undiscoverable
-- listings, so clients can remove preferences and recover quota without content.
-- Others' beats require clearance for discovery; NEW introductions additionally
-- require a cleared beat (when applicable) and availability != unavailable.
-- Idempotent introduction retries retain their original result after such changes.
-- Polling is supported; no subscriptions needed. Email preference is persisted
-- only: this setup does NOT enqueue/send email or claim delivery.
-- Review comments support explicit @[UUID] mentions of current project-member
-- account IDs (canonical hyphenated UUIDs, case-insensitive). Duplicate tokens
-- and a mentioned parent author share one review_comment:COMMENT_ID event per
-- recipient; reply takes precedence. Actor, nonmembers and blocked pairs are
-- excluded. Alert text is generic; opening still rechecks current membership.
-- Runtime transactions must use READ COMMITTED, to recheck authority after waits.

begin;
set local search_path = '';
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hackstage:setup-connect', 0));

do $preflight$
declare problem text;
begin
  if pg_catalog.current_setting('server_version_num')::integer < 150000 then
    raise exception 'Connect setup requires PostgreSQL 15 or newer';
  end if;
  if current_user in ('anon','authenticated','service_role','authenticator') or not exists (
    select 1 from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)
  ) then
    raise exception 'Run Connect setup as a trusted database administrator with BYPASSRLS (normally postgres)';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_roles where rolname in ('anon','authenticated')) <> 2 then
    raise exception 'Connect setup requires the Supabase anon and authenticated roles';
  end if;
  if pg_catalog.to_regnamespace('public') is null then raise exception 'Connect setup requires public'; end if;
  if not pg_catalog.has_schema_privilege(current_user, 'public', 'USAGE')
    or not pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE') then
    raise exception 'Connect setup administrator requires USAGE and CREATE on public';
  end if;
  select pg_catalog.string_agg(c.relname, ', ' order by c.relname) into problem
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and (c.relname = 'hub_connect' or pg_catalog.starts_with(c.relname, 'hub_connect_'));
  if problem is not null then raise exception 'Connect setup refused: existing/partial relations: %', problem; end if;
  select pg_catalog.string_agg(p.proname || '(' || pg_catalog.oidvectortypes(p.proargtypes) || ')', ', ') into problem
    from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname = 'hub_connect' or pg_catalog.starts_with(p.proname, 'hub_connect_')
      or pg_catalog.starts_with(p.proname, '_hub_connect_'));
  if problem is not null then raise exception 'Connect setup refused: existing/partial functions: %', problem; end if;
  if exists (select 1 from pg_catalog.pg_type t join pg_catalog.pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'public' and (t.typname = 'hub_connect' or pg_catalog.starts_with(t.typname, 'hub_connect_')))
    or exists (select 1 from pg_catalog.pg_trigger where not tgisinternal
      and pg_catalog.starts_with(tgname, 'hub_connect_')) then
    raise exception 'Connect setup refused: existing/partial Connect types or triggers';
  end if;
  if pg_catalog.to_regclass('auth.users') is null or pg_catalog.to_regprocedure('auth.uid()') is null
    or pg_catalog.to_regclass('public.hub_profiles') is null then
    raise exception 'Connect setup requires auth.users, auth.uid() and public.hub_profiles'
      using hint = 'Provision the existing Supabase/profile prerequisites separately; do not replay old baselines.';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc where oid = pg_catalog.to_regprocedure('auth.uid()')
      and prorettype = 'pg_catalog.uuid'::regtype and not proretset) then
    raise exception 'auth.uid() must return a single UUID';
  end if;
  if exists (select 1 from pg_catalog.pg_class where oid in (pg_catalog.to_regclass('auth.users'),
      pg_catalog.to_regclass('public.hub_profiles')) and relkind not in ('r','p')) then
    raise exception 'Auth/profile prerequisites must be tables';
  end if;
  select pg_catalog.string_agg(e.rel || '.' || e.col, ', ') into problem
  from (values ('auth.users','id','uuid'), ('public.hub_profiles','id','uuid'),
    ('public.hub_profiles','display_name','text')) e(rel,col,typ)
  left join pg_catalog.pg_attribute a on a.attrelid = pg_catalog.to_regclass(e.rel)
    and a.attname = e.col and a.attnum > 0 and not a.attisdropped
  where a.attnum is null or (case when a.atttypid = 'pg_catalog.varchar'::regtype
    then 'pg_catalog.text'::regtype else a.atttypid end) <> pg_catalog.to_regtype(e.typ);
  if problem is not null then raise exception 'Missing/incompatible Connect prerequisites: %', problem; end if;
  if not pg_catalog.has_schema_privilege(current_user, 'auth', 'USAGE')
    or not pg_catalog.has_function_privilege(current_user, 'auth.uid()', 'EXECUTE')
    or not pg_catalog.has_table_privilege(current_user, 'auth.users', 'SELECT')
    or not pg_catalog.has_table_privilege(current_user, 'auth.users', 'REFERENCES')
    or not pg_catalog.has_table_privilege(current_user, 'public.hub_profiles', 'SELECT') then
    raise exception 'Connect setup administrator lacks Auth/profile privileges';
  end if;
end;
$preflight$;

create function public._hub_connect_plain_excerpt(p_text text) returns boolean
language sql immutable security definer set search_path = '' as $$
  select p_text is null or (pg_catalog.char_length(p_text) between 1 and 500
    and p_text ~ '[^[:space:]]' and p_text !~ '[[:cntrl:]<>/\\]'
    and p_text !~* '([[:alpha:]][[:alnum:]+.-]*:|www[.]|[[:alnum:]_-]+[.][[:alpha:]]{2,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})')
$$;

create table public.hub_connect_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email_opt_in boolean not null default false,
  touched_at timestamptz not null default pg_catalog.clock_timestamp()
);
-- Real rows, rather than session/advisory locks, serialize different callers of
-- the same pair. All pair operations lock caller state FIRST, then this row.
create table public.hub_connect_pairs (
  user_low uuid not null references auth.users(id),
  user_high uuid not null references auth.users(id),
  touched_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (user_low,user_high), check (user_low < user_high)
);
create table public.hub_connect_listings (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  kind text not null check (kind in ('person','beat','brief','service')),
  title text not null check (pg_catalog.char_length(title) between 1 and 120 and title ~ '[^[:space:]]'),
  description text not null check (pg_catalog.char_length(description) <= 2000),
  role text not null check (pg_catalog.char_length(role) <= 80),
  genre text not null check (pg_catalog.char_length(genre) <= 80),
  language text not null check (pg_catalog.char_length(language) <= 80),
  location text not null check (pg_catalog.char_length(location) <= 120),
  service_type text not null check (pg_catalog.char_length(service_type) <= 80),
  rate numeric check (rate between 0 and 1000000000),
  availability text not null check (availability in ('available','limited','unavailable')),
  approved boolean not null default false,
  hidden boolean not null default false,
  cleared boolean not null default false,
  excerpt text check (public._hub_connect_plain_excerpt(excerpt)),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (owner_id,kind), check (excerpt is null or cleared)
);
create index hub_connect_directory on public.hub_connect_listings(created_at desc,id) where approved and not hidden;
create table public.hub_connect_preferences (
  user_id uuid not null references auth.users(id),
  listing_id uuid not null references public.hub_connect_listings(id),
  kind text not null check (kind in ('save','dismiss')),
  primary key (user_id,listing_id)
);
create index hub_connect_preferences_listing on public.hub_connect_preferences(listing_id);
create table public.hub_connect_blocks (
  user_id uuid not null references auth.users(id),
  blocked_id uuid not null references auth.users(id),
  primary key (user_id,blocked_id), check (user_id <> blocked_id)
);
create index hub_connect_blocks_reverse on public.hub_connect_blocks(blocked_id,user_id);
create table public.hub_connect_threads (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_low uuid not null references auth.users(id),
  user_high uuid not null references auth.users(id),
  updated_at timestamptz not null default pg_catalog.clock_timestamp(),
  unique (user_low,user_high), check (user_low < user_high)
);
create index hub_connect_threads_low on public.hub_connect_threads(user_low,updated_at desc,id);
create index hub_connect_threads_high on public.hub_connect_threads(user_high,updated_at desc,id);
create table public.hub_connect_introductions (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  listing_id uuid not null references public.hub_connect_listings(id),
  sender_id uuid not null references auth.users(id),
  recipient_id uuid not null references auth.users(id),
  sender_name text not null,
  recipient_name text not null,
  listing_title text not null,
  role text not null check (pg_catalog.char_length(role) between 1 and 80 and role ~ '[^[:space:]]'),
  scope text not null check (pg_catalog.char_length(scope) between 1 and 2000 and scope ~ '[^[:space:]]'),
  date date not null check (pg_catalog.isfinite(date)),
  budget numeric check (budget between 0 and 1000000000),
  excerpt text check (public._hub_connect_plain_excerpt(excerpt)),
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled','expired')),
  expires_at timestamptz not null default (pg_catalog.clock_timestamp() + interval '7 days'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  thread_id uuid references public.hub_connect_threads(id),
  request_key uuid not null,
  request_payload jsonb not null,
  unique (sender_id,request_key), check (sender_id <> recipient_id),
  check ((status = 'accepted') = (thread_id is not null))
);
create unique index hub_connect_pending_pair on public.hub_connect_introductions
  (least(sender_id,recipient_id),greatest(sender_id,recipient_id)) where status = 'pending';
create index hub_connect_introductions_sender on public.hub_connect_introductions(sender_id,created_at desc,id);
create index hub_connect_introductions_recipient on public.hub_connect_introductions(recipient_id,created_at desc,id);
create index hub_connect_introductions_listing on public.hub_connect_introductions(listing_id);
create index hub_connect_introductions_thread on public.hub_connect_introductions(thread_id);
create table public.hub_connect_thread_preferences (
  thread_id uuid not null references public.hub_connect_threads(id),
  user_id uuid not null references auth.users(id),
  muted boolean not null default false,
  primary key (thread_id,user_id)
);
create table public.hub_connect_messages (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  thread_id uuid not null references public.hub_connect_threads(id),
  sender_id uuid not null references auth.users(id),
  body text not null check (pg_catalog.char_length(body) between 1 and 4000 and body ~ '[^[:space:]]'),
  attachment text check (public._hub_connect_plain_excerpt(attachment)),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  read_at timestamptz,
  request_key uuid not null,
  unique (sender_id,request_key)
);
create index hub_connect_messages_thread on public.hub_connect_messages(thread_id,created_at desc,id);
create index hub_connect_messages_unread on public.hub_connect_messages(thread_id,sender_id) where read_at is null;
create table public.hub_connect_reports (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  reporter_id uuid not null references auth.users(id),
  user_id uuid not null references auth.users(id),
  thread_id uuid references public.hub_connect_threads(id),
  reason text not null check (pg_catalog.char_length(reason) between 1 and 2000 and reason ~ '[^[:space:]]'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  check (reporter_id <> user_id)
);
create index hub_connect_reports_user on public.hub_connect_reports(user_id,created_at desc);
create index hub_connect_reports_reporter on public.hub_connect_reports(reporter_id,created_at desc);
create index hub_connect_reports_thread on public.hub_connect_reports(thread_id);
create table public.hub_connect_alerts (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  recipient_id uuid not null references auth.users(id),
  event_key text not null,
  kind text not null,
  title text not null,
  body text not null,
  target_kind text not null check (target_kind in ('request','thread','project')),
  target_id uuid not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  read_at timestamptz,
  unique (event_key,recipient_id)
);
create index hub_connect_alerts_recipient on public.hub_connect_alerts(recipient_id,created_at desc,id);
create index hub_connect_alerts_unread on public.hub_connect_alerts(recipient_id) where read_at is null;
create table public.hub_connect_rate_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);
create index hub_connect_rate_events_window on public.hub_connect_rate_events(user_id,action,created_at);

create function public._hub_connect_shape(p jsonb, p_required text[], p_allowed text[]) returns void
language plpgsql immutable security definer set search_path = '' as $$
begin
  if p is null or pg_catalog.jsonb_typeof(p) <> 'object' then
    raise exception using errcode = '22023', message = 'Expected a JSON object';
  end if;
  if not (p ?& p_required) or p - p_allowed <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'Missing or unsupported fields';
  end if;
end;
$$;
create function public._hub_connect_text(p jsonb, k text, n integer, nonblank boolean default false) returns text
language plpgsql immutable security definer set search_path = '' as $$
begin
  if pg_catalog.jsonb_typeof(p -> k) is distinct from 'string' or pg_catalog.char_length(p ->> k) > n
    or (nonblank and (p ->> k) !~ '[^[:space:]]') then
    raise exception using errcode = '22023', message = 'Invalid text field: ' || k;
  end if;
  return p ->> k;
end;
$$;
create function public._hub_connect_uuid(p jsonb, k text) returns uuid
language plpgsql immutable security definer set search_path = '' as $$
begin
  if pg_catalog.jsonb_typeof(p -> k) is distinct from 'string'
    or (p ->> k) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception using errcode = '22023', message = 'Invalid UUID field: ' || k;
  end if;
  return (p ->> k)::uuid;
end;
$$;
create function public._hub_connect_bool(p jsonb, k text) returns boolean
language plpgsql immutable security definer set search_path = '' as $$
begin
  if pg_catalog.jsonb_typeof(p -> k) is distinct from 'boolean' then
    raise exception using errcode = '22023', message = 'Invalid boolean field: ' || k;
  end if;
  return (p ->> k)::boolean;
end;
$$;
create function public._hub_connect_number(p jsonb, k text) returns numeric
language plpgsql immutable security definer set search_path = '' as $$
begin
  if p -> k = 'null'::jsonb then return null; end if;
  if pg_catalog.jsonb_typeof(p -> k) is distinct from 'number' then
    raise exception using errcode = '22023', message = 'Invalid number field: ' || k;
  end if;
  if (p ->> k)::numeric not between 0 and 1000000000 then
    raise exception using errcode = '22023', message = 'Number outside allowed range: ' || k;
  end if;
  return (p ->> k)::numeric;
end;
$$;
create function public._hub_connect_excerpt(p jsonb, k text) returns text
language plpgsql immutable security definer set search_path = '' as $$
declare t text;
begin
  if p -> k = 'null'::jsonb then return null; end if;
  t := public._hub_connect_text(p,k,500,true);
  if not public._hub_connect_plain_excerpt(t) then
    raise exception using errcode = '22023', message = 'Excerpt must be plain text without links, files, paths or project identifiers';
  end if;
  return t;
end;
$$;
create function public._hub_connect_rate(p_user uuid, p_action text, p_limit integer, p_window interval) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare t timestamptz := pg_catalog.clock_timestamp();
begin
  -- Caller state is already locked. Cleanup retains every supported rolling
  -- window and cannot erase a competing caller's budget (no direct writes).
  delete from public.hub_connect_rate_events where user_id = p_user and created_at < t - interval '1 day';
  if (select pg_catalog.count(*) from public.hub_connect_rate_events
      where user_id = p_user and action = p_action and created_at > t - p_window) >= p_limit then
    raise exception using errcode = '54000', message = 'Connect rate limit reached; try again later';
  end if;
  insert into public.hub_connect_rate_events(user_id,action,created_at) values (p_user,p_action,t);
end;
$$;
create function public._hub_connect_blocked(a uuid,b uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.hub_connect_blocks
    where (user_id = a and blocked_id = b) or (user_id = b and blocked_id = a))
$$;
create function public._hub_connect_pair(a uuid,b uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if a is null or b is null or a = b then
    raise exception using errcode = '22023', message = 'A different user is required';
  end if;
  insert into public.hub_connect_pairs(user_low,user_high) values (least(a,b),greatest(a,b)) on conflict do nothing;
  update public.hub_connect_pairs set touched_at = pg_catalog.clock_timestamp()
    where user_low = least(a,b) and user_high = greatest(a,b);
end;
$$;
create function public._hub_connect_own_excerpt(p_user uuid,p_excerpt text) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_excerpt is not null then
    -- Serialize against privileged moderation changes, not just client edits.
    perform 1 from public.hub_connect_listings where owner_id = p_user
      and approved and not hidden and cleared and excerpt = p_excerpt for share;
    if not found then
      raise exception using errcode = '22023', message = 'Excerpt must match your own approved, visible, cleared listing';
    end if;
  end if;
end;
$$;
create function public._hub_connect_listing(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.to_jsonb(l) || pg_catalog.jsonb_build_object('display_name',coalesce(p.display_name,'Member'))
    from public.hub_connect_listings l left join public.hub_profiles p on p.id = l.owner_id where l.id = p_id
$$;
create function public._hub_connect_summary(p_thread uuid,p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object('id',t.id,
    'peer_id',case when t.user_low = p_user then t.user_high else t.user_low end,
    'peer_name',coalesce(p.display_name,'Member'),'updated_at',t.updated_at,
    'unread',(select pg_catalog.count(*) from public.hub_connect_messages m
      where m.thread_id = t.id and m.sender_id <> p_user and m.read_at is null),
    'muted',coalesce(f.muted,false),
    'last_message',(select m.body from public.hub_connect_messages m where m.thread_id = t.id
      order by m.created_at desc,m.id desc limit 1))
  from public.hub_connect_threads t
  left join public.hub_profiles p on p.id = case when t.user_low = p_user then t.user_high else t.user_low end
  left join public.hub_connect_thread_preferences f on f.thread_id = t.id and f.user_id = p_user
  where t.id = p_thread and p_user in (t.user_low,t.user_high)
    and not public._hub_connect_blocked(t.user_low,t.user_high)
$$;
create function public._hub_connect_target(p_kind text,p_id uuid,p_user uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare ok boolean;
begin
  if p_kind = 'request' then
    return exists (select 1 from public.hub_connect_introductions r where r.id = p_id
      and p_user in (r.sender_id,r.recipient_id) and not public._hub_connect_blocked(r.sender_id,r.recipient_id));
  elsif p_kind = 'thread' then
    return exists (select 1 from public.hub_connect_threads t where t.id = p_id
      and p_user in (t.user_low,t.user_high) and not public._hub_connect_blocked(t.user_low,t.user_high));
  elsif p_kind = 'project' and pg_catalog.to_regclass('public.hub_review_members') is not null
      and pg_catalog.to_regclass('public.hub_review_projects') is not null then
    -- Fixed SQL; no caller-supplied identifiers. Optional review dependency.
    execute 'select exists (select 1 from public.hub_review_members m join public.hub_review_projects p on p.id=m.project_id where m.project_id=$1 and m.user_id=$2)'
      into ok using p_id,p_user;
    return ok;
  end if;
  return false;
end;
$$;
create function public._hub_connect_alert(p_recipient uuid,p_event text,p_kind text,p_title text,p_body text,
  p_target_kind text,p_target uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_target_kind = 'thread' and exists (select 1 from public.hub_connect_thread_preferences
    where thread_id = p_target and user_id = p_recipient and muted) then return; end if;
  insert into public.hub_connect_alerts(recipient_id,event_key,kind,title,body,target_kind,target_id)
    values (p_recipient,p_event,p_kind,p_title,p_body,p_target_kind,p_target)
    on conflict (event_key,recipient_id) do nothing;
end;
$$;

create function public.hub_connect(p_action text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  u uuid := auth.uid(); peer uuid; lid uuid; rid uuid; tid uuid; mid uuid; key uuid;
  l public.hub_connect_listings%rowtype;
  r public.hub_connect_introductions%rowtype;
  t public.hub_connect_threads%rowtype;
  m public.hub_connect_messages%rowtype;
  a public.hub_connect_alerts%rowtype;
  d jsonb; items jsonb; own_items jsonb; requests jsonb; threads jsonb;
  k text; txt text; role_text text; scope_text text; body_text text; excerpt_text text;
  budget_value numeric; rate_value numeric; date_value date; flag boolean;
  n integer; fields text[]; message_ids uuid[];
begin
  if u is null or not exists (select 1 from auth.users where id = u)
    or not exists (select 1 from public.hub_profiles where id = u) then
    raise exception using errcode = '42501', message = 'Authentication and completed profile required';
  end if;
  if pg_catalog.current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '25001', message = 'Connect requires a READ COMMITTED transaction';
  end if;
  insert into public.hub_connect_state(user_id) values (u) on conflict do nothing;
  update public.hub_connect_state set touched_at = pg_catalog.clock_timestamp() where user_id = u;
  perform public._hub_connect_rate(u,'rpc',240,interval '1 minute');

  -- Catch ONLY expected action errors. Moving auth/state/accounting into this
  -- subtransaction would silently erase failed-attempt charges on rollback.
  begin
    if p_action is null or p_action not in ('publish','directory','preference','block','report','introduce','inbox',
      'respond','thread','send','read','mute','alerts','alertRead','emailPreference','openAlert') then
      raise exception using errcode = '22023', message = 'Unsupported Connect action';
    end if;
    if p_data is null or pg_catalog.jsonb_typeof(p_data) <> 'object'
      or pg_catalog.octet_length(p_data::text) > 32768 then
      raise exception using errcode = '22023', message = 'Expected a JSON object of at most 32 KiB';
    end if;

    if p_action = 'publish' then
      perform public._hub_connect_shape(p_data,array['listing'],array['listing']);
      d := p_data -> 'listing';
      fields := array['kind','title','description','role','genre','language','location','service_type','rate',
        'availability','hidden','cleared','excerpt'];
      perform public._hub_connect_shape(d,fields,fields);
      k := public._hub_connect_text(d,'kind',7,true);
      if k not in ('person','beat','brief','service') then raise exception using errcode = '22023', message = 'Invalid listing kind'; end if;
      txt := public._hub_connect_text(d,'availability',11,true);
      if txt not in ('available','limited','unavailable') then raise exception using errcode = '22023', message = 'Invalid availability'; end if;
      rate_value := public._hub_connect_number(d,'rate');
      excerpt_text := public._hub_connect_excerpt(d,'excerpt');
      flag := public._hub_connect_bool(d,'cleared');
      if excerpt_text is not null and not flag then raise exception using errcode = '22023', message = 'Excerpt requires rights clearance'; end if;
      perform public._hub_connect_rate(u,'publish',30,interval '1 hour');
      insert into public.hub_connect_listings(owner_id,kind,title,description,role,genre,language,location,
        service_type,rate,availability,hidden,cleared,excerpt)
      values (u,k,pg_catalog.btrim(public._hub_connect_text(d,'title',120,true)),
        public._hub_connect_text(d,'description',2000),public._hub_connect_text(d,'role',80),
        public._hub_connect_text(d,'genre',80),public._hub_connect_text(d,'language',80),
        public._hub_connect_text(d,'location',120),public._hub_connect_text(d,'service_type',80),
        rate_value,txt,public._hub_connect_bool(d,'hidden'),flag,excerpt_text)
      on conflict (owner_id,kind) do update set title = excluded.title,description = excluded.description,
        role = excluded.role,genre = excluded.genre,language = excluded.language,location = excluded.location,
        service_type = excluded.service_type,rate = excluded.rate,availability = excluded.availability,
        hidden = excluded.hidden,cleared = excluded.cleared,excerpt = excluded.excerpt,approved = false
      returning id into lid;
      return pg_catalog.jsonb_build_object('listing',public._hub_connect_listing(lid));

    elsif p_action = 'directory' then
      perform public._hub_connect_shape(p_data,array[]::text[],array[]::text[]);
      select coalesce(pg_catalog.jsonb_agg(public._hub_connect_listing(x.id) order by x.created_at desc,x.id),'[]'::jsonb)
        into items from (select id,created_at from public.hub_connect_listings
          where owner_id <> u and approved and not hidden and (kind <> 'beat' or cleared)
            and not public._hub_connect_blocked(u,owner_id)
          order by created_at desc,id limit 300) x;
      select coalesce(pg_catalog.jsonb_agg(public._hub_connect_listing(id) order by kind),'[]'::jsonb)
        into own_items from public.hub_connect_listings where owner_id = u;
      return pg_catalog.jsonb_build_object('listings',items,'own',own_items,
        'saved',(select coalesce(pg_catalog.jsonb_agg(f.listing_id order by f.listing_id),'[]'::jsonb)
          from public.hub_connect_preferences f where f.user_id = u and f.kind = 'save'),
        'dismissed',(select coalesce(pg_catalog.jsonb_agg(f.listing_id order by f.listing_id),'[]'::jsonb)
          from public.hub_connect_preferences f where f.user_id = u and f.kind = 'dismiss'),
        'blocked',(select coalesce(pg_catalog.jsonb_agg(blocked_id order by blocked_id),'[]'::jsonb)
          from public.hub_connect_blocks where user_id = u));

    elsif p_action = 'preference' then
      perform public._hub_connect_shape(p_data,array['listingId','kind'],array['listingId','kind']);
      lid := public._hub_connect_uuid(p_data,'listingId');
      k := public._hub_connect_text(p_data,'kind',7,true);
      if k not in ('save','dismiss','unsave','restore') then raise exception using errcode = '22023', message = 'Invalid preference'; end if;
      select * into l from public.hub_connect_listings where id = lid;
      if not found or l.owner_id = u then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
      perform public._hub_connect_pair(u,l.owner_id);
      -- Removal is allowed even after moderation/hiding, but never exposes a row.
      if k in ('unsave','restore') then
        delete from public.hub_connect_preferences where user_id = u and listing_id = lid
          and kind = case when k = 'unsave' then 'save' else 'dismiss' end;
      else
        perform 1 from public.hub_connect_listings where id = lid and approved and not hidden
          and (kind <> 'beat' or cleared) for share;
        if not found or public._hub_connect_blocked(u,l.owner_id) then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
        if not exists (select 1 from public.hub_connect_preferences where user_id = u and listing_id = lid)
          and (select pg_catalog.count(*) from public.hub_connect_preferences where user_id = u) >= 300 then
          raise exception using errcode = '54000', message = 'At most 300 listing preferences';
        end if;
        insert into public.hub_connect_preferences(user_id,listing_id,kind) values (u,lid,k)
          on conflict (user_id,listing_id) do update set kind = excluded.kind;
      end if;

    elsif p_action = 'block' then
      perform public._hub_connect_shape(p_data,array['userId','blocked'],array['userId','blocked']);
      peer := public._hub_connect_uuid(p_data,'userId'); flag := public._hub_connect_bool(p_data,'blocked');
      if peer = u or not exists (select 1 from public.hub_profiles where id = peer) then
        raise exception using errcode = 'P0002', message = 'Connect resource not found';
      end if;
      perform public._hub_connect_pair(u,peer);
      if flag then
        if not exists (select 1 from public.hub_connect_blocks where user_id = u and blocked_id = peer)
          and (select pg_catalog.count(*) from public.hub_connect_blocks where user_id = u) >= 300 then
          raise exception using errcode = '54000', message = 'At most 300 blocked users';
        end if;
        insert into public.hub_connect_blocks values (u,peer) on conflict do nothing;
        update public.hub_connect_introductions set status = case when expires_at <= pg_catalog.clock_timestamp() then 'expired' else 'cancelled' end
          where status = 'pending' and ((sender_id = u and recipient_id = peer) or (sender_id = peer and recipient_id = u));
      else
        delete from public.hub_connect_blocks where user_id = u and blocked_id = peer;
      end if;

    elsif p_action = 'report' then
      perform public._hub_connect_shape(p_data,array['userId','reason'],array['userId','threadId','reason']);
      peer := public._hub_connect_uuid(p_data,'userId'); txt := public._hub_connect_text(p_data,'reason',2000,true);
      if peer = u or not exists (select 1 from public.hub_profiles where id = peer) then
        raise exception using errcode = 'P0002', message = 'Connect resource not found';
      end if;
      if p_data ? 'threadId' then
        tid := public._hub_connect_uuid(p_data,'threadId');
        -- Reporting remains possible after blocking; both parties must match.
        if not exists (select 1 from public.hub_connect_threads where id = tid
          and user_low = least(u,peer) and user_high = greatest(u,peer)) then
          raise exception using errcode = 'P0002', message = 'Connect resource not found';
        end if;
      end if;
      perform public._hub_connect_rate(u,'report',10,interval '1 day');
      insert into public.hub_connect_reports(reporter_id,user_id,thread_id,reason) values (u,peer,tid,txt);

    elsif p_action = 'introduce' then
      fields := array['listingId','role','scope','date','budget','excerpt','requestKey'];
      perform public._hub_connect_shape(p_data,fields,fields);
      lid := public._hub_connect_uuid(p_data,'listingId'); key := public._hub_connect_uuid(p_data,'requestKey');
      role_text := public._hub_connect_text(p_data,'role',80,true); scope_text := public._hub_connect_text(p_data,'scope',2000,true);
      txt := public._hub_connect_text(p_data,'date',10,true);
      if txt !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception using errcode = '22023', message = 'Date must be YYYY-MM-DD'; end if;
      begin date_value := txt::date;
      exception when datetime_field_overflow or invalid_datetime_format then
        raise exception using errcode = '22023', message = 'Invalid calendar date';
      end;
      budget_value := public._hub_connect_number(p_data,'budget'); excerpt_text := public._hub_connect_excerpt(p_data,'excerpt');
      select * into l from public.hub_connect_listings where id = lid;
      if not found or l.owner_id = u then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
      peer := l.owner_id;
      perform public._hub_connect_pair(u,peer);
      if public._hub_connect_blocked(u,peer) then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
      -- Retry returns history only to its sender, never re-sends an invitation.
      select * into r from public.hub_connect_introductions where sender_id = u and request_key = key;
      if found then
        if r.request_payload <> p_data then raise exception using errcode = '22023', message = 'Request key payload mismatch'; end if;
        return pg_catalog.jsonb_build_object('requestId',r.id);
      end if;
      select * into l from public.hub_connect_listings where id = lid and approved and not hidden
        and (kind <> 'beat' or cleared) and availability <> 'unavailable' for share;
      if not found then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
      perform public._hub_connect_own_excerpt(u,excerpt_text);
      update public.hub_connect_introductions set status = 'expired' where status = 'pending'
        and expires_at <= pg_catalog.clock_timestamp()
        and least(sender_id,recipient_id) = least(u,peer) and greatest(sender_id,recipient_id) = greatest(u,peer);
      if exists (select 1 from public.hub_connect_introductions where status = 'pending'
        and least(sender_id,recipient_id) = least(u,peer) and greatest(sender_id,recipient_id) = greatest(u,peer)) then
        raise exception using errcode = '22023', message = 'An introduction is already pending for this pair';
      end if;
      perform public._hub_connect_rate(u,'introduce',10,interval '1 day');
      insert into public.hub_connect_introductions(listing_id,sender_id,recipient_id,sender_name,recipient_name,
        listing_title,role,scope,date,budget,excerpt,request_key,request_payload)
      values (lid,u,peer,(select display_name from public.hub_profiles where id = u),
        coalesce((select display_name from public.hub_profiles where id = peer),'Member'),l.title,
        role_text,scope_text,date_value,budget_value,excerpt_text,key,p_data) returning id into rid;
      perform public._hub_connect_alert(peer,'introduction:' || rid,'introduction','New introduction',
        'You received a professional introduction.','request',rid);
      return pg_catalog.jsonb_build_object('requestId',rid);

    elsif p_action = 'inbox' then
      perform public._hub_connect_shape(p_data,array[]::text[],array[]::text[]);
      update public.hub_connect_introductions set status = 'expired' where status = 'pending'
        and expires_at <= pg_catalog.clock_timestamp() and u in (sender_id,recipient_id);
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) - array['listing_id','request_key','request_payload']
        order by x.created_at desc,x.id),'[]'::jsonb) into requests
      from (select * from public.hub_connect_introductions where u in (sender_id,recipient_id)
        and not public._hub_connect_blocked(sender_id,recipient_id) order by created_at desc,id limit 300) x;
      select coalesce(pg_catalog.jsonb_agg(public._hub_connect_summary(x.id,u) order by x.updated_at desc,x.id),'[]'::jsonb)
        into threads from (select * from public.hub_connect_threads where u in (user_low,user_high)
          and not public._hub_connect_blocked(user_low,user_high) order by updated_at desc,id limit 300) x;
      select pg_catalog.count(*) into n from public.hub_connect_messages msg join public.hub_connect_threads q on q.id = msg.thread_id
        where u in (q.user_low,q.user_high) and msg.sender_id <> u and msg.read_at is null
          and not public._hub_connect_blocked(q.user_low,q.user_high);
      return pg_catalog.jsonb_build_object('requests',requests,'threads',threads,'unread',n);

    elsif p_action = 'respond' then
      perform public._hub_connect_shape(p_data,array['requestId','decision'],array['requestId','decision']);
      rid := public._hub_connect_uuid(p_data,'requestId'); k := public._hub_connect_text(p_data,'decision',7,true);
      if k not in ('accept','decline','cancel') then raise exception using errcode = '22023', message = 'Invalid decision'; end if;
      select * into r from public.hub_connect_introductions where id = rid and u in (sender_id,recipient_id);
      if not found then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
      peer := case when r.sender_id = u then r.recipient_id else r.sender_id end;
      perform public._hub_connect_pair(u,peer);
      if public._hub_connect_blocked(u,peer) then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
      select * into r from public.hub_connect_introductions where id = rid for update;
      if (k = 'cancel' and u <> r.sender_id) or (k <> 'cancel' and u <> r.recipient_id) then
        raise exception using errcode = '42501', message = 'Only the appropriate introduction participant may respond';
      end if;
      if r.status = 'pending' and r.expires_at <= pg_catalog.clock_timestamp() then
        update public.hub_connect_introductions set status = 'expired' where id = rid;
        r.status := 'expired';
      end if;
      -- Expiry is committed, not undone by raising an exception. No thread opens.
      if r.status = 'expired' then return pg_catalog.jsonb_build_object('threadId',null,'status','expired'); end if;
      if r.status <> 'pending' then
        if (r.status = 'accepted' and k = 'accept') or (r.status = 'declined' and k = 'decline')
          or (r.status = 'cancelled' and k = 'cancel') then
          return pg_catalog.jsonb_build_object('threadId',r.thread_id,'status',r.status);
        end if;
        raise exception using errcode = '22023', message = 'Introduction is already resolved';
      end if;
      if k = 'accept' then
        insert into public.hub_connect_threads(user_low,user_high) values (least(u,peer),greatest(u,peer))
          on conflict (user_low,user_high) do update set updated_at = pg_catalog.clock_timestamp() returning id into tid;
      end if;
      r.status := case k when 'accept' then 'accepted' when 'decline' then 'declined' else 'cancelled' end;
      update public.hub_connect_introductions set status = r.status,thread_id = tid where id = rid;
      perform public._hub_connect_alert(peer,'response:' || rid,'introduction_response','Introduction response',
        'An introduction has a response.',case when tid is null then 'request' else 'thread' end,coalesce(tid,rid));
      return pg_catalog.jsonb_build_object('threadId',tid,'status',r.status);

    elsif p_action in ('thread','send','read','mute') then
      fields := case p_action when 'send' then array['threadId','body','attachment','requestKey']
        when 'mute' then array['threadId','muted'] when 'read' then array['threadId','messageIds'] else array['threadId'] end;
      perform public._hub_connect_shape(p_data,fields,fields);
      tid := public._hub_connect_uuid(p_data,'threadId');
      select * into t from public.hub_connect_threads where id = tid and u in (user_low,user_high);
      if not found then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
      peer := case when t.user_low = u then t.user_high else t.user_low end;
      perform public._hub_connect_pair(u,peer);
      -- Re-read actual membership after the lock, including privileged revocation.
      select * into t from public.hub_connect_threads where id = tid and u in (user_low,user_high) for share;
      if not found or public._hub_connect_blocked(t.user_low,t.user_high) then
        raise exception using errcode = 'P0002', message = 'Connect resource not found';
      end if;
      if peer <> (case when t.user_low = u then t.user_high else t.user_low end) then
        raise exception using errcode = '40001', message = 'Thread membership changed; retry';
      end if;
      if p_action = 'thread' then
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(x) order by x.created_at,x.id),'[]'::jsonb)
          into items from (select * from public.hub_connect_messages where thread_id = tid
            order by created_at desc,id desc limit 300) x;
        return pg_catalog.jsonb_build_object('thread',public._hub_connect_summary(tid,u),'messages',items);
      elsif p_action = 'send' then
        body_text := public._hub_connect_text(p_data,'body',4000,true);
        excerpt_text := public._hub_connect_excerpt(p_data,'attachment'); key := public._hub_connect_uuid(p_data,'requestKey');
        select * into m from public.hub_connect_messages where sender_id = u and request_key = key;
        if found then
          if m.thread_id <> tid or m.body <> body_text or m.attachment is distinct from excerpt_text then
            raise exception using errcode = '22023', message = 'Request key payload mismatch';
          end if;
          return pg_catalog.jsonb_build_object('messageId',m.id);
        end if;
        perform public._hub_connect_own_excerpt(u,excerpt_text);
        perform public._hub_connect_rate(u,'send',30,interval '1 minute');
        insert into public.hub_connect_messages(thread_id,sender_id,body,attachment,request_key)
          values (tid,u,body_text,excerpt_text,key) returning id into mid;
        update public.hub_connect_threads set updated_at = pg_catalog.clock_timestamp() where id = tid;
        perform public._hub_connect_alert(peer,'message:' || mid,'message','New message',
          'You received a message.','thread',tid);
        return pg_catalog.jsonb_build_object('messageId',mid);
      elsif p_action = 'read' then
        if pg_catalog.jsonb_typeof(p_data -> 'messageIds') is distinct from 'array' then
          raise exception using errcode = '22023', message = 'messageIds must be a nonempty UUID array';
        end if;
        if pg_catalog.jsonb_array_length(p_data -> 'messageIds') not between 1 and 300 then
          raise exception using errcode = '22023', message = 'messageIds must contain 1 to 300 unique UUIDs';
        end if;
        select pg_catalog.array_agg(public._hub_connect_uuid(pg_catalog.jsonb_build_object('id',x.value),'id'))
          into message_ids from pg_catalog.jsonb_array_elements(p_data -> 'messageIds') x;
        if (select pg_catalog.count(distinct x.id) from pg_catalog.unnest(message_ids) x(id))
          <> pg_catalog.cardinality(message_ids) then
          raise exception using errcode = '22023', message = 'messageIds must contain unique UUIDs';
        end if;
        update public.hub_connect_messages set read_at = pg_catalog.clock_timestamp()
          where thread_id = tid and id = any(message_ids) and sender_id <> u and read_at is null;
      else
        flag := public._hub_connect_bool(p_data,'muted');
        insert into public.hub_connect_thread_preferences(thread_id,user_id,muted) values (tid,u,flag)
          on conflict (thread_id,user_id) do update set muted = excluded.muted;
      end if;

    elsif p_action = 'alerts' then
      perform public._hub_connect_shape(p_data,array[]::text[],array[]::text[]);
      select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',x.id,'kind',x.kind,'title',x.title,
        'body',x.body,'created_at',x.created_at,'read_at',x.read_at) order by x.created_at desc,x.id),'[]'::jsonb)
        into items from (select * from public.hub_connect_alerts where recipient_id = u
          and public._hub_connect_target(target_kind,target_id,u) order by created_at desc,id limit 300) x;
      select pg_catalog.count(*) into n from public.hub_connect_alerts where recipient_id = u and read_at is null
        and public._hub_connect_target(target_kind,target_id,u);
      return pg_catalog.jsonb_build_object('alerts',items,'emailOptIn',
        (select email_opt_in from public.hub_connect_state where user_id = u),'unread',n);

    elsif p_action = 'alertRead' then
      perform public._hub_connect_shape(p_data,array['alertId'],array['alertId']);
      if p_data -> 'alertId' <> 'null'::jsonb then rid := public._hub_connect_uuid(p_data,'alertId'); end if;
      update public.hub_connect_alerts set read_at = pg_catalog.clock_timestamp()
        where recipient_id = u and read_at is null and (rid is null or id = rid);

    elsif p_action = 'emailPreference' then
      perform public._hub_connect_shape(p_data,array['enabled'],array['enabled']);
      flag := public._hub_connect_bool(p_data,'enabled');
      update public.hub_connect_state set email_opt_in = flag where user_id = u;

    elsif p_action = 'openAlert' then
      perform public._hub_connect_shape(p_data,array['alertId'],array['alertId']);
      rid := public._hub_connect_uuid(p_data,'alertId');
      select * into a from public.hub_connect_alerts where id = rid and recipient_id = u;
      if not found then raise exception using errcode = 'P0002', message = 'Connect resource not found'; end if;
      if a.target_kind = 'project' then
        if pg_catalog.to_regclass('public.hub_review_projects') is null then
          raise exception using errcode = 'P0002', message = 'Connect resource not found';
        end if;
        -- Same lock as review member revocation, before membership recheck.
        execute 'update public.hub_review_projects set decision_revision=decision_revision where id=$1' using a.target_id;
      elsif a.target_kind = 'request' then
        select case when sender_id = u then recipient_id else sender_id end into peer
          from public.hub_connect_introductions where id = a.target_id and u in (sender_id,recipient_id);
        if peer is not null then perform public._hub_connect_pair(u,peer); end if;
      else
        select case when user_low = u then user_high else user_low end into peer
          from public.hub_connect_threads where id = a.target_id and u in (user_low,user_high);
        if peer is not null then perform public._hub_connect_pair(u,peer); end if;
      end if;
      if not public._hub_connect_target(a.target_kind,a.target_id,u) then
        raise exception using errcode = 'P0002', message = 'Connect resource not found';
      end if;
      update public.hub_connect_alerts set read_at = coalesce(read_at,pg_catalog.clock_timestamp()) where id = rid;
      return pg_catalog.jsonb_build_object('href',case a.target_kind
        when 'project' then '/projects/' || a.target_id
        when 'request' then '/messages?request=' || a.target_id
        else '/messages?thread=' || a.target_id end);
    end if;
    return '{}'::jsonb;
  exception
    when sqlstate '22023' or sqlstate 'P0002' or sqlstate '42501'
      or sqlstate '40001' or sqlstate '54000' then
      return pg_catalog.jsonb_build_object('_connect_error',pg_catalog.jsonb_build_object('code',sqlstate));
  end;
end;
$$;

-- Review events never copy comment bodies, project names, member emails, Storage
-- locators or version summaries into alerts. The destination is private metadata.
create function public._hub_connect_review_event() returns trigger
language plpgsql volatile security definer set search_path = '' as $$
declare j jsonb := pg_catalog.to_jsonb(new); old_j jsonb; project uuid; actor uuid; recipient uuid;
  parent_author uuid; event text; event_kind text; message text;
begin
  project := (j ->> 'project_id')::uuid;
  if tg_table_name = 'hub_review_members' then
    recipient := (j ->> 'user_id')::uuid;
    if tg_op = 'INSERT' then
      if j ->> 'role' = 'owner' then return new; end if;
      event_kind := 'review_invitation'; message := 'You were invited to a review project.';
    else
      old_j := pg_catalog.to_jsonb(old);
      if j ->> 'role' is not distinct from old_j ->> 'role' then return new; end if;
      event_kind := 'review_assignment'; message := 'Your review assignment changed.';
    end if;
    -- Include transaction ID: repeated trigger execution dedups, while a later
    -- genuine re-invitation/role change remains a new event.
    event := event_kind || ':' || project || ':' || recipient || ':' || pg_catalog.pg_current_xact_id()::text;
    perform public._hub_connect_alert(recipient,event,event_kind,'Review update',message,'project',project);
  elsif tg_table_name = 'hub_review_comments' then
    actor := (j ->> 'author_id')::uuid;
    if j ->> 'parent_id' is not null then
      execute 'select author_id from public.hub_review_comments where id=$1 and project_id=$2'
        into parent_author using (j ->> 'parent_id')::uuid,project;
    end if;
    event := 'review_comment:' || (j ->> 'id');
    -- UNION canonical UUID values, not token strings: repeated/case-varied
    -- mentions and an explicitly mentioned parent author produce one recipient.
    for recipient in
      select candidate.user_id from (
        select parent_author as user_id
        union
        select (hit.parts)[1]::uuid from pg_catalog.regexp_matches(coalesce(j ->> 'body',''),
          '@\[([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]', 'gi') hit(parts)
      ) candidate
      where candidate.user_id is not null and candidate.user_id <> actor
        and public._hub_connect_target('project',project,candidate.user_id)
        and not public._hub_connect_blocked(actor,candidate.user_id)
      order by candidate.user_id
    loop
      if recipient = parent_author then
        perform public._hub_connect_alert(recipient,event,'review_reply','Review response',
          'A review comment received a response.','project',project);
      else
        perform public._hub_connect_alert(recipient,event,'review_mention','Review mention',
          'You were mentioned in a review comment.','project',project);
      end if;
    end loop;
  else
    if tg_table_name = 'hub_review_versions' then
      actor := (j ->> 'created_by')::uuid; event_kind := 'review_delivery'; message := 'A review version was delivered.';
    else
      actor := (j ->> 'actor_id')::uuid; event_kind := 'review_decision'; message := 'A review decision was recorded.';
    end if;
    for recipient in execute 'select user_id from public.hub_review_members where project_id=$1 and user_id<>$2'
      using project,actor loop
      perform public._hub_connect_alert(recipient,event_kind || ':' || (j ->> 'id'),event_kind,
        'Review update',message,'project',project);
    end loop;
  end if;
  return new;
end;
$$;

-- Optional triggers install only on recognized, compatible existing tables.
-- An absent review workspace is fine; an incompatible existing one is refused
-- rather than creating a trigger that would later break review writes.
do $review_triggers$
declare tab text; problem text;
begin
  if pg_catalog.to_regclass('public.hub_review_members') is null
    or pg_catalog.to_regclass('public.hub_review_projects') is null then
    raise notice 'Review workspace absent: Connect review alerts not installed';
    return;
  end if;
  select pg_catalog.string_agg(e.tab || '.' || e.col, ', ') into problem
  from (values ('hub_review_projects','id','uuid'), ('hub_review_projects','decision_revision','integer'),
    ('hub_review_members','project_id','uuid'), ('hub_review_members','user_id','uuid'),('hub_review_members','role','text'),
    ('hub_review_comments','id','uuid'), ('hub_review_comments','project_id','uuid'),
    ('hub_review_comments','parent_id','uuid'), ('hub_review_comments','author_id','uuid'), ('hub_review_comments','body','text'),
    ('hub_review_versions','id','uuid'), ('hub_review_versions','project_id','uuid'), ('hub_review_versions','created_by','uuid'),
    ('hub_review_decisions','id','uuid'), ('hub_review_decisions','project_id','uuid'), ('hub_review_decisions','actor_id','uuid')) e(tab,col,typ)
  left join pg_catalog.pg_attribute a on a.attrelid = pg_catalog.to_regclass('public.' || e.tab)
    and a.attname = e.col and a.attnum > 0 and not a.attisdropped
  where pg_catalog.to_regclass('public.' || e.tab) is not null and (a.attnum is null or a.atttypid <> pg_catalog.to_regtype(e.typ));
  if problem is not null then raise exception 'Incompatible optional review alert prerequisites: %',problem; end if;
  foreach tab in array array['hub_review_projects','hub_review_members','hub_review_comments','hub_review_versions','hub_review_decisions'] loop
    if pg_catalog.to_regclass('public.' || tab) is not null then
      if not exists (select 1 from pg_catalog.pg_class where oid = pg_catalog.to_regclass('public.' || tab) and relkind in ('r','p'))
        or not pg_catalog.has_table_privilege(current_user,'public.' || tab,'SELECT') then
        raise exception 'Optional review prerequisite must be a readable table: %',tab;
      end if;
    end if;
  end loop;
  if not pg_catalog.has_table_privilege(current_user,'public.hub_review_projects','UPDATE') then
    raise exception 'Connect administrator needs UPDATE on review projects for membership locking';
  end if;
  foreach tab in array array['hub_review_members','hub_review_comments','hub_review_versions','hub_review_decisions'] loop
    if pg_catalog.to_regclass('public.' || tab) is not null then
      if not pg_catalog.has_table_privilege(current_user,'public.' || tab,'TRIGGER') then
        raise exception 'Connect administrator needs TRIGGER on %',tab;
      end if;
      execute pg_catalog.format('create trigger %I after insert%s on public.%I for each row execute function public._hub_connect_review_event()',
        'hub_connect_alert_' || tab,case when tab = 'hub_review_members' then ' or update of role' else '' end,tab);
    end if;
  end loop;
end;
$review_triggers$;

-- No SELECT policies/grants: all data leaves through the authorized RPC, never
-- table endpoints. Explicit revokes override permissive Supabase default ACLs.
do $acl$
declare obj record;
begin
  for obj in select c.relname from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and pg_catalog.starts_with(c.relname,'hub_connect_') loop
    execute pg_catalog.format('alter table public.%I enable row level security',obj.relname);
    execute pg_catalog.format('revoke all on table public.%I from public, anon, authenticated',obj.relname);
    if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
      execute pg_catalog.format('revoke all on table public.%I from service_role',obj.relname);
    end if;
  end loop;
  for obj in select p.oid::regprocedure as signature from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname = 'hub_connect' or pg_catalog.starts_with(p.proname,'_hub_connect_')) loop
    execute pg_catalog.format('revoke all on function %s from public, anon, authenticated',obj.signature);
    if exists (select 1 from pg_catalog.pg_roles where rolname = 'service_role') then
      execute pg_catalog.format('revoke all on function %s from service_role',obj.signature);
    end if;
  end loop;
end;
$acl$;
grant execute on function public.hub_connect(text,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
