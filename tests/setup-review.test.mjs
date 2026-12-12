import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Static/offline only: no database client, environment, network or git dependency.
const sql = readFileSync(
    new URL("../prisma/setup-review.sql", import.meta.url),
    "utf8",
);
const contract = readFileSync(
    new URL("../lib/review.ts", import.meta.url),
    "utf8",
);
const fixture = readFileSync(
    new URL("./review-rls.sql", import.meta.url),
    "utf8",
);
const start = "-- BEGIN EXACT REVIEW DDL (e9bb3ce)\n";
const end = "-- END EXACT REVIEW DDL (e9bb3ce)\n";
const [preflight, recovered] = sql.split(start);
const [ddl, footer] = (recovered ?? "").split(end);
const withoutComments = (text) => text.replace(/^\s*--[^\n]*/gm, "");
const code = withoutComments(sql);
const guard = withoutComments(preflight);
const tables = [
    "projects",
    "members",
    "versions",
    "comments",
    "decisions",
    "splits",
    "signoffs",
];
const functions = [
    "_hub_review_valid_entries",
    "_hub_review_immutable",
    "_hub_review_guard",
    "_hub_review_role",
    "_hub_review_lock",
    "hub_review_list",
    "hub_review_workspace",
    "hub_review_create",
    "hub_review_member",
    "hub_review_version",
    "hub_review_comment",
    "hub_review_resolve",
    "hub_review_decide",
    "hub_review_split",
    "hub_review_sign",
    "hub_review_media",
];

function inOrder(text, parts) {
    let previous = -1;
    for (const part of parts) {
        const position = text.indexOf(part);
        assert.ok(position > previous, `Missing or out-of-order: ${part}`);
        previous = position;
    }
}

test("review DDL is recovered verbatim from the 613-line e9bb3ce migration", () => {
    assert.equal(sql.split(start).length, 2);
    assert.equal(sql.split(end).length, 2);
    assert.match(
        preflight,
        /e9bb3ce:prisma\/migrations\/20261212010000_review_workspace\/migration\.sql/,
    );
    // Independently computed from git show, excluding ONLY its header/BEGIN/COMMIT.
    // Keep this pin independent of git so source archives and shallow CI work too.
    assert.equal(Buffer.byteLength(ddl), 38789);
    assert.equal(ddl.split("\n").length - 1, 608);
    assert.equal(
        createHash("sha256").update(ddl).digest("hex"),
        "1b733b94a5cfd3c3b4cd49c2aa93165f979a3a97c13ff8e973a39bf88302283b",
    );
});

test("setup explains the one-time operation and separate library/Storage prerequisites", () => {
    assert.match(preflight, /ONE-TIME, additive/);
    assert.match(preflight, /NOT a Prisma migration/);
    assert.match(
        preflight,
        /psql -X -v ON_ERROR_STOP=1 -f prisma\/setup-review\.sql/,
    );
    assert.match(preflight, /PGRST205/);
    assert.match(preflight, /Do not restore the deleted migrations/);
    assert.match(preflight, /current Prisma HubRole enum model/);
    assert.match(preflight, /Metadata is not proof of uploaded bytes/);
    assert.match(preflight, /server-only signing credentials/);
    assert.doesNotMatch(code, /\b_prisma_migrations\b/);
});

test("transaction, bounded transaction-scoped lock and preflight precede all review DDL", () => {
    assert.equal([...sql.matchAll(/^begin;$/gm)].length, 1);
    assert.equal([...sql.matchAll(/^commit;$/gm)].length, 1);
    inOrder(sql, [
        "\nbegin;\n",
        "set local search_path = '';",
        "set local lock_timeout = '10s';",
        "select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('hackstage:setup-review', 0));",
        "do $preflight$",
        "end;\n$preflight$;",
        start,
        "create table public.hub_review_projects",
        end,
        "notify pgrst, 'reload schema';",
        "commit;",
    ]);
    assert.doesNotMatch(
        guard,
        /^\s*(?:create|alter|drop|insert|update|delete|grant|revoke)\b/im,
    );
    assert.doesNotMatch(code, /\bpg_advisory_lock\s*\(/i);
    assert.match(
        withoutComments(footer).trim(),
        /^notify pgrst, 'reload schema';\s+commit;$/,
    );
});

test("preflight requires PG15+ and a trusted BYPASSRLS function owner, not an app role", () => {
    assert.match(
        guard,
        /current_setting\('server_version_num'\)\s*::integer < 150000/,
    );
    assert.match(
        guard,
        /current_user in \('anon', 'authenticated', 'service_role', 'authenticator'\)/,
    );
    assert.match(
        guard,
        /rolname = current_user and \(rolsuper or rolbypassrls\)/,
    );
    assert.match(
        guard,
        /raise exception 'Run review setup as a trusted database administrator with BYPASSRLS/,
    );
    assert.match(guard, /rolname in \('anon', 'authenticated'\)\) <> 2/);
    for (const privilege of ["USAGE", "CREATE"])
        assert.ok(
            guard.includes(
                `has_schema_privilege(current_user, 'public', '${privilege}')`,
            ),
        );
    assert.doesNotMatch(
        code,
        /^\s*set\s+(?:local\s+)?(?:role|session authorization)\b/im,
    );
});

test("preflight rejects any existing public review relation or overloaded helper/RPC", () => {
    assert.match(
        guard,
        /from pg_catalog\.pg_class c join pg_catalog\.pg_namespace n on n\.oid = c\.relnamespace\s+where n\.nspname = 'public' and pg_catalog\.starts_with\(c\.relname, 'hub_review_'\);/,
    );
    assert.match(
        guard,
        /from pg_catalog\.pg_proc p join pg_catalog\.pg_namespace n on n\.oid = p\.pronamespace\s+where n\.nspname = 'public' and \(pg_catalog\.starts_with\(p\.proname, 'hub_review_'\)\s+or pg_catalog\.starts_with\(p\.proname, '_hub_review_'\)\);/,
    );
    assert.match(guard, /oidvectortypes\(p\.proargtypes\)/);
    for (const kind of ["relations", "functions"])
        assert.match(
            guard,
            new RegExp(
                `raise exception 'Review setup refused: existing or partial [^'\\n]+ ${kind}'`,
            ),
        );
    assert.equal([...guard.matchAll(/using detail = problem/g)].length, 2);
    assert.match(guard, /Inspect the existing objects with an administrator/);
    assert.match(
        guard,
        /Inspect all existing signatures with an administrator/,
    );
    assert.doesNotMatch(
        code,
        /\bcreate\s+or\s+replace\b|\bcreate\s+\w+\s+if\s+not\s+exists\b|^\s*drop\b/im,
    );
});

test("preflight requires compatible Auth, profiles, Storage, invoker library view and private bucket", () => {
    for (const relation of [
        "auth.users",
        "public.hub_profiles",
        "storage.objects",
        "storage.buckets",
        "public.hub_audio",
    ])
        assert.ok(
            guard.includes(`pg_catalog.to_regclass('${relation}')`),
            relation,
        );
    assert.match(guard, /to_regprocedure\('auth\.uid\(\)'\) is null/);
    assert.match(
        guard,
        /prorettype = 'pg_catalog\.uuid'::regtype and not proretset/,
    );
    assert.match(guard, /to_regclass\('public\.hub_audio'\) and relkind = 'v'/);
    assert.match(guard, /pg_options_to_table\(c\.reloptions\)/);
    assert.match(
        guard,
        /o\.option_name = 'security_invoker' and o\.option_value::boolean/,
    );
    assert.match(
        guard,
        /if not exists \(select 1 from storage\.buckets b where b\.id = 'hub-audio' and b\.public is false\) then\s+raise exception/,
    );
    assert.ok(guard.includes("('public.hub_profiles', 'id', 'uuid')"));
    assert.ok(
        guard.includes("('public.hub_profiles', 'display_name', 'text')"),
    );
    assert.ok(guard.includes("('storage.objects', 'owner_id', 'text')"));
    assert.ok(guard.includes("('storage.objects', 'user_metadata', 'jsonb')"));
    assert.match(
        guard,
        /'pg_catalog\.varchar'::regtype\s+then 'pg_catalog\.text'::regtype/,
    );
    assert.match(
        guard,
        /has_table_privilege\(current_user, 'auth\.users', 'REFERENCES'\)/,
    );
    assert.match(
        guard,
        /has_table_privilege\(current_user, 'storage\.objects', 'REFERENCES'\)/,
    );
    assert.match(
        guard,
        /Resolve the hub_audio\/PGRST205 library and owner-only Storage setup separately/,
    );
});

test("only the seven review tables are created/altered; Auth and Storage remain untouched", () => {
    assert.deepEqual(
        [...code.matchAll(/^create table public\.(\w+)\s*\(/gm)].map(
            (match) => match[1],
        ),
        tables.map((name) => `hub_review_${name}`),
    );
    for (const match of code.matchAll(/^alter table (\S+)/gm))
        assert.ok(
            tables.some((name) => match[1] === `public.hub_review_${name}`),
        );
    assert.doesNotMatch(code, /\b(?:create|alter)\s+(?:type|view|schema)\b/i);
    assert.doesNotMatch(
        code,
        /\b(?:insert\s+into|update|delete\s+from|alter\s+table|grant\s+\w+\s+on|revoke\s+\w+\s+on)\s+(?:auth\.|storage\.|public\.hub_profiles\b)/i,
    );
    assert.doesNotMatch(
        code,
        /\b(?:create|alter)\s+policy[^;]+\bon\s+storage\./i,
    );
    assert.doesNotMatch(code, /\b_hub_review_can_read_mix\b/);
});

test("every review table retains SELECT-only member RLS and locator columns stay private", () => {
    for (const name of tables) {
        assert.ok(
            ddl.includes(
                `alter table public.hub_review_${name} enable row level security;`,
            ),
        );
        assert.match(
            ddl,
            new RegExp(
                `create policy "[^"]+" on public\\.hub_review_${name} for select to authenticated\\s+using \\(public\\._hub_review_role\\((?:id|project_id)\\) is not null\\);`,
            ),
        );
    }
    assert.equal([...ddl.matchAll(/^create policy /gm)].length, 7);
    assert.match(
        ddl,
        /revoke all on public\.hub_review_projects,[\s\S]+?public\.hub_review_signoffs\s+from public, anon, authenticated;/,
    );
    assert.match(
        ddl,
        /grant select \(id, project_id, version_no, parent_id, duration_ms, summary, created_by, created_at\)\s+on public\.hub_review_versions to authenticated;/,
    );
    for (const grant of ddl.matchAll(/^grant select[^;]+;/gm))
        assert.doesNotMatch(
            grant[0],
            /\b(?:file|storage_object_id|storage_owner_id|request_key)\b/,
        );
    assert.doesNotMatch(ddl, /grant (?:all|insert|update|delete|truncate)\b/i);
});

test("all sixteen functions retain hardened definer posture and explicit private/client ACLs", () => {
    const definitions = [
        ...ddl.matchAll(/^create function public\.(\w+)\([\s\S]*?\$\$;/gm),
    ];
    assert.deepEqual(
        definitions.map((match) => match[1]),
        functions,
    );
    for (const [definition, name] of definitions)
        assert.match(
            definition,
            /security definer set search_path = '' as \$\$/,
            name,
        );
    const revoke = ddl.match(/^revoke all on function [\s\S]+?;/m)?.[0];
    const grant = ddl.match(/^grant execute on function [\s\S]+?;/m)?.[0];
    assert.ok(revoke);
    assert.ok(grant);
    for (const name of functions)
        assert.ok(revoke.includes(`public.${name}(`), name);
    assert.match(revoke, /from public, anon, authenticated;/);
    const callable = [...grant.matchAll(/public\.(\w+)\(/g)].map(
        (match) => match[1],
    );
    assert.deepEqual(
        callable,
        functions.filter(
            (name) => !name.startsWith("_") || name === "_hub_review_role",
        ),
    );
    assert.match(grant, /to authenticated;$/);
    assert.equal(
        [...ddl.matchAll(/execute function public\._hub_review_immutable\(\)/g)]
            .length,
        4,
    );
    assert.equal(
        [...ddl.matchAll(/execute function public\._hub_review_guard\(\)/g)]
            .length,
        3,
    );
});

test("recovered SQL matches current review types and local RLS fixture, not the old text[] profiles", () => {
    const roleType = contract.match(/export type ReviewRole = ([^;]+);/)[1];
    const roles = [...roleType.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    assert.ok(
        ddl.includes(
            `role in (${roles.map((role) => `'${role}'`).join(", ")})`,
        ),
    );
    const splitType = contract.match(
        /export type SplitEntry = \{([^}]+)\};/,
    )[1];
    const keys = [...splitType.matchAll(/(\w+):/g)].map((match) => match[1]);
    assert.ok(
        ddl.includes(`array[${keys.map((key) => `'${key}'`).join(",")}]`),
    );
    assert.match(ddl, /return total = 10000;/);
    for (const name of tables)
        assert.ok(fixture.includes(`public.hub_review_${name}`), name);
    for (const name of functions.filter((name) => !name.startsWith("_")))
        assert.ok(fixture.includes(`public.${name}(`), name);
    assert.match(fixture, /::public\."HubRole"\[\]/);
    assert.match(fixture, /Hub listen to own audio/);
    assert.match(fixture, /shared Storage read helper is absent/);
    assert.match(
        ddl,
        /where o\.bucket_id = 'hub-audio' and o\.name = auth\.uid\(\)::text \|\| '\/' \|\| p_file\s+and o\.owner_id = auth\.uid\(\)::text for share;/,
    );
    assert.match(
        ddl,
        /jsonb_build_object\('owner_id', v_version\.storage_owner_id, 'file', v_version\.file\)/,
    );
});
