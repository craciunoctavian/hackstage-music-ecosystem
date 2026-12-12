import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { registerHooks } from "node:module";
import { extname } from "node:path";
// Load the real routes offline; only Next's cookie jar is replaced.
const cookieKey = Symbol.for("hackstage.plugin.test.cookies");
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === "next/headers")
            return {
                url:
                    "data:text/javascript," +
                    encodeURIComponent(
                        'export async function cookies() { return globalThis[Symbol.for("hackstage.plugin.test.cookies")] }',
                    ),
                shortCircuit: true,
            };
        try {
            return nextResolve(specifier, context);
        } catch (error) {
            if (error.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && !extname(specifier))
                return nextResolve(specifier + ".ts", context);
            throw error;
        }
    },
});
const {
    bearerToken, formatPairingCode, normalizePairingCode, pairingCodeFromBytes, parsePreset, presetSummary,
    readManifest, readStudioRequest, validPreset, WavProbe,
} = await import("../lib/studio.ts");
const { pairingCodeHash, pluginError } = await import("../lib/studio-server.ts");
const pair = await import("../app/api/plugin/pair/route.ts");
const poll = await import("../app/api/plugin/pair/poll/route.ts");
const sessionRoute = await import("../app/api/plugin/session/route.ts");
const uploads = await import("../app/api/plugin/uploads/route.ts");
const grant = await import("../app/api/plugin/uploads/[id]/grant/route.ts");
const complete = await import("../app/api/plugin/uploads/[id]/complete/route.ts");
const recommendations = await import("../app/api/plugin/recommendations/route.ts");
const recommendationStatus = await import("../app/api/plugin/recommendations/[id]/route.ts");
const cleanup = await import("../app/api/plugin/cleanup/route.ts");
const studio = await import("../app/api/studio/route.ts");
const stem = await import("../app/api/review/stem/[asset]/route.ts");
const audio = await import("../app/api/review/audio/[version]/route.ts");
hooks.deregister();

const origin = "https://hub.example";
const backend = "https://example.supabase.co";
const key = "sb_publishable_offline_test";
const serviceKey = "sb_secret_offline_service_only";
const callerJwt = "caller-jwt-not-a-real-secret";
const accountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const projectId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const versionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const uploadId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const stemId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const recId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const deviceToken = "hsd_" + "A".repeat(43);
const pollToken = "hsp_" + "B".repeat(43);
const sha = (value) => createHash("sha256").update(value).digest("hex");

function environment(t) {
    const names = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "HACKSTAGE_ORIGIN", "CRON_SECRET"];
    const previous = names.map((name) => [name, process.env[name]]);
    for (const name of names) delete process.env[name];
    process.env.NEXT_PUBLIC_SUPABASE_URL = backend;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = key;
    process.env.SUPABASE_SECRET_KEY = serviceKey;
    process.env.HACKSTAGE_ORIGIN = origin;
    t.after(() => {
        for (const [name, value] of previous) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });
}

function cookies(t, values = { "hs-access": callerJwt }) {
    const previous = globalThis[cookieKey];
    globalThis[cookieKey] = { get: (name) => (values[name] ? { value: values[name] } : undefined), set() {} };
    t.after(() => {
        if (previous === undefined) delete globalThis[cookieKey];
        else globalThis[cookieKey] = previous;
    });
}

/** Fake Supabase: routes every fetch to a handler and records the calls. */
function backendMock(t, handler) {
    const calls = [];
    const previous = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
        const call = { url: String(url), method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined };
        calls.push(call);
        if (call.url === backend + "/auth/v1/user") {
            assert.equal(call.headers.Authorization, "Bearer " + callerJwt);
            return Response.json({ id: accountId, email: "artist@example.com" });
        }
        const result = await handler(call);
        if (result === undefined) throw new Error("Unexpected request " + call.method + " " + call.url);
        return result;
    };
    t.after(() => { globalThis.fetch = previous; });
    return calls;
}

function rpcName(call) {
    return call.url.startsWith(backend + "/rest/v1/rpc/") ? call.url.slice((backend + "/rest/v1/rpc/").length) : null;
}

function pluginRequest(path, { method = "POST", body, token = deviceToken, headers = {} } = {}) {
    const req = new Request(origin + path, {
        method,
        headers: {
            ...(body !== undefined && { "content-type": "application/json" }),
            ...(token && { authorization: "Bearer " + token }),
            ...headers,
        },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    return req;
}

function webRequest(body, headers = {}) {
    const req = new Request(origin + "/api/studio", {
        method: "POST",
        headers: { origin, "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
    });
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    return req;
}

async function json(response) {
    const text = await response.text();
    for (const secret of [serviceKey, key, callerJwt]) assert.equal(text.includes(secret), false, "credential leaked into a response");
    return JSON.parse(text);
}

function wav({ seconds = 1, rate = 48000, channels = 2, bits = 24, junk = true } = {}) {
    const blockAlign = channels * (bits / 8);
    const dataBytes = Math.round(seconds * rate) * blockAlign;
    const parts = [];
    const header = Buffer.alloc(12);
    header.write("RIFF", 0); header.writeUInt32LE(0, 4); header.write("WAVE", 8);
    parts.push(header);
    if (junk) { const j = Buffer.alloc(8 + 28); j.write("JUNK", 0); j.writeUInt32LE(28, 4); parts.push(j); }
    const fmt = Buffer.alloc(8 + 16);
    fmt.write("fmt ", 0); fmt.writeUInt32LE(16, 4); fmt.writeUInt16LE(1, 8); fmt.writeUInt16LE(channels, 10);
    fmt.writeUInt32LE(rate, 12); fmt.writeUInt32LE(rate * blockAlign, 16); fmt.writeUInt16LE(blockAlign, 20); fmt.writeUInt16LE(bits, 22);
    parts.push(fmt);
    const data = Buffer.alloc(8 + dataBytes);
    data.write("data", 0); data.writeUInt32LE(dataBytes, 4);
    for (let i = 8; i < data.length; i++) data[i] = (i * 31) & 255;
    parts.push(data);
    const all = Buffer.concat(parts);
    all.writeUInt32LE(all.length - 8, 4);
    return all;
}

const preset = {
    schema: 1,
    plugin: { id: "hackstage.studio", version: "0.1.0" },
    meta: { name: "Verse vocal" },
    chain: [
        { slot: 1, module: "eq", bypass: false, params: { hpf: 90 } },
        { slot: 2, module: "comp.fet", bypass: false, params: { ratio: "4:1" } },
        { slot: 3, module: "reverb", bypass: true, params: {} },
    ],
};

// ---------------------------------------------------------------------------
// Pure contract helpers

test("pairing codes are 8 unambiguous characters and normalize what people type", () => {
    const code = pairingCodeFromBytes(new Uint8Array([0, 1, 2, 3, 28, 29, 30, 31]));
    assert.equal(code, "ABCDWXYZ".slice(0, 4) + "6789");
    assert.equal(formatPairingCode(code), "ABCD-6789");
    assert.equal(normalizePairingCode(" abcd-6789 "), "ABCD6789");
    assert.equal(normalizePairingCode("abcd 6789"), "ABCD6789");
    for (const bad of ["ABCD-678", "ABCD-6780", "ABCD-678O", "ABCD-678I", "", null, 12345678, "A".repeat(40)])
        assert.equal(normalizePairingCode(bad), null, String(bad));
    assert.notEqual(pairingCodeHash("ABCD6789"), sha("ABCD6789"), "code hash is domain-separated");
});

test("bearer tokens must be exact device tokens", () => {
    assert.equal(bearerToken("Bearer " + deviceToken), deviceToken);
    for (const bad of [null, "", deviceToken, "Bearer " + pollToken, "Basic " + deviceToken, "Bearer " + deviceToken + "x"])
        assert.equal(bearerToken(bad), null, String(bad));
});

test("presets are checked for shape and size, not values", () => {
    assert.equal(validPreset(preset), true);
    assert.equal(presetSummary(preset), "Vocal EQ → FET Comp");
    for (const bad of [null, [], { schema: 2, chain: [] }, { schema: 1 }, { schema: 1, chain: {} },
        { schema: 1, chain: [{ module: "Bad Module" }] }, { schema: 1, chain: [{ module: "eq", params: [] }] },
        { schema: 1, chain: Array.from({ length: 33 }, () => ({ module: "eq" })) },
        { schema: 1, chain: [], pad: "x".repeat(70000) }])
        assert.equal(validPreset(bad), false, JSON.stringify(bad)?.slice(0, 60));
    assert.ok("error" in parsePreset("{not json"));
    assert.ok("error" in parsePreset('{"schema":1}'));
    assert.deepEqual(parsePreset(JSON.stringify(preset)), { preset });
});

const manifest = {
    schema: 1, requestKey: "session-1:send-3", projectId, parentVersionId: null, summary: "Rough mix",
    files: [
        { kind: "mix", name: "Song mix.wav", bytes: 1000, sha256: "a".repeat(64) },
        { kind: "stem", name: "Lead Vox_dry_take01.wav", label: "Lead vocal (dry)", bytes: 2000, sha256: "b".repeat(64) },
    ],
    presets: [{ name: "Lead vocal chain", preset }],
};

test("upload manifests need exactly one mix, WAV names and real hashes", () => {
    assert.deepEqual(readManifest(manifest), manifest);
    const bad = [
        { ...manifest, extra: 1 }, { ...manifest, schema: 2 }, { ...manifest, requestKey: "a/b" },
        { ...manifest, parentVersionId: "nope" }, { ...manifest, files: [] },
        { ...manifest, files: [manifest.files[1]] },
        { ...manifest, files: [manifest.files[0], { ...manifest.files[0] }] },
        { ...manifest, files: [{ ...manifest.files[0], name: "../mix.wav" }] },
        { ...manifest, files: [{ ...manifest.files[0], name: "mix.mp3" }] },
        { ...manifest, files: [{ ...manifest.files[0], bytes: 43 }] },
        { ...manifest, files: [{ ...manifest.files[0], bytes: 1.5 }] },
        { ...manifest, files: [{ ...manifest.files[0], sha256: "A".repeat(64) }] },
        { ...manifest, presets: [{ name: "", preset }] },
        { ...manifest, presets: [{ name: "x", preset: { schema: 1 } }] },
        { ...manifest, presets: Array.from({ length: 17 }, () => ({ name: "x", preset })) },
    ];
    for (const value of bad) assert.equal(readManifest(value), null, JSON.stringify(value).slice(0, 80));
});

test("web requests are validated before reaching the database", () => {
    assert.deepEqual(readStudioRequest({ accountId, action: "inspect", code: "abcd-6789" }), { accountId, action: "inspect", code: "ABCD6789" });
    assert.deepEqual(readStudioRequest({ accountId, action: "recommend", versionId, title: "  Brighter  ", preset }),
        { accountId, action: "recommend", versionId, title: "Brighter", note: "", preset });
    for (const bad of [
        { action: "devices" }, { accountId, action: "inspect", code: "short" }, { accountId, action: "approve", code: "ABCD6789" },
        { accountId, action: "recommend", versionId, title: "", preset }, { accountId, action: "recommend", versionId, title: "x", preset: {} },
        { accountId, action: "recommend", versionId, title: "x", note: "x".repeat(4001), preset },
        { accountId, action: "decide", recommendationId: recId, status: "auditioned" }, { accountId, action: "nope" },
    ])
        assert.equal(readStudioRequest(bad), null, JSON.stringify(bad));
});

test("the WAV probe measures duration while streaming, across chunk boundaries", () => {
    for (const options of [{}, { junk: false }, { seconds: 2.5, rate: 44100, bits: 16 }, { channels: 1, bits: 32 }]) {
        const file = wav(options);
        const probe = new WavProbe();
        for (let i = 0; i < file.length; i += 7) probe.push(file.subarray(i, i + 7));
        assert.equal(probe.durationMs(file.length), Math.ceil((options.seconds ?? 1) * 1000), JSON.stringify(options));
    }
    const notWav = new WavProbe();
    notWav.push(Buffer.from("ID3 this is an mp3 file"));
    assert.equal(notWav.durationMs(24), null);
    const truncated = wav();
    const probe = new WavProbe();
    probe.push(truncated.subarray(0, truncated.length / 2));
    assert.ok(probe.durationMs(truncated.length / 2) < 1000, "a truncated file reports what is actually there");
});

test("SQL error codes become plain HTTP errors", () => {
    assert.equal(pluginError("28000").status, 401);
    assert.equal(pluginError("22023", "Invalid upload manifest").message, "Invalid upload manifest");
    assert.equal(pluginError("P0002").status, 404);
    assert.equal(pluginError("40001").status, 409);
    assert.equal(pluginError("54000").status, 429);
    assert.equal(pluginError("55000").status, 410);
    assert.equal(pluginError("PGRST202").status, 503);
    assert.equal(pluginError("XX000"), null);
});

// ---------------------------------------------------------------------------
// Plugin routes

test("pairing start stores only hashes and returns a code the artist can type", async (t) => {
    environment(t);
    let sent;
    const calls = backendMock(t, (call) => {
        assert.equal(rpcName(call), "hub_plugin_pair_start");
        assert.equal(call.headers.apikey, serviceKey, "device RPCs use the server-only key");
        sent = call.body;
        return Response.json({ pairingId: uploadId, expiresAt: "2026-12-12T20:00:00Z" });
    });
    const response = await pair.POST(pluginRequest("/api/plugin/pair", { body: { deviceName: "  Octavian’s MacBook  " }, token: null }));
    assert.equal(response.status, 200);
    const data = await json(response);
    assert.match(data.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    assert.match(data.pollToken, /^hsp_[A-Za-z0-9_-]{43}$/);
    assert.equal(data.verificationUrl, origin + "/plugin?code=" + encodeURIComponent(data.code));
    assert.equal(sent.p_name, "Octavian’s MacBook");
    assert.equal(sent.p_code_hash, pairingCodeHash(normalizePairingCode(data.code)));
    assert.equal(sent.p_poll_hash, sha(data.pollToken));
    assert.equal(JSON.stringify(calls).includes(data.pollToken), false, "raw poll token never sent to the database");
    assert.equal(JSON.stringify(calls).includes(normalizePairingCode(data.code)), false, "raw code never sent to the database");
});

test("pairing retries once on a code collision and rejects browsers and bad names", async (t) => {
    environment(t);
    let attempts = 0;
    backendMock(t, () => {
        attempts++;
        return attempts === 1 ? Response.json({ code: "40001", message: "Pairing code already used" }, { status: 400 })
            : Response.json({ pairingId: uploadId, expiresAt: "2026-12-12T20:00:00Z" });
    });
    assert.equal((await pair.POST(pluginRequest("/api/plugin/pair", { body: { deviceName: "Studio" }, token: null }))).status, 200);
    assert.equal(attempts, 2);
    assert.equal((await pair.POST(pluginRequest("/api/plugin/pair", { body: { deviceName: "Studio" }, token: null, headers: { origin: "https://evil.example" } }))).status, 403);
    assert.equal((await pair.POST(pluginRequest("/api/plugin/pair", { body: { deviceName: "" }, token: null }))).status, 422);
    assert.equal((await pair.POST(pluginRequest("/api/plugin/pair", { body: "x".repeat(5000), token: null }))).status, 413);
    assert.equal(attempts, 2, "invalid requests never reach the database");
});

test("polling returns the device token once, matching the stored hash", async (t) => {
    environment(t);
    let claimed = false;
    let credentialHash;
    backendMock(t, (call) => {
        assert.equal(rpcName(call), "hub_plugin_pair_claim");
        assert.equal(call.body.p_poll_hash, sha(pollToken));
        if (!claimed) { claimed = true; return Response.json({ status: "pending", expiresAt: "2026-12-12T20:00:00Z" }); }
        credentialHash = call.body.p_credential_hash;
        return Response.json({ status: "approved", deviceId: stemId, deviceName: "Studio", projectId, projectTitle: "Debut single", scope: "project:studio", expiresAt: "2027-03-12T00:00:00Z" });
    });
    const pending = await json(await poll.POST(pluginRequest("/api/plugin/pair/poll", { body: { pollToken }, token: null })));
    assert.deepEqual(pending, { status: "pending", expiresAt: "2026-12-12T20:00:00Z" });
    const approved = await json(await poll.POST(pluginRequest("/api/plugin/pair/poll", { body: { pollToken }, token: null })));
    assert.equal(approved.status, "approved");
    assert.match(approved.deviceToken, /^hsd_[A-Za-z0-9_-]{43}$/);
    assert.equal(sha(approved.deviceToken), credentialHash);
    assert.deepEqual(approved.project, { id: projectId, title: "Debut single" });
    assert.equal((await poll.POST(pluginRequest("/api/plugin/pair/poll", { body: { pollToken: "nope" }, token: null }))).status, 422);
});

test("device routes require the bearer credential and send only its hash", async (t) => {
    environment(t);
    const calls = backendMock(t, (call) => {
        assert.equal(call.body.p_credential_hash, sha(deviceToken));
        return Response.json({ deviceId: stemId, project: { id: projectId, title: "Debut single" }, owner: { displayName: "Artist" } });
    });
    const data = await json(await sessionRoute.GET(pluginRequest("/api/plugin/session", { method: "GET" })));
    assert.equal(data.projectUrl, origin + "/projects/" + projectId);
    assert.equal(JSON.stringify(calls).includes(deviceToken), false, "raw device token never forwarded");
    assert.equal((await sessionRoute.GET(pluginRequest("/api/plugin/session", { method: "GET", token: null }))).status, 401);
    assert.equal((await sessionRoute.GET(pluginRequest("/api/plugin/session", { method: "GET", token: pollToken }))).status, 401);
});

test("a revoked or expired device gets a clear 401", async (t) => {
    environment(t);
    backendMock(t, () => Response.json({ code: "28000", message: "Device credential is not valid" }, { status: 401 }));
    const response = await sessionRoute.GET(pluginRequest("/api/plugin/session", { method: "GET" }));
    assert.equal(response.status, 401);
    assert.match((await json(response)).error, /Connect it again/);
});

const descriptor = (versionIdValue = null) => ({
    uploadId, ownerId: accountId, projectId, parentVersionId: null, versionId: versionIdValue, expiresAt: "2026-12-12T22:00:00Z",
    files: [
        { id: uploadId, kind: "mix", name: "Song mix.wav", file: uploadId + ".wav", bytes: 1000 },
        { id: stemId, kind: "stem", name: "Lead Vox_dry_take01.wav", file: stemId + ".wav", bytes: 2000 },
    ],
});

test("starting an upload prepares, grants and signs one URL per server-named file", async (t) => {
    environment(t);
    const signed = [];
    const calls = backendMock(t, (call) => {
        const name = rpcName(call);
        if (name === "hub_plugin_prepare") { assert.deepEqual(call.body.p_manifest, manifest); return Response.json(descriptor()); }
        if (name === "hub_plugin_grant") { assert.equal(call.body.p_upload, uploadId); return Response.json(descriptor()); }
        const prefix = backend + "/storage/v1/object/upload/sign/hub-plugin-uploads/" + accountId + "/";
        if (call.url.startsWith(prefix)) {
            assert.equal(call.headers.apikey, serviceKey);
            const path = call.url.slice((backend + "/storage/v1").length);
            signed.push(path);
            return Response.json({ url: path + "?token=signed-" + signed.length });
        }
    });
    const data = await json(await uploads.POST(pluginRequest("/api/plugin/uploads", { body: manifest })));
    assert.equal(data.uploadId, uploadId);
    assert.deepEqual(signed, ["/object/upload/sign/hub-plugin-uploads/" + accountId + "/" + uploadId + ".wav",
        "/object/upload/sign/hub-plugin-uploads/" + accountId + "/" + stemId + ".wav"]);
    assert.equal(data.files[1].uploadUrl, backend + "/storage/v1" + signed[1] + "?token=signed-2");
    assert.equal(data.files[0].file, undefined, "object names stay server-side");
    assert.equal(calls.filter((c) => rpcName(c)).length, 2);
});

test("a retried, already-finished upload is not signed again", async (t) => {
    environment(t);
    backendMock(t, (call) => (rpcName(call) === "hub_plugin_prepare" ? Response.json(descriptor(versionId)) : undefined));
    const data = await json(await uploads.POST(pluginRequest("/api/plugin/uploads", { body: manifest })));
    assert.equal(data.versionId, versionId);
    assert.ok(data.files.every((file) => file.uploadUrl === null));
});

test("invalid manifests are rejected before any database call", async (t) => {
    environment(t);
    const calls = backendMock(t, () => undefined);
    const response = await uploads.POST(pluginRequest("/api/plugin/uploads", { body: { ...manifest, files: [] } }));
    assert.equal(response.status, 422);
    assert.equal(calls.length, 0);
});

test("renewing a grant re-signs the upload URLs", async (t) => {
    environment(t);
    backendMock(t, (call) => {
        if (rpcName(call) === "hub_plugin_grant") return Response.json(descriptor());
        if (call.url.includes("/object/upload/sign/")) return Response.json({ url: call.url.slice((backend + "/storage/v1").length) + "?token=t" });
    });
    const data = await json(await grant.POST(pluginRequest("/api/plugin/uploads/" + uploadId + "/grant", { body: {} }), { params: Promise.resolve({ id: uploadId }) }));
    assert.equal(data.files.length, 2);
    assert.equal((await grant.POST(pluginRequest("/api/plugin/uploads/x/grant", { body: {} }), { params: Promise.resolve({ id: "x" }) })).status, 404);
});

function completionBackend(t, files, { tamper = false } = {}) {
    const committed = [];
    const calls = backendMock(t, (call) => {
        const name = rpcName(call);
        if (name === "hub_plugin_completion")
            return Response.json({ uploadId, completed: false, ownerId: accountId, bucket: "hub-plugin-uploads",
                files: files.map(({ id, kind, bytes, data }) => ({ id, kind, file: id + ".wav", bytes, sha256: sha(data) })) });
        if (name === "hub_plugin_commit") {
            committed.push(call.body);
            return Response.json({ uploadId, versionId, versionNo: 2, projectId, stems: 1, presets: 1 });
        }
        const prefix = backend + "/storage/v1/object/authenticated/hub-plugin-uploads/" + accountId + "/";
        if (call.url.startsWith(prefix)) {
            assert.equal(call.headers.apikey, serviceKey);
            const file = files.find((f) => call.url === prefix + f.id + ".wav");
            const bytes = tamper && file.kind === "stem" ? Buffer.concat([file.data.subarray(0, -1), Buffer.from([0])]) : file.data;
            return new Response(new ReadableStream({
                start(controller) {
                    for (let i = 0; i < bytes.length; i += 4096) controller.enqueue(new Uint8Array(bytes.subarray(i, i + 4096)));
                    controller.close();
                },
            }));
        }
    });
    return { calls, committed };
}

test("completion hashes and measures every stored file before committing", async (t) => {
    environment(t);
    const mix = wav({ seconds: 2 });
    const stemFile = wav({ seconds: 1.5, bits: 16 });
    const { committed } = completionBackend(t, [
        { id: uploadId, kind: "mix", bytes: mix.length, data: mix },
        { id: stemId, kind: "stem", bytes: stemFile.length, data: stemFile },
    ]);
    const response = await complete.POST(pluginRequest("/api/plugin/uploads/" + uploadId + "/complete", { body: {} }), { params: Promise.resolve({ id: uploadId }) });
    assert.equal(response.status, 200);
    const data = await json(response);
    assert.equal(data.versionId, versionId);
    assert.equal(data.projectUrl, origin + "/projects/" + projectId);
    assert.deepEqual(committed[0].p_verified, [
        { id: uploadId, sha256: sha(mix), bytes: mix.length, durationMs: 2000 },
        { id: stemId, sha256: sha(stemFile), bytes: stemFile.length, durationMs: 1500 },
    ]);
});

test("a tampered file stops the commit", async (t) => {
    environment(t);
    const mix = wav();
    const stemFile = wav({ bits: 16 });
    const { committed } = completionBackend(t, [
        { id: uploadId, kind: "mix", bytes: mix.length, data: mix },
        { id: stemId, kind: "stem", bytes: stemFile.length, data: stemFile },
    ], { tamper: true });
    const response = await complete.POST(pluginRequest("/api/plugin/uploads/" + uploadId + "/complete", { body: {} }), { params: Promise.resolve({ id: uploadId }) });
    assert.equal(response.status, 422);
    assert.equal(committed.length, 0);
});

test("a non-WAV file stops the commit", async (t) => {
    environment(t);
    const fake = Buffer.from("ID3".padEnd(2000, "x"));
    const { committed } = completionBackend(t, [{ id: uploadId, kind: "mix", bytes: fake.length, data: fake }]);
    const response = await complete.POST(pluginRequest("/api/plugin/uploads/" + uploadId + "/complete", { body: {} }), { params: Promise.resolve({ id: uploadId }) });
    assert.equal(response.status, 422);
    assert.match((await json(response)).error, /WAV/);
    assert.equal(committed.length, 0);
});

test("completing a finished upload returns the original version without reading Storage", async (t) => {
    environment(t);
    const calls = backendMock(t, (call) => (rpcName(call) === "hub_plugin_completion"
        ? Response.json({ uploadId, completed: true, result: { uploadId, versionId, versionNo: 2, projectId, stems: 1, presets: 0 } }) : undefined));
    const data = await json(await complete.POST(pluginRequest("/api/plugin/uploads/" + uploadId + "/complete", { body: {} }), { params: Promise.resolve({ id: uploadId }) }));
    assert.equal(data.versionNo, 2);
    assert.equal(calls.length, 1);
});

test("an expired grant asks the plugin to renew", async (t) => {
    environment(t);
    backendMock(t, () => Response.json({ code: "55000", message: "Request a new upload grant first" }, { status: 400 }));
    const response = await complete.POST(pluginRequest("/api/plugin/uploads/" + uploadId + "/complete", { body: {} }), { params: Promise.resolve({ id: uploadId }) });
    assert.equal(response.status, 410);
});

test("recommendations reach the plugin and its decisions are reported back", async (t) => {
    environment(t);
    const statuses = [];
    backendMock(t, (call) => {
        if (rpcName(call) === "hub_plugin_recommendations")
            return Response.json([{ id: recId, versionId, versionNo: 1, title: "Brighter", note: "", preset, status: "proposed", authorName: "Mix Engineer" }]);
        if (rpcName(call) === "hub_plugin_recommendation_status") { statuses.push(call.body); return Response.json({ ok: true }); }
    });
    const list = await json(await recommendations.GET(pluginRequest("/api/plugin/recommendations", { method: "GET" })));
    assert.equal(list.recommendations[0].preset.schema, 1);
    const params = { params: Promise.resolve({ id: recId }) };
    assert.equal((await recommendationStatus.POST(pluginRequest("/api/plugin/recommendations/" + recId, { body: { status: "applied" } }), params)).status, 200);
    assert.deepEqual(statuses, [{ p_credential_hash: sha(deviceToken), p_recommendation: recId, p_status: "applied" }]);
    assert.equal((await recommendationStatus.POST(pluginRequest("/api/plugin/recommendations/" + recId, { body: { status: "proposed" } }), params)).status, 422);
});

test("cleanup needs the cron secret and deletes abandoned objects", async (t) => {
    environment(t);
    process.env.CRON_SECRET = "c".repeat(32);
    const deleted = [];
    backendMock(t, (call) => {
        if (rpcName(call) === "hub_plugin_cleanup_candidates") return Response.json([{ uploadId, ownerId: accountId, files: [uploadId + ".wav", "../etc.wav"] }]);
        if (call.method === "DELETE") { deleted.push(call.body); return Response.json([]); }
    });
    const denied = new Request(origin + "/api/plugin/cleanup", { headers: { authorization: "Bearer wrong" } });
    assert.equal((await cleanup.GET(denied)).status, 404);
    const allowed = new Request(origin + "/api/plugin/cleanup", { headers: { authorization: "Bearer " + "c".repeat(32) } });
    assert.deepEqual(await json(await cleanup.GET(allowed)), { cleaned: 1 });
    assert.deepEqual(deleted, [{ prefixes: [accountId + "/" + uploadId + ".wav"] }], "only well-formed names are deleted");
});

// ---------------------------------------------------------------------------
// Signed-in web routes

test("the web approval flow hashes the typed code and uses the caller's JWT", async (t) => {
    environment(t);
    cookies(t);
    const seen = [];
    backendMock(t, (call) => {
        seen.push(call);
        assert.equal(call.headers.Authorization, "Bearer " + callerJwt, "account RPCs run as the caller");
        assert.equal(call.headers.apikey, key);
        if (rpcName(call) === "hub_plugin_pair_inspect") return Response.json({ deviceName: "Studio", expiresAt: "x", projects: [{ id: projectId, title: "Debut" }] });
        if (rpcName(call) === "hub_plugin_pair_approve") return Response.json({ ok: true });
    });
    const inspected = await json(await studio.POST(webRequest({ accountId, action: "inspect", code: "abcd-6789" })));
    assert.equal(inspected.deviceName, "Studio");
    assert.equal(seen[0].body.p_code_hash, pairingCodeHash("ABCD6789"));
    assert.deepEqual(await json(await studio.POST(webRequest({ accountId, action: "approve", code: "ABCD6789", projectId }))), { ok: true });
    assert.deepEqual(seen[1].body, { p_code_hash: pairingCodeHash("ABCD6789"), p_project: projectId });
});

test("the web route rejects cross-site requests, bad input and changed sessions", async (t) => {
    environment(t);
    cookies(t);
    const calls = backendMock(t, () => Response.json([]));
    assert.equal((await studio.POST(webRequest({ accountId, action: "devices" }, { origin: "https://evil.example" }))).status, 403);
    assert.equal((await studio.POST(webRequest({ accountId, action: "recommend", versionId, title: "x", preset: {} }))).status, 422);
    assert.equal(calls.length, 0);
    const other = "99999999-9999-4999-8999-999999999999";
    assert.equal((await studio.POST(webRequest({ accountId: other, action: "devices" }))).status, 401);
});

test("engineers send recommendations and owners decide", async (t) => {
    environment(t);
    cookies(t);
    const bodies = [];
    backendMock(t, (call) => {
        bodies.push([rpcName(call), call.body]);
        if (rpcName(call) === "hub_review_recommend") return Response.json(recId);
        if (rpcName(call) === "hub_review_recommendation_status") return Response.json(null);
        if (rpcName(call) === "hub_review_recommendations") return Response.json([]);
        if (rpcName(call) === "hub_review_assets") return Response.json([{ id: stemId, kind: "stem", name: "Vox.wav" }]);
    });
    assert.deepEqual(await json(await studio.POST(webRequest({ accountId, action: "recommend", versionId, title: "Brighter", note: " Less mud ", preset }))), { recommendationId: recId });
    assert.deepEqual(bodies[0], ["hub_review_recommend", { p_version: versionId, p_title: "Brighter", p_note: "Less mud", p_preset: preset }]);
    assert.deepEqual(await json(await studio.POST(webRequest({ accountId, action: "decide", recommendationId: recId, status: "declined" }))), { ok: true });
    assert.equal((await json(await studio.POST(webRequest({ accountId, action: "assets", versionId })))).assets[0].kind, "stem");
});

test("permission errors from the database come back as 403/404", async (t) => {
    environment(t);
    cookies(t);
    backendMock(t, (call) => (call.url.includes("hub_review_recommend")
        ? Response.json({ code: "42501", message: "Recommending requires owner, editor or reviewer" }, { status: 403 }) : undefined));
    const response = await studio.POST(webRequest({ accountId, action: "recommend", versionId, title: "x", preset }));
    assert.equal(response.status, 403);
});

test("stem playback signs a 60-second link for the exact object", async (t) => {
    environment(t);
    cookies(t);
    backendMock(t, (call) => {
        if (rpcName(call) === "hub_review_asset_media") return Response.json({ bucket: "hub-plugin-uploads", owner_id: accountId, file: stemId + ".wav" });
        if (call.url === backend + "/storage/v1/object/sign/hub-plugin-uploads/" + accountId + "/" + stemId + ".wav") {
            assert.deepEqual(call.body, { expiresIn: 60 });
            return Response.json({ signedURL: "/object/sign/hub-plugin-uploads/" + accountId + "/" + stemId + ".wav?token=s" });
        }
    });
    const req = new Request(origin + "/api/review/stem/" + stemId);
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    const response = await stem.GET(req, { params: Promise.resolve({ asset: stemId }) });
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), backend + "/storage/v1/object/sign/hub-plugin-uploads/" + accountId + "/" + stemId + ".wav?token=s");
});

test("stem playback hides everything a member may not hear", async (t) => {
    environment(t);
    cookies(t);
    backendMock(t, (call) => (rpcName(call) === "hub_review_asset_media" ? Response.json({ code: "P0002" }, { status: 404 })
        : undefined));
    const req = new Request(origin + "/api/review/stem/" + stemId);
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    assert.equal((await stem.GET(req, { params: Promise.resolve({ asset: stemId }) })).status, 404);
});

test("mixes sent from the plugin play from the plugin bucket", async (t) => {
    environment(t);
    cookies(t);
    backendMock(t, (call) => {
        if (rpcName(call) === "hub_review_media") return Response.json({ bucket: "hub-plugin-uploads", owner_id: accountId, file: uploadId + ".wav" });
        if (call.url === backend + "/storage/v1/object/sign/hub-plugin-uploads/" + accountId + "/" + uploadId + ".wav")
            return Response.json({ signedURL: "/object/sign/hub-plugin-uploads/" + accountId + "/" + uploadId + ".wav?token=m" });
    });
    const req = new Request(origin + "/api/review/audio/" + versionId);
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    const response = await audio.GET(req, { params: Promise.resolve({ version: versionId }) });
    assert.equal(response.status, 307);
    assert.match(response.headers.get("location"), /hub-plugin-uploads/);
});

test("an unexpected bucket from the database is never signed", async (t) => {
    environment(t);
    cookies(t);
    const calls = backendMock(t, (call) => (rpcName(call) === "hub_review_asset_media"
        ? Response.json({ bucket: "someone-elses-bucket", owner_id: accountId, file: stemId + ".wav" }) : undefined));
    const req = new Request(origin + "/api/review/stem/" + stemId);
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    assert.equal((await stem.GET(req, { params: Promise.resolve({ asset: stemId }) })).status, 404);
    assert.equal(calls.some((c) => c.url.includes("/storage/")), false);
});
