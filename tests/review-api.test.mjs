import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { configuration, HubError, Supabase } from "../lib/supabase.ts";
import {
    ReviewError,
    reviewRequest,
    reviewTrack,
} from "../lib/review-client.ts";

// Load the real routes offline: only Next's request-scoped cookie jar is replaced.
// Relative extensionless TS imports are resolved here, not through a runtime alias.
const cookieKey = Symbol.for("hackstage.review.test.cookies");
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "next/headers")
            return {
                url:
                    "data:text/javascript," +
                    encodeURIComponent(
                        'export async function cookies() { return globalThis[Symbol.for("hackstage.review.test.cookies")] }',
                    ),
                shortCircuit: true,
            };
        try {
            return nextResolve(specifier, context);
        } catch (error) {
            if (
                error.code === "ERR_MODULE_NOT_FOUND" &&
                specifier.startsWith(".") &&
                !extname(specifier)
            )
                return nextResolve(specifier + ".ts", context);
            throw error;
        }
    },
});
const { POST } = await import("../app/api/review/route.ts");
const { GET } = await import("../app/api/review/audio/[version]/route.ts");
hooks.deregister();

const origin = "https://hub.example";
const backend = "https://example.supabase.co";
const key = "sb_publishable_offline_test";
const mediaKey = "sb_secret_offline_media_only";
const legacyMediaKey =
    "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.b2ZmbGluZQ";
const token = "caller-jwt-not-a-real-secret";
const accountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const projectId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const versionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const otherId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const resultId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const file = "ffffffff-ffff-4fff-8fff-ffffffffffff.wav";
const signedPath = "/object/sign/hub-audio/" + otherId + "/" + file;
const config = { url: backend, key, google: false, mediaKey };
const user = { id: accountId, email: "caller@example.com" };
const entries = [
    { user_id: accountId, name: "Caller", role: "Artist", basis_points: 10000 },
];

function client(overrides = {}) {
    return new Supabase(
        { ...config, ...overrides },
        { get() {}, set() {} },
        origin,
    );
}

function noCredentials(value) {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    for (const credential of [mediaKey, legacyMediaKey, key, token])
        assert.equal(
            text.includes(credential),
            false,
            "Credentials must not reach a public response",
        );
}

function environment(t, configured = true) {
    const names = [
        "NEXT_PUBLIC_SUPABASE_URL",
        "SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SECRET_KEY",
        "SUPABASE_SERVICE_ROLE_KEY",
        "NEXT_PUBLIC_SUPABASE_SECRET_KEY",
        "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
        "HACKSTAGE_ORIGIN",
    ];
    const previous = names.map((name) => [name, process.env[name]]);
    for (const name of names) delete process.env[name];
    if (configured) {
        process.env.NEXT_PUBLIC_SUPABASE_URL = backend;
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = key;
    }
    process.env.SUPABASE_SECRET_KEY = mediaKey;
    process.env.SUPABASE_SERVICE_ROLE_KEY = legacyMediaKey;
    t.after(() => {
        for (const [name, value] of previous) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });
}

test("configuration selects a trimmed server-only secret without changing the public key", (t) => {
    environment(t);
    process.env.SUPABASE_SECRET_KEY = "  " + mediaKey + "  ";
    const configured = configuration();
    assert.equal(configured.key, key);
    assert.equal(configured.url, backend);
    assert.equal(configured.mediaKey, mediaKey);
});

for (const secret of [undefined, "", "sb_publishable_not_a_server_key"]) {
    test(`configuration supports the legacy JWT fallback (${String(secret)})`, (t) => {
        environment(t);
        if (secret === undefined) delete process.env.SUPABASE_SECRET_KEY;
        else process.env.SUPABASE_SECRET_KEY = secret;
        process.env.SUPABASE_SERVICE_ROLE_KEY = "  " + legacyMediaKey + "  ";
        assert.equal(configuration().mediaKey, legacyMediaKey);
        assert.equal(configuration().key, key);
    });
}

test("configuration ignores public-prefixed media secrets and invalid legacy credentials", (t) => {
    environment(t);
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.NEXT_PUBLIC_SUPABASE_SECRET_KEY = mediaKey;
    process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY = legacyMediaKey;
    for (const legacy of ["", key, mediaKey, "not-a-jwt"]) {
        process.env.SUPABASE_SERVICE_ROLE_KEY = legacy;
        assert.equal(configuration().mediaKey, undefined);
        assert.equal(configuration().key, key);
    }
});

test("a server secret cannot replace missing public account configuration", (t) => {
    environment(t, false);
    assert.equal(configuration(), null);
});

function session(t, values = { "hs-access": token }) {
    const previous = globalThis[cookieKey];
    const writes = [];
    globalThis[cookieKey] = {
        get(name) {
            return values[name] ? { value: values[name] } : undefined;
        },
        set(...args) {
            writes.push(args);
        },
    };
    t.after(() => {
        if (previous === undefined) delete globalThis[cookieKey];
        else globalThis[cookieKey] = previous;
    });
    return writes;
}

function request(data, extraHeaders = {}) {
    const body =
        typeof data === "string" || data instanceof ReadableStream
            ? data
            : JSON.stringify(data);
    const req = new Request(origin + "/api/review", {
        method: "POST",
        headers: {
            origin,
            "content-type": "application/json",
            ...extraHeaders,
        },
        body,
        ...(body instanceof ReadableStream && { duplex: "half" }),
    });
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    return req;
}

function mediaRequest(headers = {}) {
    const req = new Request(origin + "/api/review/audio/" + versionId, {
        headers,
    });
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    return req;
}

const mediaParams = (version = versionId) => ({
    params: Promise.resolve({ version }),
});
const privateResponse = (response) => {
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    noCredentials([...response.headers]);
};

function authorizedBackend(t, respond) {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        calls.push([url, options]);
        assert.equal(options.cache, "no-store");
        if (url === backend + "/storage/v1" + signedPath) {
            assert.equal(options.headers.apikey, mediaKey);
            assert.equal(
                Object.hasOwn(options.headers, "Authorization"),
                false,
            );
            assert.equal(JSON.stringify(options).includes(token), false);
        } else {
            assert.equal(options.headers.apikey, key);
            assert.equal(options.headers.Authorization, "Bearer " + token);
            assert.equal(JSON.stringify(options).includes(mediaKey), false);
            assert.equal(
                JSON.stringify(options).includes(legacyMediaKey),
                false,
            );
        }
        if (url === backend + "/auth/v1/user") return Response.json(user);
        return respond(url, options);
    });
    return calls;
}

const actions = [
    [
        "list",
        {},
        "hub_review_list",
        {},
        [{ id: projectId, title: "Mix", role: "owner" }],
        { projects: [{ id: projectId, title: "Mix", role: "owner" }] },
    ],
    [
        "create",
        { title: "  Mix  " },
        "hub_review_create",
        { p_title: "Mix" },
        resultId,
        { projectId: resultId },
    ],
    [
        "workspace",
        { projectId },
        "hub_review_workspace",
        { p_project: projectId },
        { project: { id: projectId }, versions: [] },
        { project: { id: projectId }, versions: [] },
    ],
    [
        "member",
        {
            projectId,
            email: "INVITEE@example.com",
            role: "reviewer",
            remove: false,
        },
        "hub_review_member",
        {
            p_project: projectId,
            p_email: "invitee@example.com",
            p_user: null,
            p_role: "reviewer",
            p_remove: false,
        },
        null,
        { ok: true },
    ],
    [
        "member",
        { projectId, userId: otherId, role: "editor", remove: false },
        "hub_review_member",
        {
            p_project: projectId,
            p_email: null,
            p_user: otherId,
            p_role: "editor",
            p_remove: false,
        },
        resultId,
        { ok: true },
    ],
    [
        "member",
        {
            projectId,
            userId: otherId,
            role: "owner",
            email: "ignored@example.com",
            remove: true,
        },
        "hub_review_member",
        {
            p_project: projectId,
            p_email: null,
            p_user: otherId,
            p_role: null,
            p_remove: true,
        },
        null,
        { ok: true },
    ],
    [
        "version",
        {
            projectId,
            file,
            parentVersionId: null,
            summary: "  New mix  ",
            requestKey: otherId,
        },
        "hub_review_version",
        {
            p_project: projectId,
            p_file: file,
            p_parent: null,
            p_summary: "New mix",
            p_request_key: otherId,
        },
        resultId,
        { versionId: resultId },
    ],
    [
        "version",
        {
            projectId,
            file,
            parentVersionId: versionId,
            summary: "",
            requestKey: otherId,
        },
        "hub_review_version",
        {
            p_project: projectId,
            p_file: file,
            p_parent: versionId,
            p_summary: "",
            p_request_key: otherId,
        },
        resultId,
        { versionId: resultId },
    ],
    [
        "comment",
        {
            versionId,
            body: "  Raise vocals  ",
            atMs: 1000,
            endMs: null,
            parentId: null,
        },
        "hub_review_comment",
        {
            p_version: versionId,
            p_body: "Raise vocals",
            p_at_ms: 1000,
            p_end_ms: null,
            p_parent: null,
        },
        resultId,
        { commentId: resultId },
    ],
    [
        "comment",
        {
            versionId,
            body: "Agreed",
            atMs: 1000,
            endMs: 2000,
            parentId: otherId,
        },
        "hub_review_comment",
        {
            p_version: versionId,
            p_body: "Agreed",
            p_at_ms: 1000,
            p_end_ms: 2000,
            p_parent: otherId,
        },
        resultId,
        { commentId: resultId },
    ],
    [
        "resolve",
        { commentId: otherId, resolved: true },
        "hub_review_resolve",
        { p_comment: otherId, p_resolved: true },
        null,
        { ok: true },
    ],
    [
        "decide",
        { versionId, decision: "approved", revision: 2 },
        "hub_review_decide",
        { p_version: versionId, p_decision: "approved", p_revision: 2 },
        resultId,
        { ok: true },
    ],
    [
        "split",
        { projectId, kind: "master", entries, previousRevisionId: null },
        "hub_review_split",
        {
            p_project: projectId,
            p_kind: "master",
            p_entries: entries,
            p_previous: null,
        },
        resultId,
        { splitId: resultId },
    ],
    [
        "split",
        {
            projectId,
            kind: "composition",
            entries,
            previousRevisionId: otherId,
        },
        "hub_review_split",
        {
            p_project: projectId,
            p_kind: "composition",
            p_entries: entries,
            p_previous: otherId,
        },
        resultId,
        { splitId: resultId },
    ],
    [
        "sign",
        { revisionId: otherId },
        "hub_review_sign",
        { p_revision: otherId },
        null,
        { ok: true },
    ],
];

for (const [
    index,
    [action, values, rpc, args, result, expected],
] of actions.entries()) {
    test(`POST ${action} maps only validated domain arguments (${index})`, async (t) => {
        environment(t);
        session(t);
        const calls = authorizedBackend(t, (url, options) => {
            assert.equal(url, backend + "/rest/v1/rpc/" + rpc);
            assert.equal(options.method, "POST");
            assert.deepEqual(JSON.parse(options.body), args);
            return result === null
                ? new Response(null, { status: 204 })
                : Response.json(result);
        });
        const response = await POST(
            request({
                accountId,
                action,
                ...values,
                injected: "not-forwarded",
                p_owner: otherId,
            }),
        );
        assert.equal(response.status, 200);
        assert.equal(
            response.headers.get("cache-control"),
            "private, no-store",
        );
        const body = await response.json();
        assert.deepEqual(body, expected);
        noCredentials(body);
        noCredentials([...response.headers]);
        assert.equal(calls.length, 2);
    });
}

for (const headers of [
    { origin: "https://attacker.example" },
    { origin: "" },
    { "content-type": "text/plain" },
]) {
    test(`POST rejects origin/JSON violations ${JSON.stringify(headers)}`, async (t) => {
        const fetch = t.mock.method(globalThis, "fetch", () =>
            assert.fail("No backend request expected"),
        );
        assert.equal(
            (await POST(request({ accountId, action: "list" }, headers)))
                .status,
            403,
        );
        assert.equal(fetch.mock.callCount(), 0);
    });
}

test("POST honors the configured canonical origin", async (t) => {
    environment(t);
    process.env.HACKSTAGE_ORIGIN = "https://canonical.example";
    const fetch = t.mock.method(globalThis, "fetch", () =>
        assert.fail("No backend request expected"),
    );
    assert.equal(
        (await POST(request({ accountId, action: "list" }))).status,
        403,
    );
    assert.equal(fetch.mock.callCount(), 0);
});

for (const data of [
    "{",
    "null",
    "[]",
    { action: "list" },
    { accountId, action: "unknown" },
    { accountId, action: "create", title: " " },
    {
        accountId,
        action: "member",
        projectId,
        role: "owner",
        userId: otherId,
        remove: false,
    },
    {
        accountId,
        action: "version",
        projectId,
        file: "../" + file,
        parentVersionId: null,
        summary: "",
        requestKey: otherId,
    },
    {
        accountId,
        action: "comment",
        versionId,
        body: "Hi",
        atMs: -1,
        endMs: null,
        parentId: null,
    },
    {
        accountId,
        action: "decide",
        versionId,
        decision: "approved",
        revision: -1,
    },
    {
        accountId,
        action: "split",
        projectId,
        kind: "master",
        entries: [],
        previousRevisionId: null,
    },
]) {
    test(`POST rejects invalid domain input ${JSON.stringify(data).slice(0, 100)}`, async (t) => {
        const fetch = t.mock.method(globalThis, "fetch", () =>
            assert.fail("No backend request expected"),
        );
        const response = await POST(request(data));
        assert.equal(response.status, 422);
        assert.equal(fetch.mock.callCount(), 0);
    });
}

test("POST rejects oversized advertised and actual bodies before parsing JSON", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", () =>
        assert.fail("No backend request expected"),
    );
    assert.equal(
        (
            await POST(
                request("{}", { "content-length": String(128 * 1024 + 1) }),
            )
        ).status,
        413,
    );
    let cancelled = false;
    const stream = new ReadableStream({
        start(controller) {
            controller.enqueue(new Uint8Array(64 * 1024));
            controller.enqueue(new Uint8Array(64 * 1024 + 1));
        },
        cancel() {
            cancelled = true;
        },
    });
    assert.equal(
        (await POST(request(stream, { "content-length": "2" }))).status,
        413,
    );
    assert.equal(cancelled, true);
    // This is under the character limit but over the byte limit.
    assert.equal(
        (await POST(request(JSON.stringify({ text: "é".repeat(70000) }))))
            .status,
        413,
    );
    assert.equal(fetch.mock.callCount(), 0);
});

test("POST permits a body exactly at the byte limit", async (t) => {
    environment(t);
    session(t);
    authorizedBackend(t, () => Response.json([]));
    const json = JSON.stringify({ accountId, action: "list" });
    const response = await POST(
        request(json + " ".repeat(128 * 1024 - Buffer.byteLength(json))),
    );
    assert.equal(response.status, 200);
});

test("POST reports missing configuration without contacting services", async (t) => {
    environment(t, false);
    const fetch = t.mock.method(globalThis, "fetch", () =>
        assert.fail("No backend request expected"),
    );
    assert.equal(
        (await POST(request({ accountId, action: "list" }))).status,
        503,
    );
    assert.equal(fetch.mock.callCount(), 0);
});

for (const signedIn of [false, true]) {
    test(`POST requires an identity matching accountId (signed in: ${signedIn})`, async (t) => {
        environment(t);
        session(t, signedIn ? { "hs-access": token } : {});
        const fetch = t.mock.method(globalThis, "fetch", async (url) => {
            assert.equal(url, backend + "/auth/v1/user");
            return Response.json({ ...user, id: otherId });
        });
        const response = await POST(request({ accountId, action: "list" }));
        assert.equal(response.status, 401);
        assert.equal(fetch.mock.callCount(), signedIn ? 1 : 0);
    });
}

const errorCases = [
    ["P0002", 400, 404],
    ["42501", 400, 403],
    ["22023", 400, 422],
    ["40001", 500, 409],
    ["23505", 409, 409],
    ["PGRST202", 404, 503],
    ["PGRST205", 404, 503],
    ["42P01", 500, 503],
    ["unknown", 401, 401],
    ["unknown", 403, 403],
    ["unknown", 429, 429],
    ["unknown", 500, 502],
];
for (const [code, upstreamStatus, expectedStatus] of errorCases) {
    test(`review RPC ${code}/${upstreamStatus} preserves sanitized status ${expectedStatus} through POST`, async (t) => {
        environment(t);
        session(t);
        authorizedBackend(t, () =>
            Response.json(
                {
                    code,
                    message: "private-database-message " + token,
                    details: key,
                    hint: "service-role-must-never-be-used",
                    error_description: "secret database constraint",
                },
                { status: upstreamStatus },
            ),
        );
        await assert.rejects(
            () => client().reviewRpc("hub_review_list", {}, token),
            (error) => {
                assert.ok(error instanceof HubError);
                assert.equal(error.status, expectedStatus);
                assert.doesNotMatch(
                    error.message,
                    /private-database|caller-jwt|sb_publishable|service-role|constraint/,
                );
                if (expectedStatus === 503)
                    assert.match(
                        error.message,
                        /db:media:setup.*db:review:setup/,
                    );
                return true;
            },
        );
        const response = await POST(request({ accountId, action: "list" }));
        assert.equal(response.status, expectedStatus);
        assert.doesNotMatch(
            await response.text(),
            /private-database|caller-jwt|sb_publishable|service-role|constraint/,
        );
    });
}

test("POST sanitizes unexpected transport errors", async (t) => {
    environment(t);
    session(t);
    t.mock.method(globalThis, "fetch", () => {
        throw new Error("private-network-details " + token);
    });
    const response = await POST(request({ accountId, action: "list" }));
    assert.equal(response.status, 503);
    assert.doesNotMatch(await response.text(), /private-network|caller-jwt/);
});

test("reviewRpc allowlists all and only the eleven exact function names", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", async () =>
        Response.json(resultId),
    );
    for (const name of [
        ...new Set(actions.map(([, , name]) => name)),
        "hub_review_media",
    ]) {
        assert.equal(await client().reviewRpc(name, {}, token), resultId);
        const [url, options] = fetch.mock.calls.at(-1).arguments;
        assert.equal(url, backend + "/rest/v1/rpc/" + name);
        assert.equal(options.headers.Authorization, "Bearer " + token);
        assert.equal(options.headers.apikey, key);
        assert.deepEqual(JSON.parse(options.body), {});
    }
    assert.equal(fetch.mock.callCount(), 11);
    for (const name of [
        "",
        "hub_review",
        "hub_review_list?x=1",
        "hub_review_list/other",
        "hub_review_list%00",
        "hub_review_list ",
        "HUB_REVIEW_LIST",
        "hub_delete_user",
        "../hub_profiles",
        "toString",
        "__proto__",
    ]) {
        await assert.rejects(
            () => client().reviewRpc(name, {}, token),
            (error) => error instanceof HubError && error.status === 422,
        );
    }
    await assert.rejects(
        () => client().reviewRpc("hub_review_list", {}, ""),
        (error) => error instanceof HubError && error.status === 401,
    );
    assert.equal(fetch.mock.callCount(), 11);
});

test("reviewMediaUrl signs only the scoped object with the server secret for 60 seconds", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", async () =>
        Response.json({ signedURL: signedPath + "?token=short-lived" }),
    );
    assert.equal(
        await client().reviewMediaUrl(token, otherId, file),
        backend + "/storage/v1" + signedPath + "?token=short-lived",
    );
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url, backend + "/storage/v1" + signedPath);
    assert.equal(options.method, "POST");
    assert.equal(Object.hasOwn(options.headers, "Authorization"), false);
    assert.equal(options.headers.apikey, mediaKey);
    assert.equal(options.cache, "no-store");
    assert.equal(JSON.stringify(options).includes(token), false);
    assert.equal(JSON.stringify(options).includes(key), false);
    assert.deepEqual(JSON.parse(options.body), { expiresIn: 60 });
});

test("reviewMediaUrl rejects traversal, unsupported objects and absent credentials before fetch", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", () =>
        assert.fail("Must not sign an invalid path"),
    );
    for (const [owner, mix] of [
        ["../" + otherId, file],
        [otherId + "/other", file],
        [otherId + "%2f..", file],
        [null, file],
        [otherId, "../" + file],
        [otherId, otherId + "/" + file],
        [otherId, file + "?download=1"],
        [otherId, file + "#fragment"],
        [otherId, file.replace(".wav", ".zip")],
        [otherId, file.replace(".wav", ".exe")],
        [otherId, file.replace(".wav", ".WAV")],
        [otherId, "%2e%2e%2f" + file],
        [otherId, null],
    ]) {
        await assert.rejects(
            () => client().reviewMediaUrl(token, owner, mix),
            (error) => error instanceof HubError && error.status === 404,
        );
    }
    await assert.rejects(
        () => client().reviewMediaUrl("", otherId, file),
        (error) => error instanceof HubError && error.status === 401,
    );
    assert.equal(fetch.mock.callCount(), 0);
});

for (const signedURL of [
    undefined,
    123,
    "https://attacker.example/" + file,
    "//attacker.example/" + file,
    signedPath + "/other?token=x",
    signedPath.replace(otherId, accountId) + "?token=x",
    signedPath.replace("hub-audio", "stems") + "?token=x",
    signedPath,
]) {
    test(`reviewMediaUrl rejects a mismatched upstream signing result ${String(signedURL)}`, async (t) => {
        t.mock.method(globalThis, "fetch", async () =>
            Response.json({ signedURL }),
        );
        await assert.rejects(
            () => client().reviewMediaUrl(token, otherId, file),
            (error) => error instanceof HubError && error.status === 502,
        );
    });
}

test("media GET authorizes the version before signing the linked owner's exact mix", async (t) => {
    environment(t);
    session(t);
    const calls = authorizedBackend(t, (url, options) => {
        if (url === backend + "/rest/v1/rpc/hub_review_media") {
            assert.deepEqual(JSON.parse(options.body), {
                p_version: versionId,
            });
            return Response.json({ owner_id: otherId, file });
        }
        assert.equal(url, backend + "/storage/v1" + signedPath);
        assert.deepEqual(JSON.parse(options.body), { expiresIn: 60 });
        return Response.json({ signedURL: signedPath + "?token=short-lived" });
    });
    const response = await GET(
        mediaRequest({
            "sec-fetch-site": "same-origin",
            Authorization: "Bearer forged-header-identity",
            "x-user-id": otherId,
        }),
        mediaParams(),
    );
    assert.equal(response.status, 307);
    assert.equal(
        response.headers.get("location"),
        backend + "/storage/v1" + signedPath + "?token=short-lived",
    );
    privateResponse(response);
    assert.equal(calls.length, 3);
});

for (const scenario of [
    "cross-site",
    "invalid-version",
    "no-config",
    "no-session",
]) {
    test(`media GET hides ${scenario} as an uncacheable 404`, async (t) => {
        environment(t, scenario !== "no-config");
        session(t, scenario === "no-session" ? {} : { "hs-access": token });
        const fetch = t.mock.method(globalThis, "fetch", () =>
            assert.fail("No backend request expected"),
        );
        const response = await GET(
            mediaRequest(
                scenario === "cross-site"
                    ? { "sec-fetch-site": "cross-site" }
                    : {},
            ),
            mediaParams(
                scenario === "invalid-version" ? "not-a-uuid" : versionId,
            ),
        );
        assert.equal(response.status, 404);
        assert.equal(response.headers.get("location"), null);
        privateResponse(response);
        assert.equal(fetch.mock.callCount(), 0);
    });
}

for (const code of ["P0002", "42501", "PGRST202"]) {
    test(`media GET never signs or reveals an unauthorized/missing version (${code})`, async (t) => {
        environment(t);
        session(t);
        const calls = authorizedBackend(t, (url) => {
            assert.equal(url, backend + "/rest/v1/rpc/hub_review_media");
            return Response.json(
                { code, message: "private-metadata" },
                { status: 403 },
            );
        });
        const response = await GET(mediaRequest(), mediaParams());
        assert.equal(response.status, 404);
        assert.equal(await response.text(), "");
        privateResponse(response);
        assert.equal(calls.length, 2);
    });
}

test("reviewMediaUrl rejects trailing line breaks and coercible non-string path segments", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", () =>
        assert.fail("Must not sign an invalid path"),
    );
    for (const [owner, mix] of [
        [otherId + "\n", file],
        [otherId + "\r\n", file],
        [otherId, file + "\n"],
        [otherId, file + "\r\n"],
        [[otherId], file],
        [otherId, [file]],
    ]) {
        await assert.rejects(
            () => client().reviewMediaUrl(token, owner, mix),
            (error) => error instanceof HubError && error.status === 404,
        );
    }
    assert.equal(fetch.mock.callCount(), 0);
});

test("media GET refreshes caller cookies but uses only the server secret for signing", async (t) => {
    environment(t);
    const writes = session(t, { "hs-refresh": "offline-refresh-token" });
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        calls.push(url);
        if (url === backend + "/auth/v1/token?grant_type=refresh_token") {
            assert.equal(options.headers.apikey, key);
            assert.equal(options.headers.Authorization, undefined);
            assert.deepEqual(JSON.parse(options.body), {
                refresh_token: "offline-refresh-token",
            });
            return Response.json({
                user,
                access_token: "renewed-jwt",
                refresh_token: "renewed-refresh",
                expires_in: 3600,
            });
        }
        if (url === backend + "/rest/v1/rpc/hub_review_media") {
            assert.equal(options.headers.apikey, key);
            assert.equal(options.headers.Authorization, "Bearer renewed-jwt");
            return Response.json({ owner_id: otherId, file });
        }
        assert.equal(url, backend + "/storage/v1" + signedPath);
        assert.equal(options.headers.apikey, mediaKey);
        assert.equal(Object.hasOwn(options.headers, "Authorization"), false);
        assert.equal(JSON.stringify(options).includes("renewed-jwt"), false);
        return Response.json({ signedURL: signedPath + "?token=short-lived" });
    });
    const response = await GET(mediaRequest(), mediaParams());
    assert.equal(response.status, 307);
    privateResponse(response);
    assert.equal(calls.length, 3);
    assert.deepEqual(
        writes.map(([name, value]) => [name, value]),
        [
            ["hs-access", "renewed-jwt"],
            ["hs-refresh", "renewed-refresh"],
        ],
    );
    for (const [, , options] of writes) {
        assert.equal(options.httpOnly, true);
        assert.equal(options.secure, true);
        assert.equal(options.sameSite, "lax");
    }
});

test("media GET hides a privileged Storage signing failure after caller RPC authorization", async (t) => {
    environment(t);
    session(t);
    const calls = authorizedBackend(t, (url) =>
        url === backend + "/rest/v1/rpc/hub_review_media"
            ? Response.json({ owner_id: otherId, file })
            : Response.json(
                  {
                      message: "private-storage-policy " + mediaKey,
                      details: legacyMediaKey,
                  },
                  { status: 403 },
              ),
    );
    const response = await GET(mediaRequest(), mediaParams());
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("location"), null);
    assert.equal(await response.text(), "");
    privateResponse(response);
    assert.equal(calls.length, 3);
});

test("media GET rejects a malformed linked object before reaching Storage", async (t) => {
    environment(t);
    session(t);
    const calls = authorizedBackend(t, () =>
        Response.json({ owner_id: otherId, file: "../" + file }),
    );
    const response = await GET(mediaRequest(), mediaParams());
    assert.equal(response.status, 404);
    privateResponse(response);
    assert.equal(calls.length, 2);
});

test("ordinary auth, account data and own-file signing never use the media key", async (t) => {
    const ownPath = "/object/sign/hub-audio/" + accountId + "/" + file;
    const profile = {
        display_name: "Caller",
        roles: ["Artist"],
        genre: "",
        bio: "",
    };
    const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(options.headers.apikey, key);
        assert.equal(JSON.stringify(options).includes(mediaKey), false);
        assert.equal(JSON.stringify(options).includes(legacyMediaKey), false);
        if (url === backend + "/auth/v1/token?grant_type=password") {
            assert.equal(options.headers.Authorization, undefined);
            return Response.json({
                access_token: token,
                refresh_token: "offline-refresh",
                expires_in: 3600,
            });
        }
        assert.equal(options.headers.Authorization, "Bearer " + token);
        if (url.startsWith(backend + "/rest/v1/hub_profiles?"))
            return Response.json([profile]);
        if (url.startsWith(backend + "/rest/v1/hub_audio?"))
            return Response.json([]);
        assert.equal(url, backend + "/storage/v1" + ownPath);
        return Response.json({ signedURL: ownPath + "?token=own-file" });
    });
    const api = client();
    assert.deepEqual(
        await api.authenticate(user.email, "offline-password", false),
        { ok: true },
    );
    const account = await api.account(user, token);
    assert.deepEqual(account, { ...user, profile });
    noCredentials({ configured: true, google: false, account });
    assert.deepEqual(await api.library(token), []);
    assert.equal(
        await api.signedUrl(user, token, file, false),
        backend + "/storage/v1" + ownPath + "?token=own-file",
    );
    assert.equal(fetch.mock.callCount(), 4);
});

test("reviewMediaUrl fails with actionable 503 before signing without a server key", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", () =>
        assert.fail("No signing without a server-only media key"),
    );
    await assert.rejects(
        () =>
            client({ mediaKey: undefined }).reviewMediaUrl(
                token,
                otherId,
                file,
            ),
        (error) => {
            assert.ok(error instanceof HubError);
            assert.equal(error.status, 503);
            assert.match(error.message, /server-only SUPABASE_SECRET_KEY/);
            assert.match(error.message, /SUPABASE_SERVICE_ROLE_KEY/);
            noCredentials(error.message);
            return true;
        },
    );
    assert.equal(fetch.mock.callCount(), 0);
});

test("media GET without a server key authorizes as the caller but never signs", async (t) => {
    environment(t);
    delete process.env.SUPABASE_SECRET_KEY;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    session(t);
    const calls = authorizedBackend(t, (url) => {
        assert.equal(url, backend + "/rest/v1/rpc/hub_review_media");
        return Response.json({ owner_id: otherId, file });
    });
    const response = await GET(mediaRequest(), mediaParams());
    assert.equal(response.status, 404);
    assert.equal(await response.text(), "");
    assert.equal(response.headers.get("location"), null);
    privateResponse(response);
    assert.equal(calls.length, 2);
});

test("media GET supports a legacy server JWT only for exact Storage signing", async (t) => {
    environment(t);
    delete process.env.SUPABASE_SECRET_KEY;
    session(t);
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        calls.push(url);
        if (url === backend + "/storage/v1" + signedPath) {
            assert.deepEqual(calls.slice(0, 2), [
                backend + "/auth/v1/user",
                backend + "/rest/v1/rpc/hub_review_media",
            ]);
            assert.equal(options.headers.apikey, legacyMediaKey);
            assert.equal(
                options.headers.Authorization,
                "Bearer " + legacyMediaKey,
            );
            assert.equal(JSON.stringify(options).includes(token), false);
            assert.deepEqual(JSON.parse(options.body), { expiresIn: 60 });
            return Response.json({
                signedURL: signedPath + "?token=short-lived",
            });
        }
        assert.equal(options.headers.apikey, key);
        assert.equal(options.headers.Authorization, "Bearer " + token);
        assert.equal(JSON.stringify(options).includes(legacyMediaKey), false);
        if (url === backend + "/auth/v1/user") return Response.json(user);
        assert.equal(url, backend + "/rest/v1/rpc/hub_review_media");
        assert.deepEqual(JSON.parse(options.body), { p_version: versionId });
        return Response.json({ owner_id: otherId, file });
    });
    const response = await GET(mediaRequest(), mediaParams());
    assert.equal(response.status, 307);
    assert.equal(
        response.headers.get("location"),
        backend + "/storage/v1" + signedPath + "?token=short-lived",
    );
    privateResponse(response);
    assert.equal(calls.length, 3);
});

test("media GET with rejected caller identity never reaches RPC or privileged signing", async (t) => {
    environment(t);
    session(t);
    const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(url, backend + "/auth/v1/user");
        assert.equal(options.headers.apikey, key);
        assert.equal(options.headers.Authorization, "Bearer " + token);
        return Response.json(
            { message: "private-identity " + mediaKey },
            { status: 401 },
        );
    });
    const response = await GET(mediaRequest(), mediaParams());
    assert.equal(response.status, 404);
    assert.equal(await response.text(), "");
    privateResponse(response);
    assert.equal(fetch.mock.callCount(), 1);
});

for (const status of [401, 403, 429, 500]) {
    test(`privileged signing failure ${status} never discloses upstream credentials`, async (t) => {
        t.mock.method(globalThis, "fetch", async () =>
            Response.json(
                {
                    message: "private-storage " + mediaKey,
                    details: legacyMediaKey,
                    hint: token,
                },
                { status },
            ),
        );
        await assert.rejects(
            () => client().reviewMediaUrl(token, otherId, file),
            (error) => {
                assert.ok(error instanceof HubError);
                assert.equal(error.status, status === 429 ? 429 : 502);
                noCredentials(error.message);
                assert.doesNotMatch(error.message, /private-storage/);
                return true;
            },
        );
    });
}

test("privileged signing sanitizes network errors containing credentials", async (t) => {
    t.mock.method(globalThis, "fetch", async () => {
        throw new Error(mediaKey + " " + legacyMediaKey);
    });
    await assert.rejects(
        () => client().reviewMediaUrl(token, otherId, file),
        (error) => {
            assert.ok(error instanceof HubError);
            assert.equal(error.status, 503);
            noCredentials(error.message);
            return true;
        },
    );
});

test("reviewRequest preserves account/action, no-store and abort signal", async (t) => {
    const controller = new AbortController();
    const fetch = t.mock.method(globalThis, "fetch", async () =>
        Response.json({ projects: [] }),
    );
    assert.deepEqual(
        await reviewRequest(
            accountId,
            "list",
            { accountId: otherId, action: "sign", extra: true },
            controller.signal,
        ),
        { projects: [] },
    );
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url, "/api/review");
    assert.equal(options.method, "POST");
    assert.equal(options.cache, "no-store");
    assert.equal(options.signal, controller.signal);
    assert.equal(options.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(options.body), {
        accountId,
        action: "list",
        extra: true,
    });
});

for (const status of [401, 403, 404, 409, 422, 503]) {
    test(`reviewRequest exposes ReviewError.status ${status} and signals only 401 session changes`, async (t) => {
        const window = new EventTarget();
        const previous = globalThis.window;
        globalThis.window = window;
        t.after(() => {
            if (previous === undefined) delete globalThis.window;
            else globalThis.window = previous;
        });
        let changes = 0;
        window.addEventListener("hub-session", () => changes++);
        t.mock.method(globalThis, "fetch", async () =>
            Response.json({ error: "Review unavailable" }, { status }),
        );
        await assert.rejects(
            () => reviewRequest(accountId, "list"),
            (error) => {
                assert.ok(error instanceof ReviewError);
                assert.equal(error.status, status);
                assert.equal(error.message, "Review unavailable");
                return true;
            },
        );
        assert.equal(changes, status === 401 ? 1 : 0);
    });
}

test("reviewRequest retains an HTTP error status when the response is not JSON", async (t) => {
    t.mock.method(
        globalThis,
        "fetch",
        async () => new Response("private proxy page", { status: 502 }),
    );
    await assert.rejects(
        () => reviewRequest(accountId, "list"),
        (error) => {
            assert.ok(error instanceof ReviewError);
            assert.equal(error.status, 502);
            assert.doesNotMatch(error.message, /private proxy/);
            return true;
        },
    );
});

test("reviewRequest propagates abort errors without a spurious HTTP status", async (t) => {
    const error = new DOMException("Aborted", "AbortError");
    t.mock.method(globalThis, "fetch", async () => {
        throw error;
    });
    await assert.rejects(() => reviewRequest(accountId, "list"), error);
});

test("reviewTrack uses stable review identity, authenticated media and millisecond duration", () => {
    const project = { id: projectId, title: "Night mix" };
    const version = { id: versionId, version_no: 3, duration_ms: 123456 };
    assert.deepEqual(reviewTrack(project, version), {
        id: "review:" + versionId,
        src: "/api/review/audio/" + versionId,
        title: "Night mix · v3",
        duration: 123.456,
        credits: [],
        cover: "/art/6.webp",
        reviewProjectId: projectId,
        reviewVersionId: versionId,
    });
});
