import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Static/offline checks of prisma/setup-plugin.sql. The behaviour itself is
// covered by tests/plugin-rls.sql against a disposable local database.
const sql = readFileSync(new URL("../prisma/setup-plugin.sql", import.meta.url), "utf8");
const code = sql.replace(/^\s*--[^\n]*/gm, "");
const definitions = [...code.matchAll(/create (?:or replace )?function public\.([a-z_]+)\(([^)]*)\)[^$]*?language (\w+)[^$]*?\$\$/g)];
const names = definitions.map((match) => match[1]);
const [revokeBlock] = code.match(/revoke all on function[\s\S]*?from public, anon, authenticated, service_role;/) ?? [""];
const [serviceBlock] = code.match(/grant execute on function[\s\S]*?to service_role;/) ?? [""];
const [accountBlock] = code.match(/grant execute on function(?:(?!to service_role)[\s\S])*?to authenticated;/) ?? [""];

test("setup is one transaction with a preflight and no destructive statements", () => {
    assert.match(code, /^\s*begin;/m);
    assert.match(code, /commit;\s*$/);
    assert.match(code, /pg_advisory_xact_lock/);
    assert.match(code, /Plugin setup requires the review workspace/);
    assert.doesNotMatch(code, /^\s*(drop|truncate|delete from)\s/im, "no destructive statements");
    assert.doesNotMatch(code, /create policy/i, "no client policies are created");
});

test("every function is SECURITY DEFINER with an empty search_path and an explicit ACL", () => {
    assert.ok(names.length >= 25, "found " + names.length + " functions");
    for (const [statement, name] of definitions) {
        assert.match(statement, /security definer/, name);
        assert.match(statement, /set search_path = ''/, name);
        assert.ok(revokeBlock.includes("public." + name + "("), name + " is revoked from PUBLIC, anon, authenticated and service_role");
    }
});

test("device RPCs go to service_role only and account RPCs to authenticated only", () => {
    const service = names.filter((name) => name.startsWith("hub_plugin_") && serviceBlock.includes("public." + name + "("));
    assert.deepEqual(service.sort(), [
        "hub_plugin_cleanup_candidates", "hub_plugin_commit", "hub_plugin_completion", "hub_plugin_grant",
        "hub_plugin_pair_claim", "hub_plugin_pair_start", "hub_plugin_prepare", "hub_plugin_recommendation_status",
        "hub_plugin_recommendations", "hub_plugin_session",
    ]);
    for (const name of service) assert.equal(accountBlock.includes("public." + name + "("), false, name + " is not granted to browsers");
    for (const name of names.filter((n) => n.startsWith("_"))) {
        assert.equal(serviceBlock.includes("public." + name + "("), false, name);
        assert.equal(accountBlock.includes("public." + name + "("), false, name);
    }
});

test("service_role can reach the public schema even after a schema reset", () => {
    assert.match(code, /grant usage on schema public to service_role;/);
});

test("the plugin bucket is private, WAV-only and has no Storage policies", () => {
    assert.match(code, /'hub-plugin-uploads', 'hub-plugin-uploads', false, 209715200/);
    assert.match(code, /array\['audio\/wav', 'audio\/x-wav', 'audio\/wave', 'audio\/vnd\.wave'\]/);
    assert.doesNotMatch(code, /on storage\.objects/i);
});

test("credentials are stored only as SHA-256 hashes", () => {
    for (const column of ["code_hash", "poll_hash", "credential_hash"])
        assert.match(code, new RegExp(column + " text[^,]*check \\(" + column + " ~ '\\^\\[0-9a-f\\]\\{64\\}\\$'\\)"));
    assert.doesNotMatch(code, /\b(token|password|secret) text\b/i);
});
