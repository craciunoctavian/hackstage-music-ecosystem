-- Explicit ONE-TIME, additive setup for the Hackstage Studio plugin connection.
-- Run AFTER setup-auth.sql, setup-media.sql and setup-review.sql, as the same
-- trusted database administrator (normally postgres, with BYPASSRLS):
--   psql -X -v ON_ERROR_STOP=1 -f prisma/setup-plugin.sql
-- or `npm run db:plugin:setup`. A failure rolls everything back.
--
-- What it adds
--   * Device pairing: the plugin shows a one-time code; the signed-in project
--     OWNER approves it for one project. The plugin then holds a revocable,
--     90-day device credential scoped to that project. Only SHA-256 hashes of
--     codes, poll secrets and credentials are stored.
--   * Bundle uploads: one upload = one new review version. It carries exactly
--     one mix WAV, up to 32 stem WAVs and up to 16 chain presets (JSON). Audio
--     goes to the PRIVATE hub-plugin-uploads bucket through short-lived signed
--     upload URLs issued by the server; presets are stored as validated JSON in
--     the database, never in an audio bucket.
--   * Version assets: stems and presets attached to that exact version.
--   * Recommendations: project owners, editors and reviewers (e.g. an engineer
--     the artist invited) send a chain preset with a note for a version. The
--     owner sees it in the plugin, auditions it, then applies or declines it.
--
-- Security model (same as the review workspace)
--   * Every new table has RLS and NO grants to anon/authenticated/service_role.
--   * Device-credential RPCs are executable by service_role ONLY. The web
--     backend hashes the raw credential and calls them with the server-only
--     key. Browsers can never call them.
--   * Account-side RPCs (inspect/approve a code, list/revoke devices, read
--     assets, recommend) run as the caller's JWT and use auth.uid().
--   * hub_review_media is replaced so playback signs the exact linked object in
--     the bucket it actually lives in. Its result gains a "bucket" key.
--   * Stem playback links are available to owner/editor/reviewer members, not
--     listeners. Uploading stems into a project is the owner's grant to that
--     project's editors and reviewers.
--
-- Limits: WAV only; 200 MiB per file (Supabase also applies its own global
-- upload limit, 50 MB on the Free plan); 4 GiB per owner per rolling 24 hours;
-- 5 unfinished uploads per device; 100 pending pairings globally.

begin;
set local search_path = '';
set local lock_timeout = '10s';
select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hackstage:setup-plugin', 0));

do $preflight$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'Run plugin setup as a trusted database administrator with BYPASSRLS (normally postgres)';
  end if;
  if (select pg_catalog.count(*) from pg_catalog.pg_roles where rolname in ('anon', 'authenticated', 'service_role')) <> 3 then
    raise exception 'Plugin setup requires the Supabase anon, authenticated and service_role roles';
  end if;
  if pg_catalog.to_regclass('public.hub_review_versions') is null
     or pg_catalog.to_regprocedure('public._hub_review_role(uuid)') is null
     or pg_catalog.to_regprocedure('public.hub_review_media(uuid)') is null then
    raise exception 'Plugin setup requires the review workspace. Run prisma/setup-review.sql first';
  end if;
  if pg_catalog.to_regclass('public.hub_plugin_devices') is not null then
    raise exception 'Plugin setup was already applied. Inspect the existing hub_plugin_* objects; do not drop them to re-run';
  end if;
end;
$preflight$;

-- Storage --------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hub-plugin-uploads', 'hub-plugin-uploads', false, 209715200,
        array['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
-- Deliberately NO storage.objects policies for this bucket: only the server
-- (service key) signs uploads and playback for exact, RPC-authorized objects.

-- Tables ---------------------------------------------------------------------
create table public.hub_plugin_pairings (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  poll_hash text not null unique check (poll_hash ~ '^[0-9a-f]{64}$'),
  device_name text not null check (pg_catalog.char_length(device_name) between 1 and 80 and device_name ~ '[^[:space:]]'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  approved_by uuid references auth.users(id),
  project_id uuid references public.hub_review_projects(id),
  approved_at timestamptz,
  claimed_at timestamptz,
  check ((approved_by is null) = (approved_at is null) and (approved_by is null) = (project_id is null)),
  check (claimed_at is null or approved_at is not null)
);
create index hub_plugin_pairings_pending on public.hub_plugin_pairings(expires_at) where claimed_at is null;

create table public.hub_plugin_devices (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  pairing_id uuid not null unique references public.hub_plugin_pairings(id),
  owner_id uuid not null references auth.users(id),
  project_id uuid not null references public.hub_review_projects(id),
  name text not null check (pg_catalog.char_length(name) between 1 and 80),
  scope text not null default 'project:studio' check (scope = 'project:studio'),
  credential_hash text unique check (credential_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz
);
create index hub_plugin_devices_owner on public.hub_plugin_devices(owner_id, created_at);
create index hub_plugin_devices_project on public.hub_plugin_devices(project_id);

create table public.hub_plugin_upload_intents (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  device_id uuid not null references public.hub_plugin_devices(id),
  owner_id uuid not null references auth.users(id),
  project_id uuid not null references public.hub_review_projects(id),
  request_key text not null check (request_key ~ '^[A-Za-z0-9._:-]{1,100}$'),
  manifest jsonb not null,
  files jsonb not null,
  parent_version_id uuid,
  bytes bigint not null check (bytes > 0),
  created_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null,
  granted_at timestamptz,
  version_request_key uuid not null default pg_catalog.gen_random_uuid(),
  version_id uuid references public.hub_review_versions(id),
  result jsonb,
  completed_at timestamptz,
  abandoned_at timestamptz,
  unique (device_id, request_key)
);
create index hub_plugin_intents_owner_recent on public.hub_plugin_upload_intents(owner_id, created_at);
create index hub_plugin_intents_cleanup on public.hub_plugin_upload_intents(expires_at) where completed_at is null and abandoned_at is null;
create index hub_plugin_intents_device on public.hub_plugin_upload_intents(device_id);
create index hub_plugin_intents_project on public.hub_plugin_upload_intents(project_id);
create index hub_plugin_intents_version on public.hub_plugin_upload_intents(version_id);

create table public.hub_review_assets (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  project_id uuid not null references public.hub_review_projects(id),
  version_id uuid not null,
  kind text not null check (kind in ('stem', 'preset')),
  name text not null check (pg_catalog.char_length(name) between 1 and 120),
  label text check (pg_catalog.char_length(label) between 1 and 60),
  position integer not null check (position >= 0),
  -- Storage locator: deliberately NOT exposed to clients.
  storage_object_id uuid references storage.objects(id),
  storage_owner_id uuid references auth.users(id),
  file text check (file ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.wav$'),
  bytes bigint check (bytes > 0),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  duration_ms integer check (duration_ms between 1 and 2147483000),
  preset jsonb,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  foreign key (project_id, version_id) references public.hub_review_versions(project_id, id),
  unique (version_id, kind, position),
  check ((kind = 'stem') = (file is not null and storage_object_id is not null and storage_owner_id is not null and bytes is not null and sha256 is not null)),
  check ((kind = 'preset') = (preset is not null))
);
create index hub_review_assets_version on public.hub_review_assets(project_id, version_id);
create index hub_review_assets_object on public.hub_review_assets(storage_object_id);
create index hub_review_assets_owner on public.hub_review_assets(storage_owner_id);
create index hub_review_assets_creator on public.hub_review_assets(created_by);

create table public.hub_review_recommendations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  project_id uuid not null references public.hub_review_projects(id),
  version_id uuid not null,
  author_id uuid not null references auth.users(id),
  title text not null check (pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 120 and title ~ '[^[:space:]]'),
  note text not null default '' check (pg_catalog.char_length(note) <= 4000),
  preset jsonb not null,
  status text not null default 'proposed' check (status in ('proposed', 'auditioned', 'applied', 'declined')),
  status_by uuid references auth.users(id),
  status_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  foreign key (project_id, version_id) references public.hub_review_versions(project_id, id)
);
create index hub_review_recommendations_project on public.hub_review_recommendations(project_id, created_at);
create index hub_review_recommendations_version on public.hub_review_recommendations(project_id, version_id);
create index hub_review_recommendations_author on public.hub_review_recommendations(author_id);
create index hub_review_recommendations_status_by on public.hub_review_recommendations(status_by);

-- Assets are immutable history, like versions.
create trigger hub_review_assets_immutable before update or delete on public.hub_review_assets
  for each row execute function public._hub_review_immutable();

-- Recommendations: only status fields may change.
create function public._hub_review_recommendation_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception using errcode = '42501', message = 'Recommendation history is immutable';
  end if;
  if (pg_catalog.to_jsonb(new) - 'status' - 'status_by' - 'status_at')
     is distinct from (pg_catalog.to_jsonb(old) - 'status' - 'status_by' - 'status_at') then
    raise exception using errcode = '42501', message = 'Only the recommendation status can change';
  end if;
  return new;
end;
$$;
create trigger hub_review_recommendation_guard before update or delete on public.hub_review_recommendations
  for each row execute function public._hub_review_recommendation_guard();

alter table public.hub_plugin_pairings enable row level security;
alter table public.hub_plugin_devices enable row level security;
alter table public.hub_plugin_upload_intents enable row level security;
alter table public.hub_review_assets enable row level security;
alter table public.hub_review_recommendations enable row level security;
revoke all on public.hub_plugin_pairings, public.hub_plugin_devices, public.hub_plugin_upload_intents,
  public.hub_review_assets, public.hub_review_recommendations from public, anon, authenticated, service_role;

-- Internal helpers -------------------------------------------------------------
create function public._hub_plugin_hex(p_value text) returns boolean
language sql immutable security definer set search_path = '' as $$
  select p_value is not null and p_value ~ '^[0-9a-f]{64}$'
$$;

create function public._hub_plugin_verified(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and exists (select 1 from auth.users u
    where u.id = p_user and u.email_confirmed_at is not null and u.deleted_at is null)
$$;

-- A preset must look like a Hackstage Studio preset (schema 1, a chain array).
-- The plugin validates values; the platform validates shape and size.
create function public._hub_plugin_valid_preset(p_preset jsonb) returns boolean
language plpgsql immutable security definer set search_path = '' as $$
declare v_entry jsonb;
begin
  if p_preset is null or pg_catalog.jsonb_typeof(p_preset) <> 'object'
     or pg_catalog.octet_length(p_preset::text) > 65536
     or p_preset -> 'schema' is distinct from '1'::jsonb
     or pg_catalog.jsonb_typeof(p_preset -> 'chain') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_preset -> 'chain') > 32 then
    return false;
  end if;
  for v_entry in select value from pg_catalog.jsonb_array_elements(p_preset -> 'chain') loop
    if pg_catalog.jsonb_typeof(v_entry) <> 'object'
       or pg_catalog.jsonb_typeof(v_entry -> 'module') is distinct from 'string'
       or (v_entry ->> 'module') !~ '^[a-z0-9.]{1,40}$'
       or (v_entry ? 'params' and pg_catalog.jsonb_typeof(v_entry -> 'params') <> 'object') then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

-- Resolves, locks and re-validates a device credential. 28000 = not a usable credential.
create function public._hub_plugin_device(p_credential_hash text) returns public.hub_plugin_devices
language plpgsql volatile security definer set search_path = '' as $$
declare v_device public.hub_plugin_devices%rowtype;
begin
  if not public._hub_plugin_hex(p_credential_hash) then
    raise exception using errcode = '28000', message = 'Device credential is not valid';
  end if;
  select d.* into v_device from public.hub_plugin_devices d where d.credential_hash = p_credential_hash for update;
  if not found or v_device.revoked_at is not null or v_device.expires_at <= pg_catalog.clock_timestamp()
     or not public._hub_plugin_verified(v_device.owner_id) then
    raise exception using errcode = '28000', message = 'Device credential is not valid';
  end if;
  -- Ownership is rechecked on every use; a transferred project disables the device.
  if not exists (select 1 from public.hub_review_projects p where p.id = v_device.project_id and p.owner_id = v_device.owner_id) then
    raise exception using errcode = 'P0002', message = 'Plugin resource not found';
  end if;
  update public.hub_plugin_devices set last_used_at = pg_catalog.clock_timestamp() where id = v_device.id;
  return v_device;
end;
$$;

create function public._hub_plugin_descriptor(p_intent public.hub_plugin_upload_intents) returns jsonb
language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'uploadId', p_intent.id, 'ownerId', p_intent.owner_id, 'projectId', p_intent.project_id,
    'parentVersionId', p_intent.parent_version_id, 'versionId', p_intent.version_id,
    'expiresAt', p_intent.expires_at,
    'files', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', f ->> 'id', 'kind', f ->> 'kind', 'name', f ->> 'name', 'file', f ->> 'file',
        'bytes', (f ->> 'bytes')::bigint) order by (f ->> 'position')::integer), '[]'::jsonb)
      from pg_catalog.jsonb_array_elements(p_intent.files) f))
$$;

-- Device-credential RPCs (service_role only) ----------------------------------
create function public.hub_plugin_pair_start(p_code_hash text, p_poll_hash text, p_name text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid; v_expires timestamptz := pg_catalog.clock_timestamp() + interval '10 minutes'; v_name text;
begin
  v_name := pg_catalog.btrim(p_name);
  if not public._hub_plugin_hex(p_code_hash) or not public._hub_plugin_hex(p_poll_hash) or p_code_hash = p_poll_hash
     or v_name is null or pg_catalog.char_length(v_name) not between 1 and 80 or v_name !~ '[^[:space:]]'
     or v_name ~ '[[:cntrl:]]' then
    raise exception using errcode = '22023', message = 'Invalid pairing request';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hackstage:plugin-pairing', 0));
  if (select pg_catalog.count(*) from public.hub_plugin_pairings p
      where p.claimed_at is null and p.expires_at > pg_catalog.clock_timestamp()) >= 100 then
    raise exception using errcode = '54000', message = 'Too many pending pairings. Try again in a few minutes';
  end if;
  begin
    insert into public.hub_plugin_pairings(code_hash, poll_hash, device_name, expires_at)
    values (p_code_hash, p_poll_hash, v_name, v_expires) returning id into v_id;
  exception when unique_violation then
    raise exception using errcode = '40001', message = 'Pairing code already used';
  end;
  return pg_catalog.jsonb_build_object('pairingId', v_id, 'expiresAt', v_expires);
end;
$$;

create function public.hub_plugin_pair_claim(p_poll_hash text, p_credential_hash text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_pair public.hub_plugin_pairings%rowtype; v_device public.hub_plugin_devices%rowtype; v_title text;
begin
  if not public._hub_plugin_hex(p_poll_hash) or not public._hub_plugin_hex(p_credential_hash) or p_poll_hash = p_credential_hash then
    raise exception using errcode = '22023', message = 'Invalid pairing poll';
  end if;
  select p.* into v_pair from public.hub_plugin_pairings p where p.poll_hash = p_poll_hash for update;
  if not found then raise exception using errcode = 'P0002', message = 'Pairing not found'; end if;
  if v_pair.claimed_at is not null then
    raise exception using errcode = '40001', message = 'Pairing already claimed';
  end if;
  if v_pair.approved_at is null then
    if v_pair.expires_at <= pg_catalog.clock_timestamp() then
      raise exception using errcode = '55000', message = 'Pairing code expired';
    end if;
    return pg_catalog.jsonb_build_object('status', 'pending', 'expiresAt', v_pair.expires_at);
  end if;
  select d.* into v_device from public.hub_plugin_devices d where d.pairing_id = v_pair.id for update;
  if not found or v_device.revoked_at is not null then
    raise exception using errcode = 'P0002', message = 'Pairing not found';
  end if;
  begin
    update public.hub_plugin_devices set credential_hash = p_credential_hash where id = v_device.id;
  exception when unique_violation then
    raise exception using errcode = '40001', message = 'Credential collision';
  end;
  update public.hub_plugin_pairings set claimed_at = pg_catalog.clock_timestamp() where id = v_pair.id;
  select p.title into v_title from public.hub_review_projects p where p.id = v_device.project_id;
  return pg_catalog.jsonb_build_object('status', 'approved', 'deviceId', v_device.id, 'deviceName', v_device.name,
    'projectId', v_device.project_id, 'projectTitle', v_title, 'scope', v_device.scope, 'expiresAt', v_device.expires_at);
end;
$$;

create function public.hub_plugin_session(p_credential_hash text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_device public.hub_plugin_devices%rowtype; result jsonb;
begin
  v_device := public._hub_plugin_device(p_credential_hash);
  select pg_catalog.jsonb_build_object(
    'deviceId', v_device.id, 'deviceName', v_device.name, 'scope', v_device.scope, 'expiresAt', v_device.expires_at,
    'project', pg_catalog.jsonb_build_object('id', p.id, 'title', p.title, 'latestVersionId', p.latest_version_id,
      'latestVersionNo', (select v.version_no from public.hub_review_versions v where v.id = p.latest_version_id)),
    'owner', pg_catalog.jsonb_build_object('id', v_device.owner_id,
      'displayName', coalesce((select n.display_name from public.hub_profiles n where n.id = v_device.owner_id), 'Owner')))
  into result from public.hub_review_projects p where p.id = v_device.project_id;
  return result;
end;
$$;

create function public.hub_plugin_prepare(p_credential_hash text, p_manifest jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_device public.hub_plugin_devices%rowtype; v_old public.hub_plugin_upload_intents%rowtype;
  v_new public.hub_plugin_upload_intents%rowtype; v_file jsonb; v_preset jsonb; v_files jsonb := '[]'::jsonb;
  v_mixes integer := 0; v_stems integer := 0; v_total bigint := 0; v_bytes bigint; v_id uuid; v_pos integer := 0;
  v_latest uuid; v_parent uuid; v_key text; v_recent bigint;
begin
  v_device := public._hub_plugin_device(p_credential_hash);

  -- Strict shape validation: exact keys and JSON types, JSON null included.
  if p_manifest is null or pg_catalog.jsonb_typeof(p_manifest) <> 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_manifest) k
                where k not in ('schema','requestKey','projectId','parentVersionId','summary','files','presets'))
     or not (p_manifest ?& array['schema','requestKey','projectId','parentVersionId','files'])
     or p_manifest -> 'schema' is distinct from '1'::jsonb
     or pg_catalog.jsonb_typeof(p_manifest -> 'requestKey') is distinct from 'string'
     or (p_manifest ->> 'requestKey') !~ '^[A-Za-z0-9._:-]{1,100}$'
     or pg_catalog.jsonb_typeof(p_manifest -> 'projectId') is distinct from 'string'
     or (p_manifest ->> 'projectId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or pg_catalog.jsonb_typeof(p_manifest -> 'parentVersionId') not in ('null', 'string')
     or (pg_catalog.jsonb_typeof(p_manifest -> 'parentVersionId') = 'string'
         and (p_manifest ->> 'parentVersionId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
     or (p_manifest ? 'summary' and (pg_catalog.jsonb_typeof(p_manifest -> 'summary') <> 'string'
         or pg_catalog.char_length(p_manifest ->> 'summary') > 1000))
     or pg_catalog.jsonb_typeof(p_manifest -> 'files') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_manifest -> 'files') not between 1 and 33
     or (p_manifest ? 'presets' and (pg_catalog.jsonb_typeof(p_manifest -> 'presets') <> 'array'
         or pg_catalog.jsonb_array_length(p_manifest -> 'presets') > 16)) then
    raise exception using errcode = '22023', message = 'Invalid upload manifest';
  end if;

  for v_file in select value from pg_catalog.jsonb_array_elements(p_manifest -> 'files') loop
    if pg_catalog.jsonb_typeof(v_file) <> 'object'
       or exists (select 1 from pg_catalog.jsonb_object_keys(v_file) k where k not in ('kind','name','bytes','sha256','label'))
       or not (v_file ?& array['kind','name','bytes','sha256'])
       or pg_catalog.jsonb_typeof(v_file -> 'kind') <> 'string' or (v_file ->> 'kind') not in ('mix', 'stem')
       or pg_catalog.jsonb_typeof(v_file -> 'name') <> 'string'
       or (v_file ->> 'name') !~* '^[^/\\[:cntrl:]]{1,116}\.wav$' or (v_file ->> 'name') ~ '^\.'
       or pg_catalog.jsonb_typeof(v_file -> 'bytes') <> 'number' or (v_file ->> 'bytes') !~ '^[0-9]{1,12}$'
       or pg_catalog.jsonb_typeof(v_file -> 'sha256') <> 'string' or not public._hub_plugin_hex(v_file ->> 'sha256')
       or (v_file ? 'label' and (pg_catalog.jsonb_typeof(v_file -> 'label') <> 'string'
           or pg_catalog.char_length(v_file ->> 'label') not between 1 and 60)) then
      raise exception using errcode = '22023', message = 'Invalid upload manifest';
    end if;
    v_bytes := (v_file ->> 'bytes')::bigint;
    if v_bytes < 44 or v_bytes > 209715200 then
      raise exception using errcode = '22023', message = 'Invalid upload manifest';
    end if;
    if v_file ->> 'kind' = 'mix' then v_mixes := v_mixes + 1; else v_stems := v_stems + 1; end if;
    v_total := v_total + v_bytes;
  end loop;
  if v_mixes <> 1 or v_stems > 32 then
    raise exception using errcode = '22023', message = 'An upload needs exactly one mix and at most 32 stems';
  end if;
  if p_manifest ? 'presets' then
    for v_preset in select value from pg_catalog.jsonb_array_elements(p_manifest -> 'presets') loop
      if pg_catalog.jsonb_typeof(v_preset) <> 'object'
         or exists (select 1 from pg_catalog.jsonb_object_keys(v_preset) k where k not in ('name','preset'))
         or pg_catalog.jsonb_typeof(v_preset -> 'name') is distinct from 'string'
         or pg_catalog.char_length(pg_catalog.btrim(v_preset ->> 'name')) not between 1 and 120
         or not public._hub_plugin_valid_preset(v_preset -> 'preset') then
        raise exception using errcode = '22023', message = 'Invalid preset in upload';
      end if;
    end loop;
  end if;

  if (p_manifest ->> 'projectId')::uuid <> v_device.project_id then
    raise exception using errcode = 'P0002', message = 'Plugin resource not found';
  end if;
  v_key := p_manifest ->> 'requestKey';
  v_parent := nullif(p_manifest ->> 'parentVersionId', '')::uuid;

  -- Retries with the same request key return the original descriptor.
  select u.* into v_old from public.hub_plugin_upload_intents u where u.device_id = v_device.id and u.request_key = v_key;
  if found then
    if v_old.manifest is distinct from p_manifest then
      raise exception using errcode = '40001', message = 'Request key was already used with another manifest';
    end if;
    return public._hub_plugin_descriptor(v_old);
  end if;

  -- Lock the project so parent checks and quotas are consistent.
  update public.hub_review_projects p set decision_revision = p.decision_revision where p.id = v_device.project_id
    returning p.latest_version_id into v_latest;
  if v_parent is distinct from v_latest then
    raise exception using errcode = '40001', message = 'Latest version changed; reload before sending';
  end if;
  if (select pg_catalog.count(*) from public.hub_plugin_upload_intents u where u.device_id = v_device.id
      and u.completed_at is null and u.abandoned_at is null and u.expires_at > pg_catalog.clock_timestamp()) >= 5 then
    raise exception using errcode = '54000', message = 'Too many unfinished uploads from this device';
  end if;
  select coalesce(pg_catalog.sum(u.bytes), 0) into v_recent from public.hub_plugin_upload_intents u
    where u.owner_id = v_device.owner_id and u.created_at > pg_catalog.clock_timestamp() - interval '24 hours';
  if v_recent + v_total > 4294967296 then
    raise exception using errcode = '54000', message = 'Daily upload limit reached';
  end if;

  -- Server-generated object names. The mix uses the upload id itself.
  v_id := pg_catalog.gen_random_uuid();
  for v_file in select value from pg_catalog.jsonb_array_elements(p_manifest -> 'files') loop
    v_files := v_files || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'id', case when v_file ->> 'kind' = 'mix' then v_id else pg_catalog.gen_random_uuid() end,
      'position', v_pos, 'kind', v_file ->> 'kind', 'name', v_file ->> 'name',
      'label', v_file -> 'label', 'bytes', (v_file ->> 'bytes')::bigint, 'sha256', v_file ->> 'sha256'));
    v_pos := v_pos + 1;
  end loop;
  select pg_catalog.jsonb_agg(f || pg_catalog.jsonb_build_object('file', (f ->> 'id') || '.wav') order by (f ->> 'position')::integer)
    into v_files from pg_catalog.jsonb_array_elements(v_files) f;

  insert into public.hub_plugin_upload_intents(id, device_id, owner_id, project_id, request_key, manifest, files,
    parent_version_id, bytes, expires_at)
  values (v_id, v_device.id, v_device.owner_id, v_device.project_id, v_key, p_manifest, v_files,
    v_parent, v_total, pg_catalog.clock_timestamp() + interval '2 hours')
  returning * into v_new;
  return public._hub_plugin_descriptor(v_new);
end;
$$;

-- Authorizes (or renews) the transfer window. The server then signs one upload
-- URL per file. A completed upload just reports its version.
create function public.hub_plugin_grant(p_credential_hash text, p_upload uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_device public.hub_plugin_devices%rowtype; v_intent public.hub_plugin_upload_intents%rowtype; v_latest uuid;
begin
  v_device := public._hub_plugin_device(p_credential_hash);
  select u.* into v_intent from public.hub_plugin_upload_intents u where u.id = p_upload and u.device_id = v_device.id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Plugin resource not found'; end if;
  if v_intent.completed_at is not null then return public._hub_plugin_descriptor(v_intent); end if;
  if v_intent.abandoned_at is not null or v_intent.created_at <= pg_catalog.clock_timestamp() - interval '24 hours' then
    raise exception using errcode = '55000', message = 'This upload expired; start a new one';
  end if;
  select p.latest_version_id into v_latest from public.hub_review_projects p where p.id = v_intent.project_id;
  if v_intent.parent_version_id is distinct from v_latest then
    raise exception using errcode = '40001', message = 'Latest version changed; reload before sending';
  end if;
  if v_intent.expires_at <= pg_catalog.clock_timestamp()
     and (select pg_catalog.count(*) from public.hub_plugin_upload_intents u where u.device_id = v_device.id and u.id <> v_intent.id
          and u.completed_at is null and u.abandoned_at is null and u.expires_at > pg_catalog.clock_timestamp()) >= 5 then
    raise exception using errcode = '54000', message = 'Too many unfinished uploads from this device';
  end if;
  update public.hub_plugin_upload_intents set granted_at = pg_catalog.clock_timestamp(),
    expires_at = least(pg_catalog.clock_timestamp() + interval '2 hours', v_intent.created_at + interval '24 hours')
    where id = v_intent.id returning * into v_intent;
  return public._hub_plugin_descriptor(v_intent);
end;
$$;

-- What the server must verify before commit: exact objects, sizes and hashes.
create function public.hub_plugin_completion(p_credential_hash text, p_upload uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_device public.hub_plugin_devices%rowtype; v_intent public.hub_plugin_upload_intents%rowtype; v_latest uuid;
begin
  v_device := public._hub_plugin_device(p_credential_hash);
  select u.* into v_intent from public.hub_plugin_upload_intents u where u.id = p_upload and u.device_id = v_device.id;
  if not found then raise exception using errcode = 'P0002', message = 'Plugin resource not found'; end if;
  if v_intent.completed_at is not null then
    return pg_catalog.jsonb_build_object('uploadId', v_intent.id, 'completed', true, 'result', v_intent.result);
  end if;
  if v_intent.abandoned_at is not null or v_intent.granted_at is null or v_intent.expires_at <= pg_catalog.clock_timestamp() then
    raise exception using errcode = '55000', message = 'Request a new upload grant first';
  end if;
  select p.latest_version_id into v_latest from public.hub_review_projects p where p.id = v_intent.project_id;
  if v_intent.parent_version_id is distinct from v_latest then
    raise exception using errcode = '40001', message = 'Latest version changed; reload before sending';
  end if;
  return pg_catalog.jsonb_build_object('uploadId', v_intent.id, 'completed', false, 'ownerId', v_intent.owner_id,
    'bucket', 'hub-plugin-uploads',
    'files', (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', f ->> 'id', 'kind', f ->> 'kind',
      'file', f ->> 'file', 'bytes', (f ->> 'bytes')::bigint, 'sha256', f ->> 'sha256') order by (f ->> 'position')::integer)
      from pg_catalog.jsonb_array_elements(v_intent.files) f));
end;
$$;

-- p_verified: [{ "id": uuid, "sha256": hex, "bytes": n, "durationMs": n }], one
-- entry per file, measured by the server from the stored bytes.
create function public.hub_plugin_commit(p_credential_hash text, p_upload uuid, p_verified jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_device public.hub_plugin_devices%rowtype; v_intent public.hub_plugin_upload_intents%rowtype;
  v_latest uuid; v_file jsonb; v_check jsonb; v_object storage.objects%rowtype; v_mix_object uuid; v_mix_ms integer;
  v_ms integer; v_version uuid; v_no integer; v_preset jsonb; v_pos integer := 0; v_stems integer := 0; v_presets integer := 0;
  v_result jsonb;
begin
  v_device := public._hub_plugin_device(p_credential_hash);
  select u.* into v_intent from public.hub_plugin_upload_intents u where u.id = p_upload and u.device_id = v_device.id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Plugin resource not found'; end if;
  if v_intent.completed_at is not null then return v_intent.result; end if;
  if v_intent.abandoned_at is not null or v_intent.granted_at is null or v_intent.expires_at <= pg_catalog.clock_timestamp() then
    raise exception using errcode = '55000', message = 'Request a new upload grant first';
  end if;
  update public.hub_review_projects p set decision_revision = p.decision_revision where p.id = v_intent.project_id
    returning p.latest_version_id into v_latest;
  if v_intent.parent_version_id is distinct from v_latest then
    raise exception using errcode = '40001', message = 'Latest version changed; reload before sending';
  end if;
  if p_verified is null or pg_catalog.jsonb_typeof(p_verified) <> 'array'
     or pg_catalog.jsonb_array_length(p_verified) <> pg_catalog.jsonb_array_length(v_intent.files) then
    raise exception using errcode = '22023', message = 'Every uploaded file must be verified';
  end if;

  for v_file in select value from pg_catalog.jsonb_array_elements(v_intent.files) order by (value ->> 'position')::integer loop
    select c.value into v_check from pg_catalog.jsonb_array_elements(p_verified) c where c.value ->> 'id' = v_file ->> 'id';
    if v_check is null or v_check ->> 'sha256' is distinct from v_file ->> 'sha256'
       or coalesce(v_check ->> 'bytes', '') !~ '^[0-9]{1,12}$' or (v_check ->> 'bytes')::bigint <> (v_file ->> 'bytes')::bigint
       or coalesce(v_check ->> 'durationMs', '') !~ '^[0-9]{1,10}$' then
      raise exception using errcode = '22023', message = 'Uploaded file does not match the manifest';
    end if;
    v_ms := (v_check ->> 'durationMs')::bigint;
    if v_ms < 1 or v_ms > 2147483000 then
      raise exception using errcode = '22023', message = 'Invalid WAV duration';
    end if;
    select o.* into v_object from storage.objects o
      where o.bucket_id = 'hub-plugin-uploads' and o.name = v_intent.owner_id::text || '/' || (v_file ->> 'file') for share;
    if not found or coalesce(v_object.metadata ->> 'size', '') !~ '^[0-9]{1,20}$'
       or (v_object.metadata ->> 'size')::numeric <> (v_file ->> 'bytes')::numeric
       or coalesce(v_object.metadata ->> 'mimetype', '') not in ('audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave') then
      raise exception using errcode = '22023', message = 'Stored file is missing or does not match';
    end if;
    if v_file ->> 'kind' = 'mix' then v_mix_object := v_object.id; v_mix_ms := v_ms; end if;
    v_check := null;
  end loop;

  select coalesce(pg_catalog.max(v.version_no), 0) + 1 into v_no from public.hub_review_versions v where v.project_id = v_intent.project_id;
  insert into public.hub_review_versions(project_id, version_no, parent_id, duration_ms, summary, created_by,
    storage_object_id, storage_owner_id, file, request_key)
  values (v_intent.project_id, v_no, v_intent.parent_version_id, v_mix_ms,
    coalesce(nullif(pg_catalog.btrim(v_intent.manifest ->> 'summary'), ''), 'Hackstage Studio export'),
    v_intent.owner_id, v_mix_object, v_intent.owner_id, v_intent.id::text || '.wav', v_intent.version_request_key)
  returning id into v_version;

  for v_file in select value from pg_catalog.jsonb_array_elements(v_intent.files) order by (value ->> 'position')::integer loop
    continue when v_file ->> 'kind' <> 'stem';
    select c.value into v_check from pg_catalog.jsonb_array_elements(p_verified) c where c.value ->> 'id' = v_file ->> 'id';
    select o.* into v_object from storage.objects o
      where o.bucket_id = 'hub-plugin-uploads' and o.name = v_intent.owner_id::text || '/' || (v_file ->> 'file');
    insert into public.hub_review_assets(project_id, version_id, kind, name, label, position, storage_object_id,
      storage_owner_id, file, bytes, sha256, duration_ms, created_by)
    values (v_intent.project_id, v_version, 'stem', v_file ->> 'name', v_file ->> 'label', v_stems, v_object.id,
      v_intent.owner_id, v_file ->> 'file', (v_file ->> 'bytes')::bigint, v_file ->> 'sha256',
      (v_check ->> 'durationMs')::integer, v_intent.owner_id);
    v_stems := v_stems + 1;
  end loop;
  if v_intent.manifest ? 'presets' then
    for v_preset in select value from pg_catalog.jsonb_array_elements(v_intent.manifest -> 'presets') loop
      insert into public.hub_review_assets(project_id, version_id, kind, name, position, preset, created_by)
      values (v_intent.project_id, v_version, 'preset', pg_catalog.btrim(v_preset ->> 'name'), v_presets, v_preset -> 'preset', v_intent.owner_id);
      v_presets := v_presets + 1;
    end loop;
  end if;

  update public.hub_review_projects set latest_version_id = v_version where id = v_intent.project_id;
  v_result := pg_catalog.jsonb_build_object('uploadId', v_intent.id, 'versionId', v_version, 'versionNo', v_no,
    'projectId', v_intent.project_id, 'stems', v_stems, 'presets', v_presets);
  update public.hub_plugin_upload_intents set version_id = v_version, completed_at = pg_catalog.clock_timestamp(), result = v_result
    where id = v_intent.id;
  return v_result;
end;
$$;

create function public.hub_plugin_recommendations(p_credential_hash text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_device public.hub_plugin_devices%rowtype; result jsonb;
begin
  v_device := public._hub_plugin_device(p_credential_hash);
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', r.id, 'versionId', r.version_id, 'versionNo', v.version_no, 'title', r.title, 'note', r.note,
    'preset', r.preset, 'status', r.status, 'statusAt', r.status_at,
    'authorName', coalesce(n.display_name, 'Member'), 'createdAt', r.created_at)
    order by r.created_at desc, r.id), '[]'::jsonb) into result
  from public.hub_review_recommendations r
  join public.hub_review_versions v on v.id = r.version_id
  left join public.hub_profiles n on n.id = r.author_id
  where r.project_id = v_device.project_id;
  return result;
end;
$$;

create function public.hub_plugin_recommendation_status(p_credential_hash text, p_recommendation uuid, p_status text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_device public.hub_plugin_devices%rowtype; v_rec public.hub_review_recommendations%rowtype;
begin
  v_device := public._hub_plugin_device(p_credential_hash);
  if p_recommendation is null or p_status is null or p_status not in ('auditioned', 'applied', 'declined') then
    raise exception using errcode = '22023', message = 'Invalid recommendation status';
  end if;
  select r.* into v_rec from public.hub_review_recommendations r
    where r.id = p_recommendation and r.project_id = v_device.project_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'Plugin resource not found'; end if;
  -- Auditioning never downgrades a final decision.
  if not (p_status = 'auditioned' and v_rec.status in ('applied', 'declined')) then
    update public.hub_review_recommendations set status = p_status, status_by = v_device.owner_id,
      status_at = pg_catalog.clock_timestamp() where id = v_rec.id;
  end if;
  return pg_catalog.jsonb_build_object('ok', true);
end;
$$;

-- Marks a bounded, retry-fair batch of expired unfinished uploads as abandoned
-- and returns their objects so the server can delete them from Storage.
create function public.hub_plugin_cleanup_candidates() returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare result jsonb;
begin
  with batch as (
    select u.id from public.hub_plugin_upload_intents u
    where u.completed_at is null and u.abandoned_at is null and u.expires_at <= pg_catalog.clock_timestamp() - interval '1 hour'
    order by u.expires_at, u.id limit 100 for update skip locked
  ), marked as (
    update public.hub_plugin_upload_intents u set abandoned_at = pg_catalog.clock_timestamp()
    from batch where u.id = batch.id returning u.id, u.owner_id, u.files
  )
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('uploadId', m.id, 'ownerId', m.owner_id,
    'files', (select pg_catalog.jsonb_agg(f ->> 'file') from pg_catalog.jsonb_array_elements(m.files) f))), '[]'::jsonb)
  into result from marked m;
  return result;
end;
$$;

-- Account RPCs (caller JWT, auth.uid()) ---------------------------------------
create function public.hub_plugin_pair_inspect(p_code_hash text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_pair public.hub_plugin_pairings%rowtype;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if not public._hub_plugin_hex(p_code_hash) then raise exception using errcode = '22023', message = 'Invalid code'; end if;
  if not public._hub_plugin_verified(auth.uid()) then raise exception using errcode = 'P0002', message = 'Pairing not found'; end if;
  select p.* into v_pair from public.hub_plugin_pairings p where p.code_hash = p_code_hash;
  if not found then raise exception using errcode = 'P0002', message = 'Pairing not found'; end if;
  if v_pair.approved_at is not null then raise exception using errcode = '40001', message = 'This code was already used'; end if;
  if v_pair.expires_at <= pg_catalog.clock_timestamp() then raise exception using errcode = '55000', message = 'This code expired'; end if;
  return pg_catalog.jsonb_build_object('deviceName', v_pair.device_name, 'expiresAt', v_pair.expires_at,
    'projects', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', p.id, 'title', p.title)
      order by p.created_at desc, p.id), '[]'::jsonb) from public.hub_review_projects p where p.owner_id = auth.uid()));
end;
$$;

create function public.hub_plugin_pair_approve(p_code_hash text, p_project uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_pair public.hub_plugin_pairings%rowtype;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if not public._hub_plugin_hex(p_code_hash) or p_project is null then
    raise exception using errcode = '22023', message = 'Invalid approval';
  end if;
  if not public._hub_plugin_verified(auth.uid())
     or not exists (select 1 from public.hub_review_projects p where p.id = p_project and p.owner_id = auth.uid()) then
    raise exception using errcode = 'P0002', message = 'Pairing not found';
  end if;
  select p.* into v_pair from public.hub_plugin_pairings p where p.code_hash = p_code_hash for update;
  if not found then raise exception using errcode = 'P0002', message = 'Pairing not found'; end if;
  if v_pair.approved_at is not null then raise exception using errcode = '40001', message = 'This code was already used'; end if;
  if v_pair.expires_at <= pg_catalog.clock_timestamp() then raise exception using errcode = '55000', message = 'This code expired'; end if;
  update public.hub_plugin_pairings set approved_by = auth.uid(), project_id = p_project, approved_at = pg_catalog.clock_timestamp()
    where id = v_pair.id;
  insert into public.hub_plugin_devices(pairing_id, owner_id, project_id, name, expires_at)
  values (v_pair.id, auth.uid(), p_project, v_pair.device_name, pg_catalog.clock_timestamp() + interval '90 days');
  return '{"ok":true}'::jsonb;
end;
$$;

create function public.hub_plugin_devices() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', d.id, 'name', d.name, 'projectId', d.project_id, 'projectTitle', p.title, 'createdAt', d.created_at,
    'expiresAt', d.expires_at, 'lastUsedAt', d.last_used_at,
    'active', d.revoked_at is null and d.credential_hash is not null and d.expires_at > pg_catalog.clock_timestamp())
    order by d.created_at desc, d.id), '[]'::jsonb) into result
  from public.hub_plugin_devices d join public.hub_review_projects p on p.id = d.project_id
  where d.owner_id = auth.uid() and d.revoked_at is null;
  return result;
end;
$$;

create function public.hub_plugin_revoke(p_device uuid) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  update public.hub_plugin_devices set revoked_at = pg_catalog.clock_timestamp()
    where id = p_device and owner_id = auth.uid() and revoked_at is null;
  if not found then raise exception using errcode = 'P0002', message = 'Device not found'; end if;
end;
$$;

create function public.hub_review_assets(p_version uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_project uuid; result jsonb;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  select v.project_id into v_project from public.hub_review_versions v where v.id = p_version;
  if not found or public._hub_review_role(v_project) is null then
    raise exception using errcode = 'P0002', message = 'Review resource not found';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', a.id, 'version_id', a.version_id, 'kind', a.kind, 'name', a.name, 'label', a.label,
    'bytes', a.bytes, 'duration_ms', a.duration_ms, 'preset', a.preset, 'created_at', a.created_at)
    order by a.kind desc, a.position), '[]'::jsonb) into result
  from public.hub_review_assets a where a.version_id = p_version and a.project_id = v_project;
  return result;
end;
$$;

create function public.hub_review_asset_media(p_asset uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_asset public.hub_review_assets%rowtype; v_role text; v_bucket text;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  select a.* into v_asset from public.hub_review_assets a where a.id = p_asset and a.kind = 'stem';
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  v_role := public._hub_review_role(v_asset.project_id);
  if v_role is null or v_role not in ('owner', 'editor', 'reviewer') then
    raise exception using errcode = 'P0002', message = 'Review resource not found';
  end if;
  select o.bucket_id into v_bucket from storage.objects o
    where o.id = v_asset.storage_object_id and o.name = v_asset.storage_owner_id::text || '/' || v_asset.file;
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  return pg_catalog.jsonb_build_object('bucket', v_bucket, 'owner_id', v_asset.storage_owner_id, 'file', v_asset.file);
end;
$$;

create function public.hub_review_recommend(p_version uuid, p_title text, p_note text, p_preset jsonb) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_project uuid; v_role text; v_id uuid;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_version is null then raise exception using errcode = '22023', message = 'Version is required'; end if;
  select v.project_id into v_project from public.hub_review_versions v where v.id = p_version;
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  v_role := public._hub_review_lock(v_project);
  if v_role not in ('owner', 'editor', 'reviewer') then
    raise exception using errcode = '42501', message = 'Recommending requires owner, editor or reviewer';
  end if;
  if p_title is null or pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 1 and 120
     or coalesce(pg_catalog.char_length(p_note), 0) > 4000 or not public._hub_plugin_valid_preset(p_preset) then
    raise exception using errcode = '22023', message = 'Invalid recommendation';
  end if;
  if (select pg_catalog.count(*) from public.hub_review_recommendations r where r.author_id = auth.uid()
      and r.created_at > pg_catalog.clock_timestamp() - interval '1 hour') >= 60 then
    raise exception using errcode = '54000', message = 'Too many recommendations. Try again later';
  end if;
  insert into public.hub_review_recommendations(project_id, version_id, author_id, title, note, preset)
  values (v_project, p_version, auth.uid(), pg_catalog.btrim(p_title), coalesce(p_note, ''), p_preset)
  returning id into v_id;
  return v_id;
end;
$$;

create function public.hub_review_recommendations(p_project uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare result jsonb;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_project is null or public._hub_review_role(p_project) is null then
    raise exception using errcode = 'P0002', message = 'Review resource not found';
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', r.id, 'version_id', r.version_id, 'author_id', r.author_id, 'author_name', coalesce(n.display_name, 'Member'),
    'title', r.title, 'note', r.note, 'preset', r.preset, 'status', r.status, 'status_at', r.status_at,
    'created_at', r.created_at) order by r.created_at desc, r.id), '[]'::jsonb) into result
  from public.hub_review_recommendations r left join public.hub_profiles n on n.id = r.author_id
  where r.project_id = p_project;
  return result;
end;
$$;

create function public.hub_review_recommendation_status(p_recommendation uuid, p_status text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_rec public.hub_review_recommendations%rowtype; v_role text;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_recommendation is null or p_status is null or p_status not in ('applied', 'declined') then
    raise exception using errcode = '22023', message = 'Invalid recommendation status';
  end if;
  select r.* into v_rec from public.hub_review_recommendations r where r.id = p_recommendation;
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  v_role := public._hub_review_lock(v_rec.project_id);
  if v_role <> 'owner' then raise exception using errcode = '42501', message = 'Only the project owner decides'; end if;
  update public.hub_review_recommendations set status = p_status, status_by = auth.uid(),
    status_at = pg_catalog.clock_timestamp() where id = v_rec.id;
end;
$$;

-- Playback signs the exact linked object in the bucket it lives in.
create or replace function public.hub_review_media(p_version uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_version public.hub_review_versions%rowtype; v_bucket text;
begin
  if auth.uid() is null then raise exception using errcode = '42501', message = 'Authentication required'; end if;
  if p_version is null then raise exception using errcode = '22023', message = 'Version is required'; end if;
  select v.* into v_version from public.hub_review_versions v where v.id = p_version;
  if not found or public._hub_review_role(v_version.project_id) is null then
    raise exception using errcode = 'P0002', message = 'Review resource not found';
  end if;
  select o.bucket_id into v_bucket from storage.objects o
    where o.id = v_version.storage_object_id and o.name = v_version.storage_owner_id::text || '/' || v_version.file
      and o.bucket_id in ('hub-audio', 'hub-plugin-uploads');
  if not found then raise exception using errcode = 'P0002', message = 'Review resource not found'; end if;
  return pg_catalog.jsonb_build_object('bucket', v_bucket, 'owner_id', v_version.storage_owner_id, 'file', v_version.file);
end;
$$;

-- ACLs -----------------------------------------------------------------------
revoke all on function
  public._hub_review_recommendation_guard(), public._hub_plugin_hex(text), public._hub_plugin_verified(uuid),
  public._hub_plugin_valid_preset(jsonb), public._hub_plugin_device(text),
  public._hub_plugin_descriptor(public.hub_plugin_upload_intents),
  public.hub_plugin_pair_start(text,text,text), public.hub_plugin_pair_claim(text,text), public.hub_plugin_session(text),
  public.hub_plugin_prepare(text,jsonb), public.hub_plugin_grant(text,uuid), public.hub_plugin_completion(text,uuid),
  public.hub_plugin_commit(text,uuid,jsonb), public.hub_plugin_recommendations(text),
  public.hub_plugin_recommendation_status(text,uuid,text), public.hub_plugin_cleanup_candidates(),
  public.hub_plugin_pair_inspect(text), public.hub_plugin_pair_approve(text,uuid), public.hub_plugin_devices(),
  public.hub_plugin_revoke(uuid), public.hub_review_assets(uuid), public.hub_review_asset_media(uuid),
  public.hub_review_recommend(uuid,text,text,jsonb), public.hub_review_recommendations(uuid),
  public.hub_review_recommendation_status(uuid,text), public.hub_review_media(uuid)
  from public, anon, authenticated, service_role;

-- The server calls device RPCs as service_role. Supabase grants it USAGE on
-- public by default, but a recreated public schema (e.g. after a Prisma reset)
-- loses that grant; setup-auth.sql restores it for authenticated only.
-- USAGE only lets service_role resolve names; every table stays ungranted.
grant usage on schema public to service_role;

grant execute on function
  public.hub_plugin_pair_start(text,text,text), public.hub_plugin_pair_claim(text,text), public.hub_plugin_session(text),
  public.hub_plugin_prepare(text,jsonb), public.hub_plugin_grant(text,uuid), public.hub_plugin_completion(text,uuid),
  public.hub_plugin_commit(text,uuid,jsonb), public.hub_plugin_recommendations(text),
  public.hub_plugin_recommendation_status(text,uuid,text), public.hub_plugin_cleanup_candidates()
  to service_role;

grant execute on function
  public.hub_plugin_pair_inspect(text), public.hub_plugin_pair_approve(text,uuid), public.hub_plugin_devices(),
  public.hub_plugin_revoke(uuid), public.hub_review_assets(uuid), public.hub_review_asset_media(uuid),
  public.hub_review_recommend(uuid,text,text,jsonb), public.hub_review_recommendations(uuid),
  public.hub_review_recommendation_status(uuid,text), public.hub_review_media(uuid)
  to authenticated;

notify pgrst, 'reload schema';
commit;
