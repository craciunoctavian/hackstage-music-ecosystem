import test from "node:test";
import assert from "node:assert/strict";
import { HubError, Supabase } from "../lib/supabase.ts";

function client() {
    return new Supabase(
        {
            url: "https://example.supabase.co",
            key: "sb_publishable_test",
            google: false,
        },
        { get() {}, set() {} },
        "http://localhost:3000",
    );
}

for (const code of ["PGRST205", "42P01"]) {
    test(`missing application schema (${code}) reports the correct setup without leaking upstream details`, async (t) => {
        const log = t.mock.method(console, "error", () => {});
        t.mock.method(globalThis, "fetch", async () =>
            Response.json(
                {
                    code,
                    message: "private upstream details",
                    hint: "private hint",
                },
                { status: 404 },
            ),
        );
        const api = client();
        for (const [operation, setup] of [
            [() => api.library("test-token"), "npm run db:media:setup"],
            [
                () =>
                    api.account(
                        { id: "test-user", email: "test@example.com" },
                        "test-token",
                    ),
                "npm run db:auth:setup",
            ],
        ]) {
            await assert.rejects(operation, (error) => {
                assert.ok(error instanceof HubError);
                assert.equal(error.status, 503);
                assert.ok(error.message.includes(setup));
                assert.doesNotMatch(error.message, /private/);
                return true;
            });
        }
        assert.deepEqual(
            log.mock.calls.map((call) => call.arguments),
            [
                ["[supabase] Application schema is missing.", { code }],
                ["[supabase] Account database setup is incomplete.", { code }],
            ],
        );
    });
}

for (const code of ["42501", "PGRST204", "42703"]) {
    test(`incomplete profile database (${code}) reports auth setup rather than bad credentials or missing env`, async (t) => {
        t.mock.method(console, "error", () => {});
        t.mock.method(globalThis, "fetch", async () =>
            Response.json(
                {
                    code,
                    message: "private upstream permission or column details",
                },
                { status: 403 },
            ),
        );
        await assert.rejects(
            () =>
                client().account(
                    { id: "test-user", email: "test@example.com" },
                    "test-token",
                ),
            (error) => {
                assert.ok(error instanceof HubError);
                assert.equal(error.status, 503);
                assert.match(error.message, /npm run db:auth:setup/);
                assert.doesNotMatch(
                    error.message,
                    /private|password|environment/i,
                );
                return true;
            },
        );
    });
}

test("other database errors remain failures rather than being treated as missing schema", async (t) => {
    t.mock.method(globalThis, "fetch", async () =>
        Response.json(
            { code: "42501", message: "private permission details" },
            { status: 403 },
        ),
    );
    await assert.rejects(
        () => client().library("test-token"),
        (error) => {
            assert.ok(error instanceof HubError);
            assert.equal(error.status, 502);
            assert.doesNotMatch(error.message, /private|db:push/);
            return true;
        },
    );
});

test("library requests still use the caller token and return successful results", async (t) => {
    const rows = [{ file: "test.wav", title: "Test recording", duration: 60 }];
    const fetch = t.mock.method(globalThis, "fetch", async () =>
        Response.json(rows),
    );
    assert.deepEqual(await client().library("test-token"), rows);
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(
        url,
        "https://example.supabase.co/rest/v1/hub_audio?select=file,title,duration&order=created_at.desc",
    );
    assert.equal(options.headers.Authorization, "Bearer test-token");
    assert.equal(options.cache, "no-store");
});
