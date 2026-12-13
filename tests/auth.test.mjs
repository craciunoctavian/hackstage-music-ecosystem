import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { readProfile, roles } from "../lib/cloud.ts";
import { HubError, Supabase } from "../lib/supabase.ts";

const cookieKey = Symbol.for("hackstage.auth.test.cookies");
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "next/headers")
            return {
                url:
                    "data:text/javascript," +
                    encodeURIComponent(
                        'export async function cookies() { return globalThis[Symbol.for("hackstage.auth.test.cookies")] }',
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
const { POST } = await import("../app/api/account/route.ts");
const { addAudio, getUploads } = await import("../lib/hub-client.ts");
const { prepareUploadAnalysis, monoAudio } = await import("../lib/dna/browser.ts");
hooks.deregister();

const origin = "https://hub.example";
const backend = "https://example.supabase.co";
const accountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const otherId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const user = { id: accountId, email: "caller@example.com" };
const token = "offline-access-token";
const refreshToken = "offline-refresh-token";
const profile = {
    display_name: "Caller",
    roles: ["Producer", "DJ"],
    default_role: "DJ",
    genre: "House",
    bio: "Making music",
};
const tokens = {
    access_token: token,
    refresh_token: refreshToken,
    expires_in: 3600,
};

function environment(t, configured = true) {
    const names = [
        "SUPABASE_URL",
        "NEXT_PUBLIC_SUPABASE_URL",
        "SUPABASE_PUBLISHABLE_KEY",
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_GOOGLE_ENABLED",
        "HACKSTAGE_ORIGIN",
    ];
    const saved = names.map((name) => [name, process.env[name]]);
    for (const name of names) delete process.env[name];
    if (configured) {
        process.env.SUPABASE_URL = backend;
        process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_offline_test";
    }
    t.after(() => {
        for (const [name, value] of saved) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });
}

function session(t, initial = {}) {
    const saved = globalThis[cookieKey];
    const values = new Map(Object.entries(initial));
    const writes = [];
    const jar = {
        get(name) {
            return values.has(name) ? { value: values.get(name) } : undefined;
        },
        set(name, value, options) {
            writes.push({ name, value, options });
            if (options.maxAge === 0) values.delete(name);
            else values.set(name, value);
        },
    };
    globalThis[cookieKey] = jar;
    t.after(() => {
        if (saved === undefined) delete globalThis[cookieKey];
        else globalThis[cookieKey] = saved;
    });
    return { jar, writes, values };
}

function request(data, headers = {}) {
    const request = new Request(origin + "/api/account", {
        method: "POST",
        headers: {
            Origin: origin,
            "Content-Type": "application/json",
            ...headers,
        },
        body: typeof data === "string" ? data : JSON.stringify(data),
    });
    request.nextUrl = new URL(request.url);
    return request;
}

async function result(data, expected = 200, headers) {
    const response = await POST(request(data, headers));
    assert.equal(response.status, expected);
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    const body = await response.json();
    assert.ok(!JSON.stringify(body).includes(token));
    assert.ok(!JSON.stringify(body).includes(refreshToken));
    return body;
}

for (const role of roles) {
    test(`profile accepts ${role} and requires its home view to be selected`, () => {
        assert.deepEqual(
            readProfile({ ...profile, roles: [role], default_role: role }),
            { ...profile, roles: [role], default_role: role },
        );
        assert.equal(
            readProfile({
                ...profile,
                roles: [role],
                default_role: "Administrator",
            }),
            null,
        );
    });
}

test("profile normalizes names, deduplicates roles and supplies a legacy default without accepting identity fields", () => {
    const { default_role: unused, ...legacy } = profile;
    const parsed = readProfile({
        ...legacy,
        display_name: " Caller ",
        roles: ["Producer", "Producer", "DJ"],
        id: otherId,
        email: "forged@example.com",
        staff: true,
    });
    assert.deepEqual(parsed, { ...profile, default_role: "Producer" });
    assert.equal(unused, "DJ");
});

for (const patch of [
    { roles: [] },
    { roles: ["Admin"] },
    { roles: [null] },
    { roles: "Artist" },
    { roles: Array(9).fill("Artist") },
    { default_role: null },
    { default_role: "Artist" },
    { display_name: " \t\n " },
    { display_name: "x".repeat(61) },
    { genre: "x".repeat(81) },
    { bio: "x".repeat(401) },
]) {
    test(`profile rejects malformed onboarding: ${JSON.stringify(patch).slice(0, 85)}`, () => {
        assert.equal(readProfile({ ...profile, ...patch }), null);
    });
}

test("signed-out sessions and missing backend configuration do not invent an account", async (t) => {
    environment(t, false);
    session(t);
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("No backend request expected"),
    );
    assert.deepEqual(await result({ action: "session" }), {
        configured: false,
        google: false,
        account: null,
    });
    await result(
        { action: "login", email: user.email, password: "password" },
        503,
    );
});

test("cross-origin, missing-origin, malformed and oversized requests fail before authentication", async (t) => {
    environment(t);
    session(t);
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("Must reject before backend access"),
    );
    await result({ action: "login" }, 403, {
        Origin: "https://attacker.example",
    });
    await result({ action: "login" }, 403, { Origin: "" });
    await result({ action: "login" }, 403, { "Content-Type": "text/plain" });
    await result("{invalid", 400);
    await result(null, 400);
    await result(" ".repeat(16 * 1024 + 1), 413);
});

test("registration validates the profile before contacting the auth provider", async (t) => {
    environment(t);
    session(t);
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("Invalid registration must not reach Auth"),
    );
    for (const invalid of [
        undefined,
        { ...profile, roles: ["Administrator"] },
        { ...profile, default_role: "Label" },
    ])
        await result(
            {
                action: "register",
                email: user.email,
                password: "safe-password",
                profile: invalid,
            },
            400,
        );
});

test("registration passes only validated profile fields and immediately starts a session without a verification link", async (t) => {
    environment(t);
    const { values, writes } = session(t);
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        calls.push(url);
        assert.equal(options.headers.Authorization, undefined);
        if (url === backend + "/auth/v1/settings")
            return Response.json({ mailer_autoconfirm: true });
        assert.equal(url, backend + "/auth/v1/signup");
        const body = JSON.parse(options.body);
        assert.deepEqual(body, {
            email: user.email,
            password: "safe-password",
            data: profile,
        });
        return Response.json(tokens);
    });
    assert.deepEqual(
        await result({
            action: "register",
            email: " " + user.email + " ",
            password: "safe-password",
            profile: { ...profile, id: otherId, staff: true },
        }),
        { ok: true },
    );
    assert.deepEqual(calls, [
        backend + "/auth/v1/settings",
        backend + "/auth/v1/signup",
    ]);
    assert.equal(values.get("hs-access"), token);
    assert.equal(values.has("hs-pkce"), false);
    assert.equal(writes.length, 2);
});

test("signup stops before creating an account or sending email if Supabase still requires confirmation", async (t) => {
    environment(t);
    const { writes } = session(t);
    const fetch = t.mock.method(globalThis, "fetch", async (url) => {
        assert.equal(url, backend + "/auth/v1/settings");
        return Response.json({ mailer_autoconfirm: false });
    });
    const response = await result(
        {
            action: "register",
            email: user.email,
            password: "safe-password",
            profile,
        },
        503,
    );
    assert.match(response.error, /Confirm email to be OFF/);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(writes.length, 0);
});

test("signup never claims success when the provider returns no session", async (t) => {
    environment(t);
    const { writes } = session(t);
    t.mock.method(globalThis, "fetch", async (url) =>
        Response.json(
            url.endsWith("/settings") ? { mailer_autoconfirm: true } : { user },
        ),
    );
    const response = await result(
        {
            action: "register",
            email: user.email,
            password: "safe-password",
            profile,
        },
        503,
    );
    assert.match(response.error, /Confirm email to be OFF/);
    assert.equal(writes.length, 0);
});

for (const action of ["login", "register"]) {
    test(`${action} stores tokens only in secure HttpOnly cookies`, async (t) => {
        environment(t);
        const { values, writes } = session(t);
        t.mock.method(globalThis, "fetch", async (url) =>
            Response.json(
                url.endsWith("/settings")
                    ? { mailer_autoconfirm: true }
                    : tokens,
            ),
        );
        assert.deepEqual(
            await result({
                action,
                email: user.email,
                password: "safe-password",
                ...(action === "register" && { profile }),
            }),
            { ok: true },
        );
        assert.equal(values.get("hs-access"), token);
        assert.equal(values.get("hs-refresh"), refreshToken);
        for (const { options } of writes) {
            assert.equal(options.httpOnly, true);
            assert.equal(options.secure, true);
            assert.equal(options.sameSite, "lax");
            assert.equal(options.path, "/");
        }
    });
}

test("invalid email, empty or oversized passwords and weak signup passwords are rejected locally", async (t) => {
    environment(t);
    session(t);
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("Invalid credentials must not reach Auth"),
    );
    for (const [action, email, password] of [
        ["login", "invalid-email", "password"],
        ["login", user.email, ""],
        ["login", user.email, "x".repeat(1025)],
        ["register", user.email, "short"],
    ])
        await result({ action, email, password, profile }, 400);
});

test("session verifies the caller then loads only that user's profile and persisted default role", async (t) => {
    environment(t);
    session(t, { "hs-access": token });
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, options) => {
        calls.push(url);
        assert.equal(options.headers.Authorization, "Bearer " + token);
        assert.equal(options.cache, "no-store");
        if (url === backend + "/auth/v1/user") return Response.json(user);
        assert.equal(
            url,
            backend +
                "/rest/v1/hub_profiles?select=display_name,roles,default_role,genre,bio&id=eq." +
                accountId,
        );
        return Response.json([profile]);
    });
    assert.deepEqual(await result({ action: "session", accountId: otherId }), {
        configured: true,
        google: false,
        account: { ...user, profile },
    });
    assert.equal(calls.length, 2);
});

test("an OAuth account without a profile remains signed in for onboarding, with no fabricated role", async (t) => {
    environment(t);
    session(t, { "hs-access": token });
    t.mock.method(globalThis, "fetch", async (url) =>
        Response.json(url.endsWith("/auth/v1/user") ? user : []),
    );
    assert.equal((await result({ action: "session" })).account.profile, null);
});

test("refresh rotates expired credentials before reading the account", async (t) => {
    environment(t);
    const { values } = session(t, {
        "hs-access": "expired",
        "hs-refresh": "old-refresh",
    });
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url.endsWith("/auth/v1/user"))
            return Response.json({ message: "expired" }, { status: 401 });
        if (url.endsWith("grant_type=refresh_token")) {
            assert.deepEqual(JSON.parse(options.body), {
                refresh_token: "old-refresh",
            });
            return Response.json({ ...tokens, user });
        }
        assert.equal(options.headers.Authorization, "Bearer " + token);
        return Response.json([profile]);
    });
    assert.deepEqual((await result({ action: "session" })).account, {
        ...user,
        profile,
    });
    assert.equal(values.get("hs-refresh"), refreshToken);
});

test("a rejected refresh clears every auth cookie and returns an anonymous session", async (t) => {
    environment(t);
    const { values, writes } = session(t, {
        "hs-refresh": "expired",
        "hs-pkce": "old",
    });
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({ message: "Invalid refresh token" }, { status: 400 }),
    );
    assert.equal((await result({ action: "session" })).account, null);
    assert.equal(values.size, 0);
    assert.deepEqual(
        writes.map((write) => [write.name, write.options.maxAge]),
        [
            ["hs-access", 0],
            ["hs-refresh", 0],
            ["hs-pkce", 0],
        ],
    );
});

test("profile writes bind the verified identity and discard forged identity/permission fields", async (t) => {
    environment(t);
    session(t, { "hs-access": token });
    t.mock.method(globalThis, "fetch", async (url, options) => {
        if (url.endsWith("/auth/v1/user")) return Response.json(user);
        assert.equal(url, backend + "/rest/v1/hub_profiles?on_conflict=id");
        assert.equal(options.headers.Authorization, "Bearer " + token);
        assert.deepEqual(JSON.parse(options.body), {
            ...profile,
            id: accountId,
        });
        return new Response(null, { status: 204 });
    });
    assert.deepEqual(
        await result({
            action: "profile",
            accountId,
            profile: {
                ...profile,
                id: otherId,
                email: "forged@example.com",
                admin: true,
            },
        }),
        { profile },
    );
});

test("missing sessions and stale account IDs cannot update roles, read a library or upload", async (t) => {
    environment(t);
    const { values } = session(t);
    t.mock.method(globalThis, "fetch", async (url) => {
        assert.equal(url, backend + "/auth/v1/user");
        return Response.json(user);
    });
    for (const action of ["profile", "home", "library", "upload"]) {
        await result({ action, accountId, profile }, 401);
        values.set("hs-access", token);
        await result({ action, accountId: otherId, profile }, 401);
        values.clear();
    }
});

test("unselected home roles are rejected before the database write", async (t) => {
    environment(t);
    session(t, { "hs-access": token });
    const fetch = t.mock.method(globalThis, "fetch", async (url) => {
        assert.equal(url, backend + "/auth/v1/user");
        return Response.json(user);
    });
    await result(
        {
            action: "profile",
            accountId,
            profile: { ...profile, default_role: "Manager" },
        },
        400,
    );
    assert.equal(fetch.mock.callCount(), 1);
});

for (const role of roles) {
    test(`switching to ${role} patches only the home view and checks current stored roles atomically`, async (t) => {
        environment(t);
        session(t, { "hs-access": token });
        const current = {
            ...profile,
            display_name: "Edited on another device",
            bio: "New bio",
            roles: [role],
            default_role: role,
        };
        const fetch = t.mock.method(
            globalThis,
            "fetch",
            async (url, options) => {
                if (url.endsWith("/auth/v1/user")) return Response.json(user);
                const parsed = new URL(url);
                assert.equal(parsed.pathname, "/rest/v1/hub_profiles");
                assert.equal(parsed.searchParams.get("id"), "eq." + accountId);
                assert.equal(
                    parsed.searchParams.get("roles"),
                    "cs.{" + JSON.stringify(role) + "}",
                );
                assert.equal(options.method, "PATCH");
                assert.deepEqual(JSON.parse(options.body), {
                    default_role: role,
                });
                assert.equal(options.headers.Prefer, "return=representation");
                assert.equal(options.headers.Authorization, "Bearer " + token);
                return Response.json([current]);
            },
        );
        assert.deepEqual(
            await result({ action: "home", accountId, role, profile }),
            { profile: current },
        );
        assert.equal(fetch.mock.callCount(), 2);
    });
}

test("a role removed on another device causes a conflict instead of restoring stale profile fields", async (t) => {
    environment(t);
    session(t, { "hs-access": token });
    t.mock.method(globalThis, "fetch", async (url) =>
        url.endsWith("/auth/v1/user") ? Response.json(user) : Response.json([]),
    );
    const body = await result({ action: "home", accountId, role: "DJ" }, 409);
    assert.match(body.error, /roles changed/i);
});

test("a fabricated home-view role cannot reach the profile table", async (t) => {
    environment(t);
    session(t, { "hs-access": token });
    t.mock.method(globalThis, "fetch", async (url) => {
        assert.equal(url, backend + "/auth/v1/user");
        return Response.json(user);
    });
    await result({ action: "home", accountId, role: "Administrator" }, 400);
});

test("missing role migration produces a setup error, not an empty or fabricated account", async (t) => {
    environment(t);
    session(t, { "hs-access": token });
    t.mock.method(console, "error", () => {});
    t.mock.method(globalThis, "fetch", async (url) =>
        url.endsWith("/auth/v1/user")
            ? Response.json(user)
            : Response.json(
                  { code: "42703", message: "private database details" },
                  { status: 400 },
              ),
    );
    const body = await result({ action: "session" }, 503);
    assert.match(body.error, /npm run db:auth:setup/);
    assert.doesNotMatch(body.error, /private database/);
});

test("logout revokes the local server session and clears access, refresh and PKCE cookies", async (t) => {
    environment(t);
    const { values, writes } = session(t, {
        "hs-access": token,
        "hs-refresh": refreshToken,
        "hs-pkce": "verifier",
    });
    t.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(url, backend + "/auth/v1/logout?scope=local");
        assert.equal(options.headers.Authorization, "Bearer " + token);
        return new Response(null, { status: 204 });
    });
    assert.deepEqual(await result({ action: "logout" }), { ok: true });
    assert.equal(values.size, 0);
    assert.equal(
        writes.filter((write) => write.options.maxAge === 0).length,
        3,
    );
});

test("even an upstream logout failure clears local credentials", async (t) => {
    environment(t);
    const { values } = session(t, {
        "hs-access": token,
        "hs-refresh": refreshToken,
    });
    t.mock.method(globalThis, "fetch", async () =>
        Response.json({}, { status: 500 }),
    );
    await result({ action: "logout" }, 502);
    assert.equal(values.size, 0);
});

test("confirmation exchanges only the same-browser PKCE verifier and clears it after success", async (t) => {
    const { jar, values } = session(t, { "hs-pkce": "browser-verifier" });
    const api = new Supabase(
        { url: backend, key: "sb_publishable_test", google: false },
        jar,
        origin,
    );
    const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(url, backend + "/auth/v1/token?grant_type=pkce");
        assert.deepEqual(JSON.parse(options.body), {
            auth_code: "verification-code",
            code_verifier: "browser-verifier",
        });
        return Response.json(tokens);
    });
    await api.confirm("verification-code");
    assert.equal(values.has("hs-pkce"), false);
    assert.equal(values.get("hs-access"), token);
    await assert.rejects(
        () => api.confirm("another-code"),
        (error) => error instanceof HubError && error.status === 400,
    );
    assert.equal(fetch.mock.callCount(), 1);
});

test("Google stays opt-in and its authorization redirect uses same-browser PKCE", async (t) => {
    environment(t);
    const { values } = session(t);
    t.mock.method(globalThis, "fetch", () =>
        assert.fail("No upstream call needed to generate an authorize URL"),
    );
    await result({ action: "google" }, 400);
    process.env.SUPABASE_GOOGLE_ENABLED = "true";
    const { url } = await result({ action: "google" });
    const redirect = new URL(url);
    assert.equal(redirect.origin, backend);
    assert.equal(redirect.searchParams.get("provider"), "google");
    assert.equal(
        redirect.searchParams.get("redirect_to"),
        origin + "/auth/callback",
    );
    assert.equal(
        redirect.searchParams.get("code_challenge"),
        createHash("sha256").update(values.get("hs-pkce")).digest("base64url"),
    );
});

test("private uploads use the signed owner path, persist metadata and reload in the same library", async (t) => {
    environment(t);
    session(t, { "hs-access": token });
    const original = globalThis.Audio;
    t.after(() => {
        if (original) globalThis.Audio = original;
        else delete globalThis.Audio;
    });
    globalThis.Audio = class {
        duration = 47;
        set src(value) {
            assert.match(value, /^blob:/);
            queueMicrotask(() => this.onloadedmetadata());
        }
        removeAttribute() {}
        load() {}
    };
    const path = "/object/upload/sign/hub-audio/" + accountId + "/";
    const storage = backend + "/storage/v1";
    const rows = [];
    let grant;
    t.mock.method(globalThis, "fetch", async (url, init) => {
        if (url === "/api/account") return POST(request(JSON.parse(init.body)));
        if (url === grant) {
            assert.equal(init.method, "PUT");
            assert.equal(init.credentials, "omit");
            assert.equal(init.headers["x-upsert"], "false");
            const file = init.body.get("file");
            assert.equal(file.type, "audio/mpeg");
            assert.equal(await file.text(), "test bytes");
            assert.equal(url, storage + path + file.name + "?token=test");
            rows.push({ file: file.name, ...JSON.parse(init.body.get("metadata")) });
            return Response.json({});
        }
        assert.equal(init.headers.Authorization, "Bearer " + token);
        if (url === backend + "/auth/v1/user") return Response.json(user);
        if (url.startsWith(storage + path)) {
            const file = url.slice((storage + path).length);
            assert.match(file, /^[a-f0-9-]{36}\.mp3$/);
            grant = url + "?token=test";
            return Response.json({ url: path + file + "?token=test" });
        }
        assert.ok(url.startsWith(backend + "/rest/v1/hub_audio?"));
        return Response.json(rows);
    });
    const file = new File(["test bytes"], "My song.MP3");
    const signal = new AbortController().signal;
    const track = await addAudio(file, accountId, signal);
    assert.equal(track.title, "My song");
    assert.equal(track.duration, 47);
    assert.equal(track.src, "/api/audio/" + track.id);
    assert.deepEqual(await getUploads(accountId, signal), [track]);
    await assert.rejects(addAudio(file, otherId, signal), { status: 401 });
    await assert.rejects(addAudio(file, accountId, AbortSignal.abort()), { name: "AbortError" });
    assert.equal(rows.length, 1);
});

test("Music DNA reads the just-uploaded file once, then requires private playback access", async (t) => {
    const original = globalThis.OfflineAudioContext;
    t.after(() => {
        if (original) globalThis.OfflineAudioContext = original;
        else delete globalThis.OfflineAudioContext;
    });
    const data = new Uint8Array(100).fill(42);
    globalThis.OfflineAudioContext = class {
        async decodeAudioData(bytes) {
            assert.deepEqual(new Uint8Array(bytes), data);
            return { duration: 4, numberOfChannels: 1, getChannelData: () => new Float32Array(64000) };
        }
    };
    const track = { src: "/api/audio/private.wav", duration: 4 };
    const signal = new AbortController().signal;
    const fetch = t.mock.method(globalThis, "fetch", async (url, init) => {
        assert.equal(url, track.src);
        assert.equal(init.credentials, "same-origin");
        return new Response(null, { status: 404 });
    });
    prepareUploadAnalysis(track, new File([data], "test.wav"));
    await monoAudio(track, signal);
    assert.equal(fetch.mock.callCount(), 0);
    await assert.rejects(monoAudio(track, signal), /Could not read/);
    assert.equal(fetch.mock.callCount(), 1);
});
