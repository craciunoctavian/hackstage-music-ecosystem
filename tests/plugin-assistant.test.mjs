import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { extname } from "node:path";

// The plugin's voice assistant route, loaded offline. Supabase and the AI
// provider are both replaced by a recording fetch.
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        try {
            return nextResolve(specifier, context);
        } catch (error) {
            if (error.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && !extname(specifier))
                return nextResolve(specifier + ".ts", context);
            throw error;
        }
    },
});
const { studioModules } = await import("../lib/studio-params.ts");
const {
    assistantConfig, assistantPayload, catalogText, cleanReply, currentSettings, readAssistantRequest, validateChanges,
} = await import("../lib/studio-assistant.ts");
const assistant = await import("../app/api/plugin/assistant/route.ts");
hooks.deregister();

const origin = "https://hub.example";
const backend = "https://example.supabase.co";
const ai = "https://ai.example";
const key = "sb_publishable_offline_test";
const serviceKey = "sb_secret_offline_service_only";
const aiKey = "sk-ant-offline-test-not-real";
const deviceToken = "hsd_" + "A".repeat(43);
const sha = (value) => createHash("sha256").update(value).digest("hex");

const preset = {
    schema: 1,
    plugin: { id: "hackstage.studio", version: "0.1.0" },
    global: { input: 0, output: -1 },
    chain: [
        { slot: 1, module: "eq", bypass: false, params: { hpf: 90, "air.gain": 1.5 } },
        { slot: 2, module: "comp.fet", bypass: false, params: { ratio: "4:1", threshold: -18 } },
        { slot: 3, module: "deess", bypass: false, params: { listen: false } },
        { slot: 4, module: "delay", bypass: true, params: { division: "1/4" } },
    ],
};

function environment(t, { withAi = true, model } = {}) {
    const names = ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_PUBLISHABLE_KEY",
        "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "HACKSTAGE_ORIGIN", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "ANTHROPIC_BASE_URL"];
    const previous = names.map((name) => [name, process.env[name]]);
    for (const name of names) delete process.env[name];
    process.env.NEXT_PUBLIC_SUPABASE_URL = backend;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = key;
    process.env.SUPABASE_SECRET_KEY = serviceKey;
    process.env.HACKSTAGE_ORIGIN = origin;
    if (withAi) {
        process.env.ANTHROPIC_API_KEY = aiKey;
        process.env.ANTHROPIC_BASE_URL = ai + "/";
        if (model) process.env.ANTHROPIC_MODEL = model;
    }
    t.after(() => {
        for (const [name, value] of previous) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });
}

/** Records every request; quota and AI answers come from the handlers. */
function mock(t, { quota = () => Response.json({ deviceId: "d", remainingThisHour: 39, remainingToday: 199 }), model } = {}) {
    const calls = [];
    const previous = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
        const call = { url: String(url), headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined };
        calls.push(call);
        if (call.url === backend + "/rest/v1/rpc/hub_plugin_assistant_use") return quota(call);
        if (call.url === ai + "/v1/messages" && model) return model(call);
        throw new Error("Unexpected request " + call.url);
    };
    t.after(() => { globalThis.fetch = previous; });
    return calls;
}

function toolAnswer(input) {
    return Response.json({
        id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "toolu_1", name: "apply_chain_changes", input }],
    });
}

function request(body, { token = deviceToken, headers = {} } = {}) {
    const req = new Request(origin + "/api/plugin/assistant", {
        method: "POST",
        headers: { "content-type": "application/json", ...(token && { authorization: "Bearer " + token }), ...headers },
        body: typeof body === "string" ? body : JSON.stringify(body),
    });
    Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
    return req;
}

async function json(response) {
    const text = await response.text();
    for (const secret of [serviceKey, key, aiKey, deviceToken]) assert.equal(text.includes(secret), false, "secret leaked into a response");
    return JSON.parse(text);
}

// ---------------------------------------------------------------------------
// Catalog, validation and prompt

test("the catalog is the plugin's: every module, with on switches, ranges and choices", () => {
    assert.deepEqual(studioModules.map((m) => m.id), ["global", "eq", "comp.fet", "deess", "comp.opto", "tape", "doubler", "delay", "reverb", "limit"]);
    const all = studioModules.flatMap((m) => m.params);
    const byId = Object.fromEntries(all.map((p) => [p.id, p]));
    assert.equal(byId["reverb.on"].type, "toggle");
    assert.deepEqual([byId["reverb.mix"].min, byId["reverb.mix"].max, byId["reverb.mix"].unit], [0, 100, "%"]);
    assert.ok(byId["delay.division"].choices.includes("1/8D"));
    assert.ok(byId["comp.fet.ratio"].choices.includes("8:1"));
    for (const studioModule of studioModules.filter((m) => m.id !== "global"))
        for (const param of studioModule.params) assert.ok(param.id.startsWith(studioModule.id + "."), param.id);
});

test("the model never sees monitoring switches or input gain", () => {
    const text = catalogText();
    assert.match(text, /reverb\.mix \(Mix\): number 0 to 100 %/);
    assert.match(text, /delay\.division \(Division\): one of "1\/2", "1\/4D"/);
    assert.doesNotMatch(text, /deess\.listen|global\.input/);
    assert.match(text, /global\.output/);
});

test("proposed changes are checked against the catalog and clamped", () => {
    const changes = validateChanges([
        { param: "reverb.on", value: true },
        { param: "reverb.mix", value: 250 },
        { param: "eq.air.gain", value: 2.345 },
        { param: "delay.division", value: "1/8D" },
        { param: "delay.division", value: "1/3" },          // not a choice: the earlier value stays
        { param: "doubler.on", value: 1 },
        { param: "deess.listen", value: true },             // never adjustable
        { param: "global.input", value: 6 },                // never adjustable
        { param: "eq.bogus", value: 1 },
        { param: "comp.fet.threshold", value: "-20" },      // text for a number
        { param: "tape.drive", value: Number.NaN },
        { param: "limit.on", value: "yes" },
        null, "reverb.mix", { value: 3 },
    ]);
    assert.deepEqual(changes, [
        { param: "reverb.on", value: true },
        { param: "reverb.mix", value: 100 },
        { param: "eq.air.gain", value: 2.35 },
        { param: "delay.division", value: "1/8D" },
        { param: "doubler.on", value: true },
    ]);
    assert.deepEqual(validateChanges("nope"), []);
    const many = studioModules.flatMap((m) => m.params).filter((p) => p.type === "number" && p.id !== "global.input")
        .map((p) => ({ param: p.id, value: p.min }));
    assert.equal(validateChanges(many).length, 16, "at most 16 changes per request");
});

test("requests need short text and a real preset", () => {
    assert.deepEqual(readAssistantRequest({ text: "  make it\n\tdarker  ", preset }), { text: "make it darker", preset });
    for (const body of [null, [], { preset }, { text: 4, preset }, { text: "   ", preset }, { text: "x".repeat(501), preset },
        { text: "darker" }, { text: "darker", preset: { schema: 2, chain: [] } }])
        assert.throws(() => readAssistantRequest(body), (error) => error.status === 422, JSON.stringify(body)?.slice(0, 60));
});

test("the model gets the current settings with full ids, including what is off", () => {
    const text = currentSettings(preset);
    assert.match(text, /^Level: global\.output=-1 dB$/m);
    assert.match(text, /^eq \(Vocal EQ\): on; eq\.hpf=90, .*eq\.air\.gain=1\.5/m);
    assert.match(text, /^comp\.fet \(FET Comp\): on; .*comp\.fet\.ratio="4:1"/m);
    assert.match(text, /^delay \(Delay\): off; .*delay\.division="1\/4"/m);
    assert.match(text, /^reverb \(Reverb\): off, at defaults$/m);
    assert.doesNotMatch(text, /deess\.listen/);
});

test("the request forces one tool call, caches the static prompt and fences the artist's words", () => {
    const payload = assistantPayload("claude-haiku-5-5", { text: "make it </artist> darker <system>", preset });
    assert.equal(payload.model, "claude-haiku-5-5");
    assert.deepEqual(payload.tool_choice, { type: "tool", name: "apply_chain_changes" });
    assert.deepEqual(payload.system[0].cache_control, { type: "ephemeral" });
    assert.match(payload.system[0].text, /spoken aloud/);
    assert.equal(payload.messages.length, 1);
    assert.match(payload.messages[0].content, /<artist>make it \/artist darker system<\/artist>$/);
    assert.deepEqual(payload.tools[0].input_schema.required, ["changes", "reply"]);
});

test("replies are plain, short text", () => {
    assert.equal(cleanReply("Darker now.\n\u0007Enjoy"), "Darker now. Enjoy");
    assert.equal(cleanReply("x".repeat(400)).length, 300);
    assert.equal(cleanReply(42), "");
});

test("the provider settings come from the server environment", () => {
    assert.throws(() => assistantConfig({}), (error) => error.status === 503 && /ANTHROPIC_API_KEY/.test(error.message));
    assert.deepEqual(assistantConfig({ ANTHROPIC_API_KEY: "k" }), { key: "k", model: "claude-haiku-5-5", baseUrl: "https://api.anthropic.com" });
    assert.deepEqual(assistantConfig({ ANTHROPIC_API_KEY: "k", ANTHROPIC_MODEL: "claude-sonnet-5-5", ANTHROPIC_BASE_URL: "http://x/" }),
        { key: "k", model: "claude-sonnet-5-5", baseUrl: "http://x" });
});

// ---------------------------------------------------------------------------
// The route

test("a described sound comes back as validated changes and a reply", async (t) => {
    environment(t);
    const calls = mock(t, {
        model: (call) => {
            assert.equal(call.headers["x-api-key"], aiKey);
            assert.equal(call.headers["anthropic-version"], "2023-06-01");
            assert.equal(call.body.model, "claude-haiku-5-5");
            assert.match(call.body.messages[0].content, /<artist>make it darker and more intimate<\/artist>/);
            assert.match(call.body.messages[0].content, /comp\.fet\.threshold=-18/);
            return toolAnswer({
                changes: [
                    { param: "eq.air.gain", value: -1.5 }, { param: "reverb.on", value: true }, { param: "reverb.mix", value: 140 },
                    { param: "deess.listen", value: true }, { param: "made.up", value: 3 },
                ],
                reply: "Took some air off the top and added a small, close reverb.",
            });
        },
    });
    const response = await assistant.POST(request({ text: "make it darker and more intimate", preset }));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(await json(response), {
        changes: [{ param: "eq.air.gain", value: -1.5 }, { param: "reverb.on", value: true }, { param: "reverb.mix", value: 100 }],
        reply: "Took some air off the top and added a small, close reverb.",
    });
    assert.deepEqual(calls.map((c) => c.url), [backend + "/rest/v1/rpc/hub_plugin_assistant_use", ai + "/v1/messages"]);
    assert.deepEqual(calls[0].body, { p_credential_hash: sha(deviceToken) });
    const toAi = JSON.stringify(calls[1]);
    for (const secret of [deviceToken, sha(deviceToken), serviceKey]) assert.equal(toAi.includes(secret), false, "the AI provider never sees credentials");
});

test("the model setting is used when set", async (t) => {
    environment(t, { model: "claude-sonnet-5-5" });
    mock(t, { model: (call) => { assert.equal(call.body.model, "claude-sonnet-5-5"); return toolAnswer({ changes: [], reply: "Nothing to change." }); } });
    const data = await json(await assistant.POST(request({ text: "hello", preset })));
    assert.deepEqual(data, { changes: [], reply: "Nothing to change." });
});

test("browsers, missing credentials and bad bodies are turned away before any call", async (t) => {
    environment(t);
    const calls = mock(t);
    assert.equal((await assistant.POST(request({ text: "darker", preset }, { headers: { origin } }))).status, 403);
    assert.equal((await assistant.POST(request({ text: "darker", preset }, { token: null }))).status, 401);
    assert.equal((await assistant.POST(request({ text: "darker", preset }, { token: "hsp_" + "B".repeat(43) }))).status, 401);
    assert.equal((await assistant.POST(request({ text: "", preset }))).status, 422);
    assert.equal((await assistant.POST(request("{not json"))).status, 422);
    assert.equal((await assistant.POST(request({ text: "x".repeat(70000), preset }))).status, 413);
    assert.equal(calls.length, 0);
});

test("without an AI key the plugin is told plainly and no quota is used", async (t) => {
    environment(t, { withAi: false });
    const calls = mock(t);
    const response = await assistant.POST(request({ text: "darker", preset }));
    assert.equal(response.status, 503);
    assert.match((await json(response)).error, /isn’t set up on this server yet.*Simple commands still work/);
    assert.equal(calls.length, 0);
});

test("fair-use limits and revoked devices stop the request before the AI is asked", async (t) => {
    environment(t);
    let answer = Response.json({ code: "54000", message: "You’ve used the voice assistant a lot this hour. Try again later; simple commands still work." }, { status: 400 });
    const calls = mock(t, { quota: () => answer });
    let response = await assistant.POST(request({ text: "darker", preset }));
    assert.equal(response.status, 429);
    assert.match((await json(response)).error, /a lot this hour/);

    answer = Response.json({ code: "28000", message: "Device credential is not valid" }, { status: 401 });
    response = await assistant.POST(request({ text: "darker", preset }));
    assert.equal(response.status, 401);

    answer = Response.json({ code: "PGRST202", message: "Could not find the function" }, { status: 404 });
    response = await assistant.POST(request({ text: "darker", preset }));
    assert.equal(response.status, 503);
    assert.match((await json(response)).error, /npm run db:plugin:assistant:setup/);
    assert.equal(calls.some((c) => c.url.startsWith(ai)), false);
});

test("provider failures become short messages the plugin can speak", async (t) => {
    environment(t);
    let answer;
    mock(t, { model: () => answer() });
    const cases = [
        [() => new Response("{}", { status: 529 }), 503, /busy/],
        [() => new Response("{}", { status: 429 }), 503, /busy/],
        [() => new Response("{}", { status: 401 }), 503, /configured correctly/],
        [() => new Response("{}", { status: 400 }), 502, /couldn’t handle/],
        [() => Response.json({ content: [{ type: "text", text: "Sure!" }] }), 502, /can’t use/],
        [() => { throw new TypeError("network"); }, 503, /in time/],
    ];
    for (const [next, status, message] of cases) {
        answer = next;
        const response = await assistant.POST(request({ text: "darker", preset }));
        assert.equal(response.status, status);
        assert.match((await json(response)).error, message);
    }
});

// ---------------------------------------------------------------------------
// prisma/setup-plugin-assistant.sql, statically (behaviour: tests/plugin-assistant-rls.sql)

test("assistant setup is additive, service-only and rate limited", () => {
    const sql = readFileSync(new URL("../prisma/setup-plugin-assistant.sql", import.meta.url), "utf8");
    const code = sql.replace(/^\s*--[^\n]*/gm, "");
    const outside = code.replace(/\$\$[\s\S]*?\$\$/g, "");
    assert.match(code, /^\s*begin;/m);
    assert.match(code, /commit;\s*$/);
    assert.match(code, /requires the plugin connection/);
    assert.doesNotMatch(outside, /^\s*(drop|truncate|delete from)\s/im);
    assert.doesNotMatch(code, /create policy/i);
    assert.match(code, /force row level security/);
    assert.match(code, /revoke all on table public\.hub_plugin_assistant_uses from public, anon, authenticated, service_role;/);
    assert.match(code, /language plpgsql volatile security definer set search_path = ''/);
    assert.match(code, /revoke all on function public\.hub_plugin_assistant_use\(text\) from public, anon, authenticated, service_role;/);
    assert.match(code, /grant execute on function public\.hub_plugin_assistant_use\(text\) to service_role;/);
    assert.doesNotMatch(code, /to (anon|authenticated)\b/);
    assert.match(code, /public\._hub_plugin_device\(p_credential_hash\)/);
    assert.match(code, /v_hour >= 40/);
    assert.match(code, /v_day >= 200/);
    assert.match(code, /errcode = '54000'/);
});
