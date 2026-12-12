import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { HubError, Supabase } from "../lib/supabase.ts";
import { ConnectError, connectRequest } from "../lib/connect-client.ts";
import { sampleConnectListings } from "../lib/connect.ts";

// Exercise the actual route and Supabase transport offline. Only Next's cookie context
// and the optional DNA provider are seams; auth verification and RPC mapping remain real.
const cookieKey = Symbol.for("hackstage.connect.test.cookies");
const providerKey = Symbol.for("hackstage.connect.test.provider");
const adapterUrl = new URL("../lib/connect-recommendations.ts", import.meta.url)
    .href;
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "next/headers")
            return {
                shortCircuit: true,
                url:
                    "data:text/javascript," +
                    encodeURIComponent(
                        'export async function cookies() { return globalThis[Symbol.for("hackstage.connect.test.cookies")] }',
                    ),
            };
        if (specifier === "server-only")
            return { shortCircuit: true, url: "data:text/javascript,export{}" };
        if (specifier === "../../../lib/connect-recommendations")
            return {
                shortCircuit: true,
                url:
                    "data:text/javascript," +
                    encodeURIComponent(
                        `import { getDnaCandidates as real } from ${JSON.stringify(adapterUrl)};
       export async function getDnaCandidates(id) { const provider = globalThis[Symbol.for("hackstage.connect.test.provider")]; return provider ? provider(id) : real(id) }`,
                    ),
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
const { POST } = await import("../app/api/connect/route.ts");
const { getDnaCandidates } = await import(adapterUrl);
hooks.deregister();

const origin = "https://hub.example";
const backend = "https://example.supabase.co";
const key = "sb_publishable_connect_test";
const secret = "sb_secret_never_for_connect";
const token = "verified-caller-jwt";
const accountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const resourceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const resultId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const user = { id: accountId, email: "caller@example.com" };
const config = { url: backend, key, google: false, mediaKey: secret };
const publicListing = {
    ...sampleConnectListings[0],
    id: resourceId,
    owner_id: otherId,
};
const ownListing = {
    ...sampleConnectListings[1],
    id: resultId,
    owner_id: accountId,
    approved: false,
};
const directory = {
    listings: [publicListing],
    saved: [resourceId],
    dismissed: [],
    blocked: [],
    own: [ownListing],
};
const publication = Object.fromEntries(
    [
        "kind",
        "title",
        "description",
        "role",
        "genre",
        "language",
        "location",
        "service_type",
        "rate",
        "availability",
        "hidden",
        "cleared",
        "excerpt",
    ].map((field) => [field, { ...publicListing, cleared: true }[field]]),
);
const introduction = {
    listingId: resourceId,
    role: "Vocalist",
    scope: "Record harmonies",
    date: "2027-01-20",
    budget: null,
    excerpt: null,
    requestKey: resultId,
};
const send = {
    threadId: resourceId,
    body: "Hello",
    attachment: null,
    requestKey: resultId,
};
const client = () => new Supabase(config, { get() {}, set() {} }, origin);

function environment(t, configured = true) {
    const names = [
        "NEXT_PUBLIC_SUPABASE_URL",
        "SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SECRET_KEY",
        "SUPABASE_SERVICE_ROLE_KEY",
        "HACKSTAGE_ORIGIN",
    ];
    const previous = names.map((name) => [name, process.env[name]]);
    for (const name of names) delete process.env[name];
    if (configured) {
        process.env.NEXT_PUBLIC_SUPABASE_URL = backend;
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = key;
    }
    process.env.SUPABASE_SECRET_KEY = secret;
    t.after(() => {
        for (const [name, value] of previous) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });
}
function session(t, values = { "hs-access": token }) {
    const previous = globalThis[cookieKey];
    const writes = [];
    globalThis[cookieKey] = {
        get: (name) => (values[name] ? { value: values[name] } : undefined),
        set: (...args) => writes.push(args),
    };
    t.after(() => {
        if (previous === undefined) delete globalThis[cookieKey];
        else globalThis[cookieKey] = previous;
    });
    return writes;
}
function provider(t, callback) {
    const previous = globalThis[providerKey];
    globalThis[providerKey] = callback;
    t.after(() => {
        if (previous === undefined) delete globalThis[providerKey];
        else globalThis[providerKey] = previous;
    });
}
function request(data = { accountId, action: "directory" }, headers = {}) {
    const body =
        typeof data === "string" ||
        data instanceof ReadableStream ||
        data instanceof Uint8Array
            ? data
            : JSON.stringify(data);
    const req = new Request(origin + "/api/connect", {
        method: "POST",
        headers: { origin, "content-type": "application/json", ...headers },
        body,
        ...(body instanceof ReadableStream && { duplex: "half" }),
    });
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    return req;
}
function privateResponse(response) {
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    assert.equal(response.headers.has("access-control-allow-origin"), false);
}
function noSecrets(value) {
    const text = typeof value === "string" ? value : JSON.stringify(value);
    for (const credential of [key, secret, token, "private-database-detail"])
        assert.equal(
            text.includes(credential),
            false,
            "Credentials/database details must not reach responses",
        );
}
function authorizedBackend(t, respond) {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        calls.push([url, options]);
        assert.equal(options.cache, "no-store");
        assert.equal(options.headers.apikey, key);
        assert.equal(options.headers.Authorization, "Bearer " + token);
        assert.equal(JSON.stringify(options).includes(secret), false);
        if (url === backend + "/auth/v1/user") return Response.json(user);
        assert.equal(url, backend + "/rest/v1/rpc/hub_connect");
        assert.equal(options.method, "POST");
        return respond(url, options);
    });
    return calls;
}

const actions = [
    ["directory", {}, directory, { ...directory, recommendations: [] }],
    ["publish", { listing: publication }, { listing: ownListing }],
    ...["save", "dismiss", "unsave", "restore"].map((kind) => [
        "preference",
        { listingId: resourceId, kind },
        { ok: true },
    ]),
    ["block", { userId: otherId, blocked: true }, { ok: true }],
    ["block", { userId: otherId, blocked: false }, { ok: true }],
    ["report", { userId: otherId, reason: "Unwanted contact" }, { ok: true }],
    [
        "report",
        { userId: otherId, threadId: resourceId, reason: "Unwanted contact" },
        { ok: true },
    ],
    ["introduce", introduction, { requestId: resultId }],
    ["inbox", {}, { requests: [], threads: [], unread: 0 }],
    [
        "respond",
        { requestId: resourceId, decision: "accept" },
        { threadId: resultId, status: "accepted" },
    ],
    [
        "respond",
        { requestId: resourceId, decision: "decline" },
        { threadId: null, status: "declined" },
    ],
    [
        "respond",
        { requestId: resourceId, decision: "cancel" },
        { threadId: null, status: "cancelled" },
    ],
    [
        "respond",
        { requestId: resourceId, decision: "accept" },
        { threadId: null, status: "expired" },
    ],
    [
        "thread",
        { threadId: resourceId },
        {
            thread: {
                id: resourceId,
                peer_id: otherId,
                peer_name: "Peer",
                updated_at: "2026-12-12T00:00:00Z",
                unread: 0,
                muted: false,
                last_message: null,
            },
            messages: [],
        },
    ],
    ["send", send, { messageId: resultId }],
    [
        "read",
        { threadId: resourceId, messageIds: [resultId, otherId] },
        { ok: true },
    ],
    ["mute", { threadId: resourceId, muted: true }, { ok: true }],
    ["alerts", {}, { alerts: [], emailOptIn: false, unread: 0 }],
    ["alertRead", { alertId: null }, { ok: true }],
    ["alertRead", { alertId: resourceId }, { ok: true }],
    ["emailPreference", { enabled: true }, { ok: true }],
    [
        "openAlert",
        { alertId: resourceId },
        { href: "/messages?thread=" + resultId },
    ],
];
for (const [
    index,
    [action, values, result, expected = result],
] of actions.entries()) {
    test(`POST ${action} sends only sanitized fields to the single caller-JWT RPC (${index})`, async (t) => {
        environment(t);
        session(t);
        const calls = authorizedBackend(t, (_url, options) => {
            assert.deepEqual(JSON.parse(options.body), {
                p_action: action,
                p_data: values,
            });
            return Response.json(result);
        });
        const response = await POST(
            request({
                accountId,
                action,
                ...values,
                ...(action === "publish" && {
                    listing: {
                        ...values.listing,
                        approved: true,
                        owner_id: otherId,
                        projectId: resourceId,
                        file: "mix.wav",
                    },
                }),
                p_action: "delete",
                p_data: { admin: true },
                p_owner: otherId,
                projectId: otherId,
                privateExcerpt: "private",
                token: "forged",
                recommendations: [{ id: resultId, score: 100 }],
            }),
        );
        assert.equal(response.status, 200);
        privateResponse(response);
        const body = await response.json();
        assert.deepEqual(body, expected);
        noSecrets(body);
        assert.equal(calls.length, 2);
    });
}

for (const headers of [
    { origin: "https://attacker.example" },
    { origin: "null" },
    { origin: "" },
    { "content-type": "text/plain" },
    { "content-type": "application/jsonp" },
    { "sec-fetch-site": "cross-site" },
]) {
    test(`POST rejects unsafe origin/media type ${JSON.stringify(headers)}`, async (t) => {
        t.mock.method(globalThis, "fetch", () =>
            assert.fail("Backend must not be contacted"),
        );
        const response = await POST(request(undefined, headers));
        assert.equal(response.status, 403);
        privateResponse(response);
    });
}

test("POST honors the configured canonical origin instead of a different request host", async (t) => {
    environment(t);
    session(t);
    process.env.HACKSTAGE_ORIGIN = "https://canonical.example";
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("Backend must not be contacted"),
    );
    assert.equal((await POST(request())).status, 403);
});

for (const data of [
    "{",
    "null",
    "[]",
    {},
    { accountId, action: "hub_connect" },
    {
        accountId,
        action: "send",
        ...send,
        attachment: "https://private.example/mix.wav",
    },
    {
        accountId,
        action: "send",
        ...send,
        attachment: { projectId: resourceId, excerpt: "private" },
    },
    {
        accountId,
        action: "publish",
        listing: { ...publication, excerpt: resourceId },
    },
    { accountId, action: "introduce", ...introduction, date: "2027-02-29" },
    { accountId, action: "mute", threadId: resourceId, muted: "false" },
]) {
    test(`POST rejects malformed or private-project input ${JSON.stringify(data).slice(0, 70)}`, async (t) => {
        t.mock.method(globalThis, "fetch", () =>
            assert.fail("Backend must not be contacted"),
        );
        const response = await POST(request(data));
        assert.equal(response.status, 422);
        privateResponse(response);
    });
}

test("POST read rejects absent, empty, duplicate, invalid and over-limit message IDs before transport", async (t) => {
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("Backend must not be contacted"),
    );
    const overLimit = Array.from(
        { length: 301 },
        (_, index) =>
            "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
    );
    for (const messageIds of [
        undefined,
        null,
        [],
        resultId,
        {},
        [resultId, resultId],
        [resultId, resultId.toUpperCase()],
        [resultId, "invalid"],
        [resultId + "\n"],
        overLimit,
    ]) {
        const response = await POST(
            request({
                accountId,
                action: "read",
                threadId: resourceId,
                messageIds,
            }),
        );
        assert.equal(response.status, 422);
        privateResponse(response);
    }
});

test("POST read forwards exactly the fetched snapshot, including the 300-ID boundary", async (t) => {
    environment(t);
    session(t);
    const messageIds = Array.from(
        { length: 300 },
        (_, index) =>
            "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
    );
    const calls = authorizedBackend(t, (_url, options) => {
        assert.deepEqual(JSON.parse(options.body), {
            p_action: "read",
            p_data: { threadId: resourceId, messageIds },
        });
        return Response.json({ ok: true });
    });
    const response = await POST(
        request({
            accountId,
            action: "read",
            threadId: resourceId,
            messageIds,
            all: true,
            before: "2099-01-01",
            incomingOnly: false,
            _connect_error: { code: "P0429" },
        }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    privateResponse(response);
    assert.equal(calls.length, 2);
});

test("POST bounds advertised, absent-length, lying-length and multibyte streamed bodies at 32 KiB", async (t) => {
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("Backend must not be contacted"),
    );
    const advertised = await POST(
        request("{}", { "content-length": String(32 * 1024 + 1) }),
    );
    assert.equal(advertised.status, 413);
    privateResponse(advertised);
    for (const headers of [{}, { "content-length": "2" }]) {
        let cancelled = false;
        const stream = new ReadableStream({
            start(controller) {
                controller.enqueue(new Uint8Array(16 * 1024));
                controller.enqueue(new Uint8Array(16 * 1024 + 1));
            },
            cancel() {
                cancelled = true;
            },
        });
        const response = await POST(request(stream, headers));
        assert.equal(response.status, 413);
        privateResponse(response);
        assert.equal(cancelled, true);
    }
    assert.equal(
        (await POST(request(JSON.stringify({ text: "é".repeat(17000) }))))
            .status,
        413,
    );
});

test("POST accepts the exact byte boundary and JSON content type parameters", async (t) => {
    environment(t);
    session(t);
    authorizedBackend(t, () => Response.json(directory));
    const json = JSON.stringify({ accountId, action: "directory" });
    const response = await POST(
        request(json + " ".repeat(32 * 1024 - Buffer.byteLength(json)), {
            "content-type": "Application/JSON; charset=utf-8",
        }),
    );
    assert.equal(response.status, 200);
});

test("POST rejects invalid UTF-8 and failed request streams with a private 422", async (t) => {
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("Backend must not be contacted"),
    );
    for (const body of [
        new Uint8Array([0xff, 0xfe]),
        new ReadableStream({
            start(controller) {
                controller.error(new Error("private-stream-error"));
            },
        }),
    ]) {
        const response = await POST(request(body));
        assert.equal(response.status, 422);
        privateResponse(response);
        assert.doesNotMatch(await response.text(), /private-stream-error/);
    }
});

test("POST returns actionable configuration 503 without contacting any service", async (t) => {
    environment(t, false);
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("Backend must not be contacted"),
    );
    const response = await POST(request());
    assert.equal(response.status, 503);
    privateResponse(response);
    assert.match((await response.json()).error, /npm run db:connect:setup/);
});

for (const signedIn of [true, false]) {
    test(`POST requires accountId to match the verified session (signed in: ${signedIn})`, async (t) => {
        environment(t);
        session(t, signedIn ? { "hs-access": token } : {});
        const fetch = t.mock.method(globalThis, "fetch", async (url) => {
            assert.equal(url, backend + "/auth/v1/user");
            return Response.json({ ...user, id: otherId });
        });
        const response = await POST(
            request({ accountId, action: "directory", userId: accountId }),
        );
        assert.equal(response.status, 401);
        privateResponse(response);
        assert.equal(fetch.mock.callCount(), signedIn ? 1 : 0);
    });
}

test("POST refreshes cookies and forwards only the refreshed caller JWT, never the server secret", async (t) => {
    environment(t);
    const writes = session(t, {
        "hs-access": "expired",
        "hs-refresh": "refresh-cookie",
    });
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        calls.push(url);
        assert.equal(options.headers.apikey, key);
        assert.equal(JSON.stringify(options).includes(secret), false);
        if (url === backend + "/auth/v1/user")
            return Response.json({ message: "expired" }, { status: 401 });
        if (url === backend + "/auth/v1/token?grant_type=refresh_token") {
            assert.deepEqual(JSON.parse(options.body), {
                refresh_token: "refresh-cookie",
            });
            return Response.json({
                access_token: token,
                refresh_token: "renewed-refresh",
                expires_in: 3600,
                user,
            });
        }
        assert.equal(url, backend + "/rest/v1/rpc/hub_connect");
        assert.equal(options.headers.Authorization, "Bearer " + token);
        return Response.json(directory);
    });
    const response = await POST(request());
    assert.equal(response.status, 200);
    assert.equal(calls.length, 3);
    assert.deepEqual(
        writes.map(([name]) => name),
        ["hs-access", "hs-refresh"],
    );
    for (const [, , options] of writes) {
        assert.equal(options.httpOnly, true);
        assert.equal(options.secure, true);
        assert.equal(options.sameSite, "lax");
    }
});

const errors = [
    ["22023", 400, 422],
    ["P0002", 400, 404],
    ["42501", 400, 403],
    ["40001", 500, 409],
    ["23505", 409, 409],
    ["53300", 500, 429],
    ["P0429", 400, 429],
    ["54000", 500, 429],
    ...["PGRST202", "PGRST205", "PGRST204", "42P01", "42703", "42883"].map(
        (code) => [code, 404, 503],
    ),
    ["unknown", 401, 401],
    ["unknown", 403, 403],
    ["unknown", 429, 429],
    ["unknown", 500, 502],
];
for (const [code, upstreamStatus, expectedStatus] of errors) {
    test(`POST maps SQL ${code} / HTTP ${upstreamStatus} to sanitized ${expectedStatus}`, async (t) => {
        environment(t);
        session(t);
        authorizedBackend(t, () =>
            Response.json(
                {
                    code,
                    message: "private-database-detail " + token,
                    details: key,
                    hint: secret,
                },
                { status: upstreamStatus },
            ),
        );
        await assert.rejects(
            () => client().connectRpc("directory", {}, token),
            (error) => {
                assert.ok(error instanceof HubError);
                assert.equal(error.status, expectedStatus);
                noSecrets(error.message);
                if (expectedStatus === 503)
                    assert.match(error.message, /npm run db:connect:setup/);
                return true;
            },
        );
        const response = await POST(request());
        assert.equal(response.status, expectedStatus);
        privateResponse(response);
        noSecrets(await response.text());
    });
}

for (const [code, , expectedStatus] of errors.filter(
    ([code]) => code !== "unknown",
)) {
    test(`connectRpc and POST map HTTP-200 sentinel ${code} identically to HTTP SQL errors`, async (t) => {
        environment(t);
        session(t);
        const fetch = t.mock.method(globalThis, "fetch", async () =>
            Response.json({ code }, { status: 500 }),
        );
        let httpError;
        await assert.rejects(
            () => client().connectRpc("inbox", {}, token),
            (error) => {
                httpError = error;
                assert.ok(error instanceof HubError);
                assert.equal(error.status, expectedStatus);
                return true;
            },
        );
        fetch.mock.restore();
        authorizedBackend(t, () => Response.json({ _connect_error: { code } }));
        await assert.rejects(
            () => client().connectRpc("inbox", {}, token),
            (error) => {
                assert.ok(error instanceof HubError);
                assert.equal(error.status, httpError.status);
                assert.equal(error.message, httpError.message);
                noSecrets(error.message);
                return true;
            },
        );
        // A non-directory action would otherwise pass the sentinel straight through.
        for (const action of ["inbox", "directory", "send"]) {
            const response = await POST(
                request({
                    accountId,
                    action,
                    ...(action === "send" ? send : {}),
                }),
            );
            assert.equal(response.status, expectedStatus);
            privateResponse(response);
            const body = await response.json();
            assert.deepEqual(body, { error: httpError.message });
            assert.doesNotMatch(JSON.stringify(body), /_connect_error/);
            noSecrets(body);
        }
    });
}

const malformedSentinels = [
    { _connect_error: null },
    { _connect_error: false },
    { _connect_error: "22023" },
    { _connect_error: [] },
    { _connect_error: {} },
    { _connect_error: { code: null } },
    { _connect_error: { code: 22023 } },
    ...[
        "unknown",
        "P0001",
        "22023\n",
        "22023 ",
        "p0429",
        "__proto__",
        token,
        secret,
    ].map((code) => ({ _connect_error: { code } })),
    {
        _connect_error: {
            code: "22023",
            message: "private-database-detail " + token,
            details: key,
            hint: secret,
        },
    },
    { _connect_error: { code: "22023" }, listing: { private: secret } },
    [{ _connect_error: { code: "22023" } }],
    { data: { _connect_error: { code: "22023" } } },
];
for (const [index, sentinel] of malformedSentinels.entries()) {
    test(`connectRpc and POST fail closed without leaking malformed sentinel (${index})`, async (t) => {
        environment(t);
        session(t);
        authorizedBackend(t, () => Response.json(sentinel));
        await assert.rejects(
            () => client().connectRpc("inbox", {}, token),
            (error) => {
                assert.ok(error instanceof HubError);
                assert.equal(error.status, 503);
                assert.equal(
                    error.message,
                    "The Connect service is unavailable. Try again shortly.",
                );
                noSecrets(error.message);
                return true;
            },
        );
        const response = await POST(request({ accountId, action: "inbox" }));
        assert.equal(response.status, 503);
        privateResponse(response);
        const body = await response.json();
        assert.deepEqual(body, {
            error: "The Connect service is unavailable. Try again shortly.",
        });
        assert.doesNotMatch(
            JSON.stringify(body),
            /_connect_error|listing|private/,
        );
        noSecrets(body);
    });
}

test("connectRpc preserves ordinary successful data and literal sentinel text in messages", async (t) => {
    const result = {
        thread: { id: resourceId },
        messages: [{ body: "The literal token _connect_error is plain text." }],
    };
    t.mock.method(globalThis, "fetch", async () => Response.json(result));
    assert.deepEqual(
        await client().connectRpc("thread", { threadId: resourceId }, token),
        result,
    );
});

test("POST sanitizes non-JSON upstream errors and unexpected transport errors", async (t) => {
    environment(t);
    session(t);
    const fetch = t.mock.method(globalThis, "fetch", async (url) => {
        if (url === backend + "/auth/v1/user") return Response.json(user);
        return new Response("private-database-detail " + token, {
            status: 500,
        });
    });
    let response = await POST(request());
    assert.equal(response.status, 502);
    noSecrets(await response.text());
    fetch.mock.mockImplementation(() => {
        throw new Error("private-database-detail " + secret);
    });
    response = await POST(request());
    assert.equal(response.status, 503);
    privateResponse(response);
    noSecrets(await response.text());
});

test("connectRpc allowlists exact domain actions and always uses the single fixed function URL", async (t) => {
    const fetch = t.mock.method(globalThis, "fetch", async () =>
        Response.json({ ok: true }),
    );
    const allowed = [...new Set(actions.map(([action]) => action))];
    for (const action of allowed) {
        assert.deepEqual(await client().connectRpc(action, {}, token), {
            ok: true,
        });
        const [url, options] = fetch.mock.calls.at(-1).arguments;
        assert.equal(url, backend + "/rest/v1/rpc/hub_connect");
        assert.equal(options.headers.apikey, key);
        assert.equal(options.headers.Authorization, "Bearer " + token);
        assert.equal(JSON.stringify(options).includes(secret), false);
        assert.deepEqual(JSON.parse(options.body), {
            p_action: action,
            p_data: {},
        });
    }
    assert.equal(allowed.length, 16);
    for (const action of [
        "",
        "hub_connect",
        "hub_review_list",
        "../hub_profiles",
        "directory?x=1",
        "directory/x",
        "directory ",
        "DIRECTORY",
        "toString",
        "__proto__",
    ])
        await assert.rejects(
            () => client().connectRpc(action, {}, token),
            (error) => error instanceof HubError && error.status === 422,
        );
    for (const credential of ["", "   "])
        await assert.rejects(
            () => client().connectRpc("directory", {}, credential),
            (error) => error instanceof HubError && error.status === 401,
        );
    assert.equal(fetch.mock.callCount(), allowed.length);
});

test("DNA adapter is an offline empty seam and makes no network requests", async (t) => {
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("No DNA network endpoint exists"),
    );
    assert.deepEqual(await getDnaCandidates(accountId), []);
});

test("directory intersects DNA candidates with authorized visible listings and returns no scores", async (t) => {
    environment(t);
    session(t);
    const rows = [
        publicListing,
        { ...publicListing, id: "hidden", hidden: true },
        { ...publicListing, id: "unapproved", approved: false },
        { ...publicListing, id: "blocked", owner_id: resultId },
        { ...publicListing, id: "dismissed" },
        { ...publicListing, id: "uncleared", kind: "beat", cleared: false },
    ];
    authorizedBackend(t, () =>
        Response.json({
            ...directory,
            listings: rows,
            blocked: [resultId],
            dismissed: ["dismissed"],
        }),
    );
    provider(t, (id) => {
        assert.equal(id, accountId);
        return [...rows, { id: "not-authorized" }].map((row) => ({
            id: row.id,
            reasons: ["Shared warm textures", "99% match"],
            score: 99,
            privateProject: "never return",
        }));
    });
    const response = await POST(request());
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.listings, [publicListing]);
    assert.deepEqual(body.own, [ownListing]);
    assert.deepEqual(body.recommendations, [
        { id: resourceId, reasons: ["Shared warm textures"] },
    ]);
    assert.doesNotMatch(
        JSON.stringify(body.recommendations),
        /score|%|privateProject|not-authorized/,
    );
});

test("directory preserves opaque preference IDs for unavailable listings without recommending or exposing them", async (t) => {
    environment(t);
    session(t);
    const unavailable = [
        { ...publicListing, id: resultId, hidden: true },
        { ...publicListing, id: otherId, approved: false },
        { ...publicListing, id: accountId, owner_id: resultId },
    ];
    const saved = [resourceId, resultId, accountId];
    const dismissed = [otherId];
    authorizedBackend(t, () =>
        Response.json({
            ...directory,
            listings: [publicListing, ...unavailable],
            saved,
            dismissed,
            blocked: [resultId],
        }),
    );
    provider(t, () =>
        unavailable.map(({ id }) => ({
            id,
            reasons: ["Must not bypass visibility"],
        })),
    );
    const response = await POST(request());
    assert.equal(response.status, 200);
    privateResponse(response);
    const body = await response.json();
    assert.deepEqual(body.saved, saved);
    assert.deepEqual(body.dismissed, dismissed);
    assert.deepEqual(body.listings, [publicListing]);
    assert.deepEqual(body.recommendations, []);
});

test("optional DNA failures do not break ordinary discovery or leak provider details", async (t) => {
    environment(t);
    session(t);
    authorizedBackend(t, () => Response.json(directory));
    provider(t, () => {
        throw new Error("private-database-detail " + secret);
    });
    const response = await POST(request());
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).recommendations, []);
});

test("connectRequest preserves account/action, no-store, same-origin cookies and abort signal", async (t) => {
    const controller = new AbortController();
    const fetch = t.mock.method(globalThis, "fetch", async () =>
        Response.json({ unread: 0 }),
    );
    assert.deepEqual(
        await connectRequest(
            accountId,
            "inbox",
            { accountId: otherId, action: "publish", extra: true },
            controller.signal,
        ),
        { unread: 0 },
    );
    const [url, options] = fetch.mock.calls[0].arguments;
    assert.equal(url, "/api/connect");
    assert.equal(options.method, "POST");
    assert.equal(options.cache, "no-store");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.signal, controller.signal);
    assert.deepEqual(JSON.parse(options.body), {
        accountId,
        action: "inbox",
        extra: true,
    });
});

test("connectRequest dispatches the existing session event and preserves sanitized HTTP errors", async (t) => {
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
        Response.json({ error: "Sign in again." }, { status: 401 }),
    );
    await assert.rejects(
        () => connectRequest(accountId, "inbox"),
        (error) =>
            error instanceof ConnectError &&
            error.status === 401 &&
            error.message === "Sign in again.",
    );
    assert.equal(changes, 1);
});

test("connectRequest retains non-JSON HTTP statuses and propagates aborts without inventing a status", async (t) => {
    const fetch = t.mock.method(
        globalThis,
        "fetch",
        async () => new Response("upstream unavailable", { status: 503 }),
    );
    await assert.rejects(
        () => connectRequest(accountId, "inbox"),
        (error) => error instanceof ConnectError && error.status === 503,
    );
    const abort = new DOMException("Cancelled", "AbortError");
    fetch.mock.mockImplementation(() => {
        throw abort;
    });
    await assert.rejects(
        () => connectRequest(accountId, "inbox"),
        (error) => error === abort && error.status === undefined,
    );
});
