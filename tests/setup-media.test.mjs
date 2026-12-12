import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { audioTypes, maxBytes } from "../lib/cloud.ts";

// Static checks intentionally need no credentials, database connection or git.
const source = readFileSync(new URL("../prisma/setup-media.sql", import.meta.url), "utf8");
const sql = source.replace(/--[^\n]*/g, "");
const compact = (text) => text.replace(/\s+/g, " ").trim();
const policies = [...sql.matchAll(/create policy "([^"]+)" on storage\.objects for (\w+) to (\w+)\s+([\s\S]*?);/g)];
const view = sql.match(/create or replace view public\.hub_audio\s+with \(security_invoker = true\) as\s+([\s\S]*?);/)?.[1];
const bucketInsert = sql.indexOf("insert into storage.buckets");

function before(earlier, later) {
    const start = sql.indexOf(earlier);
    const end = sql.indexOf(later);
    assert.ok(start >= 0, `Missing SQL: ${earlier}`);
    assert.ok(end > start, `${earlier} must precede ${later}`);
}

test("media setup is explicit, atomic, bounded and reloads PostgREST only at commit", () => {
    assert.match(source, /psql -v ON_ERROR_STOP=1 -f prisma\/setup-media\.sql/);
    assert.match(source, /e9bb3ce/);
    assert.match(sql.trim(), /^begin;/);
    assert.match(sql.trim(), /notify pgrst, 'reload schema';\s*commit;$/);
    assert.equal([...sql.matchAll(/^begin;/gm)].length, 1);
    assert.equal([...sql.matchAll(/\bcommit;/g)].length, 1);
    assert.match(sql, /set local search_path = '';/);
    assert.match(sql, /set local lock_timeout = '10s';/);
    before("set local lock_timeout", "do $$");
    before("lock table storage.buckets in share row exclusive mode", "lock table storage.objects in access exclusive mode");
    before("lock table storage.objects in access exclusive mode", "from pg_catalog.pg_policy p");
    before("Unexpected client-applicable storage.objects policies", "insert into storage.buckets");
    assert.doesNotMatch(sql, /exception\s+when|\bdblink\b|\bhttp\w*\s*\(/i);
});

test("preflight requires PG15+, trusted administration and non-bypassing Supabase client roles", () => {
    const preflight = sql.slice(0, sql.indexOf("lock table storage.buckets"));
    assert.match(preflight, /current_setting\('server_version_num'\)::integer < 150000/);
    assert.match(preflight, /current_user in \('anon','authenticated','service_role','authenticator'\)/);
    assert.match(preflight, /rolname = current_user and \(rolsuper or rolbypassrls\)/);
    assert.match(preflight, /rolname in \('anon','authenticated','service_role'\)\) <> 3/);
    assert.match(preflight, /rolname in \('anon','authenticated'\) and \(rolsuper or rolbypassrls\)/);
    assert.match(sql, /if not \(select relrowsecurity[\s\S]*?raise exception 'storage\.objects RLS must already be enabled'/);
    assert.match(sql, /pg_has_role\('anon'::regrole, c\.relowner, 'USAGE'\)/);
    assert.match(sql, /pg_has_role\('authenticated'::regrole, c\.relowner, 'USAGE'\)/);
    before("storage.objects RLS must already be enabled", "insert into storage.buckets");
    assert.doesNotMatch(sql, /alter table storage\.(?:objects|buckets)/i);
});

test("preflight validates the current enum-backed Prisma profile shape without restoring the baseline", () => {
    assert.match(sql, /to_regclass\('public\.hub_profiles'\)/);
    assert.match(sql, /t\.typname = 'HubRole'/);
    for (const column of [
        "('id','uuid')", "('email','text')", "('display_name','text')",
        "('roles','public.\"HubRole\"[]')", "('default_role','public.\"HubRole\"')",
        "('genre','text')", "('bio','text')", "('created_at','timestamp with time zone')",
        "('updated_at','timestamp with time zone')",
    ]) assert.ok(sql.includes(column), `Missing profile prerequisite ${column}`);
    assert.match(sql, /a\.atttypid <> pg_catalog\.to_regtype\(expected\.type_name\)/);
    assert.match(sql, /not a\.attnotnull/);
    assert.match(sql, /contype = 'p'/);
    before("hub_profiles does not match current prisma/schema.prisma", "insert into storage.buckets");
});

test("preflight validates Supabase Storage columns, helper signatures and invoker privileges", () => {
    for (const prerequisite of [
        "('storage.buckets','id','text')", "('storage.buckets','name','text')",
        "('storage.buckets','public','boolean')", "('storage.buckets','file_size_limit','bigint')",
        "('storage.buckets','allowed_mime_types','text[]')", "('storage.objects','id','uuid')",
        "('storage.objects','bucket_id','text')", "('storage.objects','name','text')",
        "('storage.objects','owner_id','text')", "('storage.objects','created_at','timestamp with time zone')",
        "('storage.objects','user_metadata','jsonb')", "('auth.users','id','uuid')",
    ]) assert.ok(sql.includes(prerequisite), `Missing Storage/Auth prerequisite ${prerequisite}`);
    assert.match(sql, /to_regprocedure\('auth\.uid\(\)'\)[\s\S]*?prorettype = 'uuid'::regtype/);
    assert.match(sql, /to_regprocedure\('storage\.foldername\(text\)'\)[\s\S]*?prorettype = 'text\[\]'::regtype/);
    for (const schema of ["public", "auth", "storage"])
        assert.ok(sql.includes(`has_schema_privilege('authenticated','${schema}','USAGE')`));
    for (const helper of ["auth.uid()", "storage.foldername(text)"])
        assert.ok(sql.includes(`has_function_privilege('authenticated','${helper}','EXECUTE')`));
    for (const privilege of ["SELECT", "INSERT"])
        assert.ok(sql.includes(`has_table_privilege('authenticated','storage.objects','${privilege}')`));
    before("Missing/incompatible Supabase prerequisite columns", "insert into storage.buckets");
});

test("unknown client-applicable policies fail closed, including PUBLIC, inherited roles and other buckets", () => {
    const guard = sql.slice(sql.indexOf("from pg_catalog.pg_policy p"), sql.indexOf("if problem is not null then", sql.indexOf("from pg_catalog.pg_policy p")));
    assert.match(guard, /p\.polrelid = 'storage\.objects'::regclass/);
    assert.match(guard, /p\.polname not in \('Hub upload own audio','Hub listen to own audio'\)/);
    assert.match(guard, /unnest\(p\.polroles\)/);
    assert.match(guard, /case when policy_role\.role_oid = 0 then true else/);
    for (const role of ["anon", "authenticated"])
        assert.ok(guard.includes(`pg_has_role('${role}'::regrole, policy_role.role_oid, 'USAGE')`));
    // No expression/command/permissiveness shortcut can accidentally whitelist a leak.
    assert.doesNotMatch(guard, /polcmd|polpermissive|pg_get_expr|bucket_id/);
    assert.match(sql, /raise exception 'Unexpected client-applicable storage\.objects policies: %'/);
    assert.match(sql, /using hint = 'Review pg_policies[\s\S]*?Do not blindly drop unrelated policies/);
    assert.deepEqual([...sql.matchAll(/drop policy if exists "([^"]+)" on ([\w.]+);/g)].map((match) => match.slice(1)), [
        ["Hub upload own audio", "storage.objects"],
        ["Hub listen to own audio", "storage.objects"],
    ]);
});

test("only an absent bucket is inserted privately with the helper's 50MB limit and known MIME types", () => {
    const insert = sql.slice(bucketInsert, sql.indexOf(";", bucketInsert) + 1);
    assert.match(insert, /values \('hub-audio', 'hub-audio', false, 52428800,/);
    assert.equal(maxBytes, 52428800);
    assert.deepEqual([...insert.matchAll(/'(audio\/[^']+)'/g)].map((match) => match[1]).sort(), Object.values(audioTypes).sort());
    assert.match(insert, /on conflict \(id\) do nothing;/);
    assert.match(sql, /where \(id = 'hub-audio' or name = 'hub-audio'\)/);
    assert.match(sql, /id is distinct from 'hub-audio' or name is distinct from 'hub-audio' or public is distinct from false/);
    before("Existing hub-audio bucket must have id/name hub-audio and public = false", "insert into storage.buckets");
    assert.doesNotMatch(sql, /\b(?:update|delete from|truncate(?: table)?)\s+storage\.(?:buckets|objects)\b/i);
    assert.doesNotMatch(sql, /on conflict[\s\S]*?do update/i);
});

test("the only managed policies allow own-folder uploads and own-folder/owner reads", () => {
    assert.equal(policies.length, 2);
    const [upload, listen] = policies;
    assert.deepEqual(upload.slice(1, 4), ["Hub upload own audio", "insert", "authenticated"]);
    assert.deepEqual(listen.slice(1, 4), ["Hub listen to own audio", "select", "authenticated"]);
    for (const policy of policies) {
        assert.match(policy[4], /bucket_id = 'hub-audio'/);
        assert.match(policy[4], /\(storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)::text\)/);
    }
    assert.match(upload[4], /^with check/);
    assert.ok(upload[4].includes("name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\\.(mp3|wav|flac|m4a|ogg|webm|aac)$'"));
    assert.match(listen[4], /^using/);
    assert.match(listen[4], /owner_id = \(select auth\.uid\(\)::text\)/);
});

test("hub_audio conflicts fail safely and only the recovered invoker view is refreshed", () => {
    assert.ok(view, "Missing security_invoker hub_audio view");
    assert.match(sql, /oid = 'public\.hub_audio'::regclass and relkind = 'v'/);
    assert.match(sql, /raise exception 'public\.hub_audio already exists and is not an ordinary view'/);
    assert.match(sql, /lock table public\.hub_audio in access exclusive mode/);
    assert.match(sql, /pg_get_viewdef\('public\.hub_audio'::regclass, false\)\s*is distinct from pg_catalog\.pg_get_viewdef\('pg_temp\._hub_audio_expected'::regclass, false\)/);
    assert.match(sql, /rulename <> '_RETURN'/);
    assert.match(sql, /tgrelid = 'public\.hub_audio'::regclass and not tgisinternal/);
    before("public.hub_audio is an incompatible existing view", "insert into storage.buckets");
    const reference = sql.match(/create temporary view _hub_audio_expected with \(security_invoker = true\) as\s+([\s\S]*?);/)?.[1];
    assert.equal(compact(reference), compact(view));
    assert.match(view, /split_part\(name, '\/', 2\) as file, created_at/);
    assert.match(view, /left\(user_metadata ->> 'title', 120\) as title/);
    assert.match(view, /user_metadata ->> 'duration' as duration/);
    assert.match(view, /from storage\.objects\s+where bucket_id = 'hub-audio' and owner_id = \(select auth\.uid\(\)::text\)/);
    assert.match(view, /\(storage\.foldername\(name\)\)\[1\] = \(select auth\.uid\(\)::text\)/);
    assert.match(sql, /revoke all on public\.hub_audio from public, anon, authenticated;/);
    assert.deepEqual(sql.match(/\bgrant\s+[^;]+;/gi), ["grant select on public.hub_audio to authenticated;"]);
    assert.deepEqual([...sql.matchAll(/\bdrop view\s+([^;]+);/gi)].map((match) => match[1]), ["pg_temp._hub_audio_expected"]);
});

test("media setup never mutates Auth/profiles, creates a baseline, restores reviews or touches migration history", () => {
    assert.doesNotMatch(sql, /\b(?:create|alter|drop)\s+(?:table|type|schema|function|trigger|extension)\b/i);
    assert.doesNotMatch(sql, /\b(?:insert into|update|delete from|truncate(?: table)?)\s+(?:public\.hub_profiles|auth\.)/i);
    assert.doesNotMatch(sql, /\b(?:grant|revoke|create policy|drop policy)[^;]*\bon\s+(?:public\.hub_profiles|auth\.)/i);
    assert.doesNotMatch(sql, /_prisma_migrations|hub_review_|prisma_migrations/i);
    assert.equal([...sql.matchAll(/\binsert into\s+/gi)].length, 1);
    assert.doesNotMatch(sql, /\b(?:update|delete from|truncate)\s+[\w.]+\s+(?:set|where|cascade)/i);
});
