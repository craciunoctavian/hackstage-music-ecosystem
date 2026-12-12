import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { ConnectError } from "../lib/connect-client.ts";

const hookURL = new URL("../components/connect-counts.ts", import.meta.url)
    .href;
const clientURL = new URL("../lib/connect-client.ts", import.meta.url).href;
const pollURL = new URL("../lib/connect-poll.ts", import.meta.url).href;
const hookKey = Symbol.for("hackstage.connect.counts.hooks");
const requestKey = Symbol.for("hackstage.connect.counts.request");
const dataModule = (source) => ({
    url: "data:text/javascript," + encodeURIComponent(source),
    shortCircuit: true,
});
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (context.parentURL === hookURL) {
            if (specifier === "react")
                return dataModule(`
        const hooks = () => globalThis[Symbol.for("hackstage.connect.counts.hooks")];
        export const useState = initial => hooks().useState(initial);
        export const useEffect = (effect, deps) => hooks().useEffect(effect, deps);
      `);
            if (specifier === "@/lib/connect-poll") return nextResolve(pollURL, context);
        }
        if (context.parentURL === pollURL) {
            if (specifier === "./connect-client")
                return dataModule(`
        export { ConnectError } from ${JSON.stringify(clientURL)};
        export const connectRequest = (...args) => globalThis[Symbol.for("hackstage.connect.counts.request")](...args);
      `);
        }
        return nextResolve(specifier, context);
    },
});
let renderCounts, watchConnect, refreshConnect, connectChanged;
try {
    ({ watchConnect, refreshConnect, connectChanged } = await import(pollURL));
    ({ useConnectCounts: renderCounts } =
        await import("../components/connect-counts.ts"));
} finally {
    hooks.deregister();
}

class PageTarget extends EventTarget {
    listeners = new Map();
    addEventListener(type, listener, options) {
        super.addEventListener(type, listener, options);
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(listener);
    }
    removeEventListener(type, listener, options) {
        super.removeEventListener(type, listener, options);
        this.listeners.get(type)?.delete(listener);
    }
    get listenerCount() {
        return [...this.listeners.values()].reduce(
            (total, listeners) => total + listeners.size,
            0,
        );
    }
}

function setup(t, { hidden = false, accountId = "account-a" } = {}) {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const window = new PageTarget();
    window.setTimeout = (...args) => globalThis.setTimeout(...args);
    window.setInterval = (...args) => globalThis.setInterval(...args);
    const document = new PageTarget();
    document.hidden = hidden;
    const originals = new Map(
        ["window", "document"].map((name) => [
            name,
            Object.getOwnPropertyDescriptor(globalThis, name),
        ]),
    );
    Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: window,
    });
    Object.defineProperty(globalThis, "document", {
        configurable: true,
        value: document,
    });

    const calls = [];
    globalThis[requestKey] = (accountId, action, values, signal) =>
        new Promise((resolve, reject) => {
            assert.ok(signal instanceof AbortSignal);
            assert.deepEqual(values, {});
            // Deliberately ignore abort: guards must also reject transports that settle late.
            calls.push({ accountId, action, signal, resolve, reject });
        });

    const slots = [];
    let cursor = 0;
    let effects = [];
    let rendering = false;
    let rerender = false;
    let mounted = true;
    let writes = 0;
    let result;
    function slot(kind, initial) {
        const index = cursor++;
        if (index === slots.length) slots.push({ kind, ...initial() });
        assert.equal(slots[index].kind, kind, "hook order must stay stable");
        return slots[index];
    }
    // This is a small hook harness, not a DOM renderer. It queues state updaters,
    // commits dependency-aware effects after render, and runs their real cleanups.
    const react = {
        useState(initial) {
            const cell = slot("state", () => ({
                value: typeof initial === "function" ? initial() : initial,
                updates: [],
            }));
            for (const update of cell.updates.splice(0))
                cell.value =
                    typeof update === "function" ? update(cell.value) : update;
            return [
                cell.value,
                (update) => {
                    writes++;
                    cell.updates.push(update);
                    if (rendering) rerender = true;
                },
            ];
        },
        useEffect(effect, deps) {
            const cell = slot("effect", () => ({
                deps: undefined,
                cleanup: undefined,
            }));
            if (
                !cell.deps ||
                deps.some((value, index) => !Object.is(value, cell.deps[index]))
            ) {
                effects.push(() => {
                    cell.cleanup?.();
                    cell.deps = deps;
                    cell.cleanup = effect();
                });
            }
        },
    };
    function render(...accounts) {
        assert.ok(mounted);
        if (accounts.length) accountId = accounts[0];
        let attempts = 0;
        do {
            assert.ok(
                ++attempts < 25,
                "render-time state updates must converge",
            );
            cursor = 0;
            effects = [];
            rerender = false;
            rendering = true;
            globalThis[hookKey] = react;
            try {
                result = renderCounts(accountId);
            } finally {
                rendering = false;
                delete globalThis[hookKey];
            }
            assert.equal(cursor, slots.length);
        } while (rerender);
        for (const effect of effects) effect();
    }
    function unmount() {
        if (!mounted) return;
        mounted = false;
        for (const cell of slots) if (cell.kind === "effect") cell.cleanup?.();
    }
    t.after(() => {
        unmount();
        for (const [name, descriptor] of originals) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        }
        delete globalThis[requestKey];
        delete globalThis[hookKey];
    });
    render();
    const h = {
        window,
        document,
        calls,
        render,
        unmount,
        get writes() {
            return writes;
        },
        get counts() {
            return { messages: result.messages, alerts: result.alerts };
        },
        emit(type) {
            (type === "visibilitychange" ? document : window).dispatchEvent(
                new Event(type),
            );
        },
        async settle() {
            // setImmediate is not mocked; it drains promise chains without advancing polling time.
            await new Promise((resolve) => setImmediate(resolve));
            if (mounted) render();
        },
        async tick(ms) {
            t.mock.timers.tick(ms);
            await h.settle();
        },
        batch() {
            const [inbox, alerts] = calls.slice(-2);
            assert.equal(inbox.action, "inbox");
            assert.equal(alerts.action, "alerts");
            assert.equal(inbox.signal, alerts.signal);
            return {
                inbox,
                alerts,
                succeed(messages, count) {
                    inbox.resolve({
                        unread: messages,
                        requests: [],
                        threads: [],
                    });
                    alerts.resolve({
                        unread: count,
                        alerts: [],
                        emailOptIn: false,
                    });
                },
            };
        },
        async seed(messages = 5, alerts = 8) {
            await h.tick(0);
            h.batch().succeed(messages, alerts);
            await h.settle();
            assert.deepEqual(h.counts, { messages, alerts });
        },
    };
    return h;
}

const zero = { messages: 0, alerts: 0 };

test("signed-out counts stay empty without requests until an account signs in", async (t) => {
    const h = setup(t, { accountId: null });
    await h.tick(30000);
    for (const event of ["focus", "connect-changed", "visibilitychange"])
        h.emit(event);
    assert.deepEqual(h.counts, zero);
    assert.equal(h.calls.length, 0);
    assert.equal(h.window.listenerCount + h.document.listenerCount, 0);
    h.render("account-a");
    await h.seed(2, 1);
});

test("initial transient failures stay empty and polling recovers", async (t) => {
    const h = setup(t);
    await h.tick(0);
    h.batch().inbox.reject(new TypeError("Offline"));
    h.batch().alerts.reject(new ConnectError(503, "Unavailable"));
    await h.settle();
    assert.deepEqual(h.counts, zero);
    await h.tick(10000);
    h.batch().succeed(3, 4);
    await h.settle();
    assert.deepEqual(h.counts, { messages: 3, alerts: 4 });
});

test("counts load initially, refresh every ten seconds, and accept confirmed zeros", async (t) => {
    const h = setup(t);
    assert.deepEqual(h.counts, zero);
    assert.equal(h.calls.length, 0);
    await h.seed();
    h.render();
    await h.tick(9999);
    assert.equal(
        h.calls.length,
        2,
        "same-account renders must not restart polling",
    );
    await h.tick(1);
    assert.equal(h.calls.length, 4);
    h.batch().succeed(0, 0);
    await h.settle();
    assert.deepEqual(h.counts, zero);
});

for (const [name, failure] of [
    ["network", () => new TypeError("Failed to fetch")],
    ["500", () => new ConnectError(500, "Server error")],
    ["503", () => new ConnectError(503, "Unavailable")],
    ["rate limit", () => new ConnectError(429, "Try later")],
    ["malformed JSON", () => new SyntaxError("Unexpected JSON")],
    [
        "untyped status",
        () => Object.assign(new Error("Unconfirmed status"), { status: 401 }),
    ],
]) {
    test(`${name} failures preserve last-confirmed counts and allow poll recovery`, async (t) => {
        const h = setup(t);
        await h.seed();
        await h.tick(10000);
        const batch = h.batch();
        batch.inbox.reject(failure());
        batch.alerts.reject(failure());
        await h.settle();
        assert.deepEqual(h.counts, { messages: 5, alerts: 8 });
        assert.equal(batch.inbox.signal.aborted, false);
        await h.tick(10000);
        assert.equal(h.calls.length, 6);
        h.batch().succeed(2, 3);
        await h.settle();
        assert.deepEqual(h.counts, { messages: 2, alerts: 3 });
    });
}

test("resources update independently, including zero, without overlapping a pending sibling", async (t) => {
    const h = setup(t);
    await h.seed();
    await h.tick(10000);
    const batch = h.batch();
    batch.inbox.resolve({ unread: 12 });
    await h.settle();
    assert.deepEqual(
        h.counts,
        { messages: 12, alerts: 8 },
        "do not wait for alerts to settle",
    );
    await h.tick(30000);
    assert.equal(
        h.calls.length,
        4,
        "polls cannot overlap even after one resource finishes",
    );
    batch.alerts.reject(new TypeError("Offline"));
    await h.settle();
    assert.deepEqual(h.counts, { messages: 12, alerts: 8 });

    await h.tick(10000);
    h.batch().inbox.reject(new ConnectError(502, "Bad gateway"));
    h.batch().alerts.resolve({ unread: 0 });
    await h.settle();
    assert.deepEqual(h.counts, { messages: 12, alerts: 0 });

    await h.tick(10000);
    h.batch().inbox.resolve({ unread: 0 });
    h.batch().alerts.reject(new ConnectError(429, "Rate limited"));
    await h.settle();
    assert.deepEqual(h.counts, zero);
});

test("malformed count responses preserve only the affected resource", async (t) => {
    const h = setup(t);
    await h.seed();
    for (const value of [
        null,
        undefined,
        {},
        { unread: "0" },
        { unread: -1 },
        { unread: NaN },
        { unread: Infinity },
        { unread: 1.5 },
        { unread: Number.MAX_SAFE_INTEGER + 1 },
    ]) {
        await h.tick(10000);
        h.batch().inbox.resolve(value);
        h.batch().alerts.resolve({ unread: 4 });
        await h.settle();
        assert.deepEqual(h.counts, { messages: 5, alerts: 4 });
        await h.tick(10000);
        h.batch().inbox.resolve({ unread: 5 });
        h.batch().alerts.resolve(value);
        await h.settle();
        assert.deepEqual(h.counts, { messages: 5, alerts: 4 });
    }
});

for (const status of [401, 403, 404]) {
    for (const action of ["inbox", "alerts"]) {
        for (const order of ["before", "after"]) {
            test(`${status} from ${action} clears both when sibling succeeds ${order} denial`, async (t) => {
                const h = setup(t);
                await h.seed();
                await h.tick(10000);
                const batch = h.batch();
                const sibling = batch[action === "inbox" ? "alerts" : "inbox"];
                if (order === "before") {
                    sibling.resolve({ unread: 99 });
                    await h.settle();
                    assert.deepEqual(
                        h.counts,
                        action === "inbox"
                            ? { messages: 5, alerts: 99 }
                            : { messages: 99, alerts: 8 },
                    );
                }
                batch[action].reject(
                    new ConnectError(status, "Protected resource unavailable"),
                );
                await h.settle();
                assert.deepEqual(h.counts, zero);
                assert.equal(sibling.signal.aborted, true);

                await h.tick(10000);
                assert.equal(
                    h.calls.length,
                    6,
                    "denial must not leave the next poll locked behind its aborted sibling",
                );
                const recovery = h.batch();
                if (order === "after") {
                    sibling.resolve({ unread: 99 });
                    await h.settle();
                    assert.deepEqual(
                        h.counts,
                        zero,
                        "late success cannot restore protected counts",
                    );
                    await h.tick(10000);
                    assert.equal(
                        h.calls.length,
                        6,
                        "old completion must not release the new pending poll",
                    );
                }
                recovery.succeed(1, 2);
                await h.settle();
                assert.deepEqual(h.counts, { messages: 1, alerts: 2 });
            });
        }
    }
}

test("authorization failure wins over sibling success batched before the next render", async (t) => {
    const h = setup(t);
    await h.seed();
    await h.tick(10000);
    h.batch().inbox.resolve({ unread: 99 });
    h.batch().alerts.reject(new ConnectError(401, "Signed out"));
    await h.settle();
    assert.deepEqual(h.counts, zero);
});

test("account switches isolate counts and ignore old success and authorization failures", async (t) => {
    const h = setup(t);
    await h.seed();
    await h.tick(10000);
    const old = h.batch();
    h.render("account-b");
    assert.deepEqual(h.counts, zero);
    assert.equal(old.inbox.signal.aborted, true);
    await h.tick(0);
    const next = h.batch();
    assert.equal(next.inbox.accountId, "account-b");
    old.inbox.resolve({ unread: 99 });
    old.alerts.reject(new ConnectError(403, "Old account"));
    await h.settle();
    assert.deepEqual(h.counts, zero);
    next.succeed(3, 6);
    await h.settle();
    assert.deepEqual(h.counts, { messages: 3, alerts: 6 });
    h.render("account-a");
    assert.deepEqual(h.counts, zero);
    await h.tick(0);
    h.batch().inbox.reject(new TypeError("Offline"));
    h.batch().alerts.resolve({ unread: 2 });
    await h.settle();
    assert.deepEqual(h.counts, { messages: 0, alerts: 2 });
});

test("switching away and back before the other account responds cannot revive old counts", async (t) => {
    const h = setup(t);
    await h.seed();
    h.render("account-b");
    await h.tick(0);
    const other = h.batch();
    h.render("account-a");
    assert.deepEqual(h.counts, zero);
    assert.equal(other.inbox.signal.aborted, true);
    await h.tick(0);
    const current = h.batch();
    other.succeed(90, 91);
    await h.settle();
    assert.deepEqual(h.counts, zero);
    current.succeed(2, 4);
    await h.settle();
    assert.deepEqual(h.counts, { messages: 2, alerts: 4 });
});

test("logout clears counts, aborts requests, stops polling, and does not cache counts on re-login", async (t) => {
    const h = setup(t);
    await h.seed();
    await h.tick(10000);
    const old = h.batch();
    h.render(undefined);
    assert.deepEqual(h.counts, zero);
    assert.equal(old.inbox.signal.aborted, true);
    assert.equal(h.window.listenerCount + h.document.listenerCount, 0);
    const writes = h.writes;
    old.inbox.resolve({ unread: 99 });
    old.alerts.reject(new ConnectError(401, "Signed out"));
    await h.settle();
    assert.equal(h.writes, writes);
    await h.tick(30000);
    h.emit("focus");
    assert.equal(h.calls.length, 4);
    h.render("account-a");
    assert.deepEqual(h.counts, zero);
    await h.tick(0);
    h.batch().succeed(1, 0);
    await h.settle();
    assert.deepEqual(h.counts, { messages: 1, alerts: 0 });
});

for (const event of ["focus", "connect-changed"]) {
    test(`${event} aborts and supersedes a refresh without accepting queued or stale results`, async (t) => {
        const h = setup(t);
        await h.seed();
        await h.tick(10000);
        const old = h.batch();
        old.inbox.resolve({ unread: 99 });
        await Promise.resolve(); // Queue the functional state updater without rendering it yet.
        h.emit(event);
        assert.equal(old.inbox.signal.aborted, true);
        assert.equal(h.calls.length, 6);
        const next = h.batch();
        old.alerts.reject(new ConnectError(404, "Stale denial"));
        await h.settle();
        assert.deepEqual(h.counts, { messages: 5, alerts: 8 });
        await h.tick(10000);
        assert.equal(h.calls.length, 6);
        assert.equal(next.inbox.signal.aborted, false);
        next.succeed(3, 4);
        await h.settle();
        assert.deepEqual(h.counts, { messages: 3, alerts: 4 });
    });
}

test("hidden pages skip polls and focus, abort on hide, and refresh on becoming visible", async (t) => {
    const h = setup(t, { hidden: true });
    await h.tick(0);
    await h.tick(10000);
    h.emit("focus");
    h.emit("connect-changed");
    assert.equal(h.calls.length, 0);
    h.document.hidden = false;
    h.emit("visibilitychange");
    assert.equal(h.calls.length, 2);
    h.batch().succeed(2, 3);
    await h.settle();
    h.emit("focus");
    const old = h.batch();
    h.document.hidden = true;
    h.emit("visibilitychange");
    assert.equal(old.inbox.signal.aborted, true);
    old.succeed(90, 91);
    await h.settle();
    await h.tick(30000);
    assert.equal(h.calls.length, 4);
    assert.deepEqual(h.counts, { messages: 2, alerts: 3 });
    h.document.hidden = false;
    h.emit("visibilitychange");
    assert.equal(h.calls.length, 6);
    h.batch().succeed(4, 5);
    await h.settle();
    assert.deepEqual(h.counts, { messages: 4, alerts: 5 });
});

for (const started of [false, true]) {
    test(`unmount ${started ? "during a request" : "before initial load"} cancels timers, listeners, and late updates`, async (t) => {
        const h = setup(t);
        let old;
        if (started) {
            await h.tick(0);
            old = h.batch();
        }
        h.unmount();
        assert.equal(h.window.listenerCount + h.document.listenerCount, 0);
        const writes = h.writes;
        if (old) {
            assert.equal(old.inbox.signal.aborted, true);
            old.inbox.resolve({ unread: 99 });
            old.alerts.reject(new ConnectError(401, "Late denial"));
        }
        await h.tick(30000);
        for (const event of ["focus", "connect-changed", "visibilitychange"])
            h.emit(event);
        await h.settle();
        assert.equal(h.writes, writes);
        assert.equal(h.calls.length, started ? 2 : 0);
    });
}

test("navigation, inbox, alerts page and modal share a batch and one polling clock", async (t) => {
    const h = setup(t);
    const updates = [];
    const subscribe = (key, name) => watchConnect("account-a", {
        [key]: data => updates.push([name, data.unread]),
        failed: () => updates.push([name, "failed"]),
    });
    const inbox = subscribe("inbox", "messages");
    const page = subscribe("alerts", "page");
    await h.tick(0);
    const modal = subscribe("alerts", "modal");
    refreshConnect("account-a", "inbox");
    refreshConnect("account-a", "alerts");
    await h.tick(0);
    assert.equal(h.calls.length, 2);
    h.batch().succeed(3, 5);
    await h.settle();
    assert.deepEqual(updates, [["messages", 3], ["page", 5], ["modal", 5]]);
    assert.deepEqual(h.counts, { messages: 3, alerts: 5 });
    await h.tick(10000);
    modal();
    assert.equal(h.calls.length, 4);
    assert.equal(h.batch().alerts.signal.aborted, false);
    h.batch().succeed(1, 0);
    await h.settle();
    assert.deepEqual(updates.slice(3), [["messages", 1], ["page", 0]]);
    h.emit("focus");
    h.emit("visibilitychange");
    assert.equal(h.calls.length, 6);
    h.unmount();
    inbox();
    assert.equal(h.batch().alerts.signal.aborted, false);
    page();
    assert.equal(h.batch().alerts.signal.aborted, true);
    assert.equal(h.window.listenerCount + h.document.listenerCount, 0);
});

test("post-write bursts invalidate pre-write data once, scoped to the writer", async (t) => {
    const h = setup(t);
    await h.tick(0);
    const old = h.batch();
    const seen = [];
    const leave = watchConnect("account-b", {
        alerts: data => seen.push(data.unread),
        failed: () => seen.push("denied"),
    });
    await h.tick(0);
    const other = h.calls.at(-1);
    assert.equal(other.accountId, "account-b");
    connectChanged("account-a");
    connectChanged("account-a");
    await h.tick(0);
    assert.equal(h.calls.length, 5);
    assert.equal(other.signal.aborted, false);
    assert.equal(old.inbox.signal.aborted, true);
    old.succeed(30, 40);
    other.resolve({ unread: 11 });
    h.batch().succeed(0, 2);
    await h.settle();
    assert.deepEqual(seen, [11]);
    assert.deepEqual(h.counts, { messages: 0, alerts: 2 });
    leave();
});

test("a newly mounted page rechecks access, and denial clears every live consumer", async (t) => {
    const h = setup(t);
    await h.seed();
    const seen = [];
    const leave = watchConnect("account-a", {
        alerts: () => seen.push("stale"),
        failed: (_, cause, denied) => seen.push([cause.status, denied]),
    });
    assert.deepEqual(seen, []);
    await h.tick(0);
    assert.equal(h.calls.length, 3);
    assert.equal(h.calls.at(-1).action, "alerts");
    h.calls.at(-1).reject(new ConnectError(403, "Denied"));
    await h.settle();
    assert.deepEqual(h.counts, zero);
    assert.deepEqual(seen, [[403, true]]);
    leave();
});
