import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

const root = new URL("../", import.meta.url);
const hubURL = new URL("components/music-hub.tsx", root).href;
const renderURL = hubURL + "?render";
const hookKey = Symbol.for("hackstage.music-hub.playback.hooks");
const dataModule = (source) => ({
    url: "data:text/javascript," + encodeURIComponent(source),
    shortCircuit: true,
});
const hookModule = dataModule(`
  const hooks = () => globalThis[Symbol.for("hackstage.music-hub.playback.hooks")];
  export const useRef = value => hooks().useRef(value);
  export const useState = value => hooks().useState(value);
  export const useCallback = fn => fn;
  export const useLayoutEffect = fn => fn();
  export const useMemo = fn => fn();
  export const useEffect = () => {};
`);
const stubs = new Map(
    Object.entries({
        "./account":
            'export function useAccount() { return { account: null, loading: false, sessionError: "" } }',
        "./navigation": "export function Navigation() { return null }",
        "./player": "export function Player() { return null }",
        "./panels": "export function Panels() { return null }",
        "./dna/session":
            "export function DnaSession({ children }) { return children }",
        "@/lib/hub-client":
            'export class AccountError extends Error {} export async function getUploads() { throw new Error("Guest command harness must not fetch uploads") }',
    }).map(([specifier, source]) => [specifier, dataModule(source)]),
);

// As in connect-ui.test.mjs, resolve aliases/extensionless TS and transpile JSX.
// Only MusicHub's hooks and unrelated UI are replaced; playback helpers and JSX are real.
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (context.parentURL === hubURL || context.parentURL === renderURL) {
            if (specifier === "react" && context.parentURL === hubURL) return hookModule;
            if (stubs.has(specifier)) return stubs.get(specifier);
        }
        if (specifier.startsWith("@/")) {
            const url = new URL(specifier.slice(2), root);
            for (const extension of ["", ".ts", ".tsx"]) {
                if (existsSync(fileURLToPath(url) + extension))
                    return nextResolve(url.href + extension, context);
            }
        }
        try {
            return nextResolve(specifier, context);
        } catch (cause) {
            if (
                cause.code === "ERR_MODULE_NOT_FOUND" &&
                specifier.startsWith(".") &&
                !extname(specifier)
            ) {
                for (const extension of [".ts", ".tsx"]) {
                    const url = new URL(
                        specifier + extension,
                        context.parentURL,
                    );
                    if (existsSync(url)) return nextResolve(url.href, context);
                }
            }
            throw cause;
        }
    },
    load(url, context, nextLoad) {
        if (url === renderURL || (url.startsWith(root.href) && /\.tsx?$/.test(url)))
            return {
                format: "module",
                shortCircuit: true,
                source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
                    compilerOptions: {
                        jsx: ts.JsxEmit.ReactJSX,
                        module: ts.ModuleKind.ESNext,
                        target: ts.ScriptTarget.ES2022,
                    },
                }).outputText,
            };
        return nextLoad(url, context);
    },
});
let MusicHub, RenderHub, subscriptions, ActionsContext, Player, tracks, datasetSong;
try {
    ({ MusicHub } = await import("../components/music-hub.tsx"));
    ({ MusicHub: RenderHub } = await import(renderURL));
    subscriptions = await import("../components/hub-context.ts");
    ({ ActionsContext } = subscriptions);
    ({ tracks } = await import("../lib/music.ts"));
    ({ datasetSong } = await import("../lib/dataset-discovery.ts"));
    ({ Player } = await import(stubs.get("./player").url));
} finally {
    hooks.deregister();
}

class AudioDouble extends EventTarget {
    source = tracks[0].src;
    duration = tracks[0].duration;
    currentTime = 0;
    readyState = 1;
    paused = true;
    ended = false;
    error = null;
    playbackRate = 1;
    volume = 0.75;
    muted = false;
    calls = [];
    playRequests = [];
    get src() {
        return this.source;
    }
    set src(value) {
        if (value === this.source) return;
        this.source = value;
        this.currentTime = 0;
        this.readyState = 0;
        this.duration = NaN;
        this.ended = false;
        this.error = null;
    }
    getAttribute(name) {
        return name === "src" ? this.src : null;
    }
    emit(type) {
        if (type === "error") this.error = new Error("media unavailable");
        this.dispatchEvent(new Event(type));
    }
    pause() {
        this.calls.push("pause");
        const changed = !this.paused;
        this.paused = true;
        if (changed) this.emit("pause");
    }
    load() {
        this.calls.push("load");
        this.readyState = 0;
        this.currentTime = 0;
        this.ended = false;
        this.error = null;
        this.emit("emptied");
    }
    play() {
        this.calls.push("play");
        this.playRequests.push({ src: this.src, at: this.currentTime });
        this.paused = false;
        this.ended = false;
        this.emit("play");
        this.emit("playing");
        return Promise.resolve();
    }
    metadata(duration) {
        this.duration = duration;
        this.readyState = 1;
        this.emit("loadedmetadata");
    }
    finish() {
        this.currentTime = this.duration;
        this.paused = true;
        this.ended = true;
        this.emit("ended");
    }
}

function* elements(node) {
    if (Array.isArray(node)) {
        for (const child of node) yield* elements(child);
    } else if (node && typeof node === "object" && node.props) {
        yield node;
        yield* elements(node.props.children);
    }
}

function setup(t) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const audio = new AudioDouble();
    const slots = [];
    let cursor = 0;
    let tree, hub, player, audioProps;
    const slot = (kind, initial) => {
        const index = cursor++;
        if (index === slots.length) slots.push({ kind, value: initial() });
        assert.equal(
            slots[index].kind,
            kind,
            "manual renders must keep hook order",
        );
        return slots[index];
    };
    // This is a command-level harness, not a React renderer or DOM/browser test.
    // State/ref cells survive explicit renders; effects never run, callbacks are not memoized.
    const commandHooks = {
        useRef(initial) {
            return slot("ref", () => ({ current: initial })).value;
        },
        useState(initial) {
            const cell = slot("state", () =>
                typeof initial === "function" ? initial() : initial,
            );
            return [
                cell.value,
                (next) => {
                    cell.value =
                        typeof next === "function" ? next(cell.value) : next;
                },
            ];
        },
    };
    function render() {
        cursor = 0;
        globalThis[hookKey] = commandHooks;
        try {
            tree = MusicHub({ children: null });
        } finally {
            delete globalThis[hookKey];
        }
        assert.equal(cursor, slots.length);
        assert.equal(
            tree.type,
            ActionsContext.Provider,
            "inspect the actual ActionsContext value",
        );
        hub = { ...tree.props.value, ...tree.props.children.props };
        const nodes = [...elements(tree)];
        const audioElements = nodes.filter((node) => node.type === "audio");
        const players = nodes.filter((node) => node.type === Player);
        assert.equal(
            audioElements.length,
            1,
            "all commands share one audio element",
        );
        assert.equal(players.length, 1);
        audioProps = audioElements[0].props;
        player = players[0].props;
        if (audioProps.ref.current === null) audioProps.ref.current = audio;
        assert.equal(audioProps.ref.current, audio);
        assert.equal(hub.audio, audioProps.ref);
        assert.equal(player.audio, hub.audio);
    }
    // Route native events to the current, real <audio> JSX handlers on every render.
    for (const [event, prop] of Object.entries({
        playing: "onPlaying",
        pause: "onPause",
        ended: "onEnded",
        error: "onError",
    })) {
        audio.addEventListener(event, (nativeEvent) =>
            audioProps[prop]({
                currentTarget: audio,
                target: audio,
                nativeEvent,
            }),
        );
    }
    render();
    return {
        audio,
        render,
        get hub() {
            return hub;
        },
        get player() {
            return player;
        },
        get tree() {
            return tree;
        },
    };
}

const mix = (version, duration = 100, project = "project-a") => ({
    id: "review:" + version,
    title: "Mix " + version,
    credits: [],
    cover: "/art/6.webp",
    src: "/api/review/audio/" + version,
    duration,
    reviewProjectId: project,
    reviewVersionId: version,
});
const a = mix("a");
const b = mix("b", 80);
const c = mix("c", 90);
function output(h, volume, muted = true) {
    h.player.setOutput(volume, muted);
    h.render();
}
function comparison(h, track = a, options = {}) {
    h.hub.reviewPlay(track, { at: 42, previewGain: 0.25, ...options });
    h.render();
    h.audio.metadata(track.duration);
    h.render();
}
function assertOutput(h, volume, muted = true) {
    assert.ok(
        Math.abs(h.audio.volume - volume) < 1e-12,
        `effective volume ${h.audio.volume} should equal ${volume}`,
    );
    assert.equal(
        h.audio.muted,
        muted,
        "source changes must not change the user's mute selection",
    );
}

// play() resolves immediately and media time advances only when assigned below.
// Mock timers exercise ownership/cancellation, not actual decoding or browser timing.
test("MusicHub exposes transport commands shared with the footer and handles media events", (t) => {
    const h = setup(t);
    assert.equal(typeof h.hub.togglePlayback, "function");
    assert.equal(typeof h.player.togglePlayback, "function");
    h.hub.togglePlayback();
    h.render();
    assert.equal(h.hub.playing, true);
    assert.equal(h.hub.recent[0], tracks[0]);
    h.audio.pause();
    h.render();
    assert.equal(h.hub.playing, false);
    h.audio.emit("playing");
    h.render();
    assert.equal(
        h.hub.playing,
        false,
        "a stale playing event cannot override a paused element",
    );
    h.player.togglePlayback();
    h.render();
    assert.equal(h.hub.playing, true);
});

for (const kind of ["hook", "full song"]) {
    test(`normalized comparison -> Discovery ${kind} restores the latest user volume without unmuting`, (t) => {
        const h = setup(t);
        output(h, 0.37);
        comparison(h);
        assertOutput(h, 0.37 * 0.25);
        output(h, 0.64);
        assertOutput(h, 0.64 * 0.25);
        if (kind === "hook") h.hub.playHook(tracks[2], 24, 20);
        else h.hub.playFullSong(tracks[2]);
        h.render();
        assertOutput(h, 0.64);
        h.audio.metadata(tracks[2].duration);
        h.render();
        assert.equal(h.hub.current, tracks[2]);
        assert.equal(h.audio.currentTime, kind === "hook" ? 24 : 0);
        assert.equal(h.hub.playing, true);
        output(h, 0.51);
        assertOutput(h, 0.51, true); // The stored gain, not just one volume assignment, was reset.
    });
}

for (const paused of [false, true]) {
    test(`explicit same-track ordinary play exits comparison when initially ${paused ? "paused" : "playing"}`, (t) => {
        const h = setup(t);
        output(h, 0.6);
        comparison(h, a, { at: 31.5, previewGain: 0.4 });
        if (paused) {
            h.player.togglePlayback();
            h.render();
        }
        h.hub.play(a);
        h.render();
        assert.equal(
            h.audio.paused,
            !paused,
            "ordinary same-track play still has pause/resume semantics",
        );
        assert.equal(h.audio.currentTime, 31.5);
        assertOutput(h, 0.6);
        output(h, 0.48);
        assertOutput(h, 0.48);
    });
}

test("footer comparison pause/resume and seek retain the review gain, position and mute", (t) => {
    const h = setup(t);
    output(h, 0.8);
    comparison(h, a, { at: 45.5 });
    h.player.togglePlayback();
    h.render();
    assert.equal(h.hub.playing, false);
    assert.equal(h.audio.currentTime, 45.5);
    assertOutput(h, 0.2);
    h.player.seek(47.125);
    h.render();
    assert.equal(h.audio.currentTime, 47.125);
    h.hub.togglePlayback();
    h.render();
    assert.equal(h.hub.playing, true);
    assert.equal(h.audio.currentTime, 47.125);
    assertOutput(h, 0.2);
    h.player.togglePlayback();
    h.render();
    h.player.togglePlayback();
    h.render();
    assert.equal(h.hub.playing, true);
    assert.equal(h.audio.currentTime, 47.125);
    assertOutput(h, 0.2);
});

test("a supplied queue/order is installed even when same-track play only pauses", (t) => {
    const h = setup(t);
    h.hub.play(tracks[0]);
    h.render();
    const list = [tracks[3], tracks[0], tracks[2]];
    h.hub.play(tracks[0], list);
    h.render();
    assert.equal(h.hub.playing, false);
    assert.deepEqual(h.hub.queue, list);
    h.player.toggleShuffle();
    h.render();
    h.player.toggleShuffle();
    h.render();
    assert.deepEqual(
        h.hub.queue,
        list,
        "unshuffling must restore the newly supplied order",
    );
    h.player.skip(1);
    h.render();
    assert.equal(h.hub.current, tracks[2]);
});

for (const pending of [false, true]) {
    test(`${pending ? "pending" : "loaded"} Discovery hook -> same full song starts at zero and drops the old boundary`, (t) => {
        const h = setup(t);
        const track = pending ? tracks[2] : tracks[0];
        output(h, 0.57);
        h.hub.playHook(track, 32, 24);
        h.render();
        if (!pending) {
            assert.equal(h.audio.currentTime, 32);
            h.audio.currentTime = 43;
        }
        h.hub.playFullSong(track);
        h.render();
        if (pending) {
            h.audio.metadata(track.duration);
            h.render();
        }
        assert.equal(h.audio.currentTime, 0);
        assert.equal(h.hub.hook, null);
        assert.deepEqual(h.hub.queue, [track]);
        h.audio.currentTime = 56;
        h.audio.emit("timeupdate");
        t.mock.timers.tick(30000);
        h.render();
        assert.equal(h.hub.playing, true);
        assert.equal(h.audio.paused, false);
        assert.equal(h.audio.currentTime, 56);
        assertOutput(h, 0.57);
    });
}

test("leaving the local dataset releases private playback and keeps recent history public", async (t) => {
    const { default: index } = await import("../lib/discovery-index.json", { with: { type: "json" } });
    const h = setup(t);
    const { track, hook } = datasetSong({
        title: "Test", src: "/__dna/audio/" + "f".repeat(64), role: "Song",
        duration: tracks[0].duration, discovery: index.entries[0],
    });
    const recent = h.hub.recent;
    h.hub.playHook(track, hook.start, hook.duration);
    h.render();
    h.audio.metadata(track.duration);
    h.render();
    assert.equal(h.hub.current, track);
    assert.equal(h.audio.currentTime, hook.start);
    h.hub.playFullSong(track);
    h.render();
    assert.equal(h.audio.currentTime, 0);
    assert.deepEqual(h.hub.recent, recent);
    h.hub.closeDataset();
    h.render();
    assert.equal(h.audio.paused, true);
    assert.equal(h.hub.current, tracks[0]);
    assert.deepEqual(h.hub.queue, tracks);
    assert.deepEqual(h.hub.recent, recent);
});

test("ordinary skips, natural endings and repeat use the installed queue", (t) => {
    const h = setup(t);
    const list = [tracks[1], tracks[4], tracks[2]];
    h.hub.play(list[0], list);
    h.render();
    h.audio.metadata(list[0].duration);
    h.audio.currentTime = 19;
    h.player.skip(1);
    h.render();
    assert.equal(h.hub.current, list[1]);
    assert.equal(h.audio.src, list[1].src);
    assert.equal(h.audio.currentTime, 0);
    assert.equal(h.hub.playing, true);
    h.audio.metadata(list[1].duration);
    h.audio.finish();
    h.render();
    assert.equal(h.hub.current, list[2]);
    h.audio.metadata(list[2].duration);
    h.audio.finish();
    h.render();
    assert.equal(h.hub.current, list[2]);
    assert.equal(
        h.hub.playing,
        false,
        "repeat off does not wrap a natural ending",
    );
    h.player.toggleRepeat();
    h.render();
    h.audio.emit("ended");
    h.render();
    assert.equal(h.hub.current, list[0], "repeat all wraps the queue");
    h.player.toggleRepeat();
    h.render();
    h.audio.metadata(list[0].duration);
    h.audio.finish();
    h.render();
    assert.equal(
        h.hub.current,
        list[0],
        "repeat one restarts the current recording",
    );
    assert.equal(h.audio.currentTime, 0);
    assert.equal(h.hub.playing, true);
    h.player.skip(-1);
    h.render();
    assert.equal(
        h.hub.current,
        list[2],
        "manual skips still traverse the queue with repeat one",
    );
    assert.deepEqual(h.hub.queue, list);
});

for (const autoplay of [true, false]) {
    test(`review A/B clamps to decoded duration and retains ${autoplay ? "playing" : "paused"} intent`, (t) => {
        const h = setup(t);
        output(h, 0.7, false);
        comparison(h, a, { at: 72.125, autoplay, previewGain: 0.4 });
        const shorter = mix("short", 30);
        h.hub.reviewPlay(shorter, { preservePosition: true, previewGain: 0.5 });
        h.render();
        assert.equal(
            h.audio.paused,
            true,
            "the old source is paused while metadata is pending",
        );
        h.audio.metadata(27.5);
        h.render();
        assert.equal(h.audio.currentTime, 27.5);
        assert.equal(h.audio.paused, !autoplay);
        assert.equal(h.hub.playing, autoplay);
        assertOutput(h, 0.35, false);
        h.hub.reviewPlay(a, { preservePosition: true, previewGain: 0.2 });
        h.render();
        h.audio.metadata(a.duration);
        h.render();
        assert.equal(h.audio.currentTime, 27.5);
        assert.equal(h.audio.paused, !autoplay);
        assertOutput(h, 0.14, false);
    });

    test(`rapid pending review A/B retains the original requested position and ${autoplay ? "play" : "pause"} intent`, (t) => {
        const h = setup(t);
        output(h, 0.6);
        h.hub.reviewPlay(a, { at: 53.125, autoplay, previewGain: 0.2 });
        h.render();
        assert.equal(h.audio.readyState, 0);
        h.hub.reviewPlay(b, { preservePosition: true, previewGain: 0.4 });
        h.render();
        h.hub.reviewPlay(c, { preservePosition: true, previewGain: 0.5 });
        h.render();
        assert.deepEqual(
            h.audio.playRequests,
            [],
            "no pending source should play before metadata",
        );
        h.audio.metadata(c.duration);
        h.render();
        assert.equal(h.hub.current, c);
        assert.equal(h.audio.src, c.src);
        assert.equal(h.audio.currentTime, 53.125);
        assert.equal(h.audio.paused, !autoplay);
        assert.equal(h.hub.playing, autoplay);
        assert.deepEqual(
            h.audio.playRequests,
            autoplay ? [{ src: c.src, at: 53.125 }] : [],
        );
        assertOutput(h, 0.3);
    });

    for (const switchVersion of [false, true]) {
        test(`pending footer seek/toggle ${switchVersion ? "then A/B" : "then metadata"} retains position and flips initially ${autoplay ? "playing" : "paused"} intent`, (t) => {
            const h = setup(t);
            output(h, 0.6);
            h.hub.reviewPlay(a, { at: 11, autoplay, previewGain: 0.5 });
            h.render();
            h.player.seek(42.125);
            h.render();
            h.player.togglePlayback();
            h.render();
            assert.equal(h.audio.readyState, 0);
            assert.deepEqual(
                h.audio.playRequests,
                [],
                "footer transport must not play an undecoded review",
            );
            if (switchVersion) {
                h.hub.reviewPlay(b, {
                    preservePosition: true,
                    previewGain: 0.5,
                });
                h.render();
            }
            const selected = switchVersion ? b : a;
            h.audio.metadata(selected.duration);
            h.render();
            assert.equal(h.hub.current, selected);
            assert.equal(h.audio.src, selected.src);
            assert.equal(h.audio.currentTime, 42.125);
            assert.equal(h.audio.paused, autoplay);
            assert.equal(h.hub.playing, !autoplay);
            assertOutput(h, 0.3);
        });
    }
}

test("bounded DNA review preview stops at its endpoint without a mounted DNA component", (t) => {
    const h = setup(t);
    output(h, 0.6);
    comparison(h, a, { at: 10, end: 18, previewGain: 0.5 });
    h.audio.currentTime = 18.25;
    h.audio.emit("timeupdate");
    h.render();
    assert.equal(h.audio.currentTime, 18);
    assert.equal(h.audio.paused, true);
    assert.equal(h.hub.playing, false);
    assert.equal(h.hub.current, a);
    assertOutput(h, 0.3);
});

test("ordinary same-source skip cancels a bounded preview's listeners and timer", (t) => {
    const h = setup(t);
    output(h, 0.6);
    comparison(h, a, { at: 10, end: 18, previewGain: 0.5 });
    h.audio.currentTime = 13;
    h.player.skip(1); // A singleton review queue deliberately restarts the same source.
    h.render();
    assert.equal(h.hub.current, a);
    assert.equal(h.audio.currentTime, 0);
    assert.equal(h.hub.playing, true);
    assertOutput(h, 0.6);
    h.audio.currentTime = 19;
    h.audio.emit("timeupdate");
    t.mock.timers.tick(30000);
    h.render();
    assert.equal(h.audio.currentTime, 19);
    assert.equal(
        h.audio.paused,
        false,
        "the canceled review endpoint must not pause ordinary playback",
    );
    assert.equal(h.hub.playing, true);
});

for (const kind of ["hook", "full song", "ordinary"]) {
    test(`late review metadata after ${kind} handoff cannot seek or resume the replaced source`, (t) => {
        const h = setup(t);
        output(h, 0.6);
        h.hub.reviewPlay(a, { at: 67, autoplay: true, previewGain: 0.2 });
        h.render();
        const track = tracks[2];
        if (kind === "hook") h.hub.playHook(track, 20, 20);
        else if (kind === "full song") h.hub.playFullSong(track);
        else h.hub.play(track, [track, tracks[3]]);
        h.render();
        if (kind === "ordinary") h.audio.pause();
        else h.player.togglePlayback(); // Cancel the replacement's pending autoplay too.
        h.render();
        const requests = [...h.audio.playRequests];
        h.audio.metadata(track.duration);
        h.render();
        assert.equal(h.hub.current, track);
        assert.equal(h.audio.src, track.src);
        assert.equal(h.audio.currentTime, kind === "hook" ? 20 : 0);
        assert.equal(h.audio.paused, true);
        assert.equal(h.hub.playing, false);
        assert.deepEqual(h.audio.playRequests, requests);
        assertOutput(h, 0.6);
        h.audio.metadata(track.duration);
        t.mock.timers.tick(30000);
        h.render();
        assert.equal(h.audio.paused, true);
        assert.deepEqual(
            h.audio.playRequests,
            requests,
            "duplicate late metadata must not revive the canceled review",
        );
    });
}

test("invalid Discovery requests leave an active comparison's attenuation and session untouched", (t) => {
    const h = setup(t);
    output(h, 0.6);
    comparison(h);
    const calls = [...h.audio.calls];
    const invalidRequests = [
        () => h.hub.playHook({ ...tracks[0] }, 20, 20),
        () => h.hub.playHook(tracks[0], NaN, 20),
        () => h.hub.playHook(tracks[0], 20, 14),
        () => h.hub.playHook(tracks[0], tracks[0].duration - 5, 20),
        () => h.hub.playFullSong(a),
        () => h.hub.playFullSong({ ...tracks[0] }),
    ];
    for (const request of invalidRequests) {
        request();
        h.render();
        assert.equal(h.hub.current, a);
        assert.equal(h.audio.src, a.src);
        assert.equal(h.audio.currentTime, 42);
        assert.equal(h.hub.playing, true);
        assert.deepEqual(h.hub.queue, [a]);
        assert.deepEqual(h.audio.calls, calls);
        assertOutput(h, 0.15);
    }
    h.player.togglePlayback();
    h.render();
    h.player.togglePlayback();
    h.render();
    assert.equal(h.audio.currentTime, 42);
    assertOutput(h, 0.15);
});

test("revoking the current review installs the catalog queue/order even when unrelated tracks remain", (t) => {
    const h = setup(t);
    const other = mix("other", 80, "other-project");
    h.hub.play(a, [a, other, tracks[2]]);
    h.render();
    h.audio.metadata(a.duration);
    h.hub.stopReview(a.reviewProjectId);
    h.render();
    assert.equal(h.hub.current, tracks[0]);
    assert.equal(h.audio.src, tracks[0].src);
    assert.equal(h.hub.playing, false);
    assert.deepEqual(
        h.hub.queue,
        tracks,
        "the fallback current track must belong to its fallback queue",
    );
    assert.ok(
        h.hub.recent.every(
            (track) => track.reviewProjectId !== a.reviewProjectId,
        ),
    );
    h.player.toggleShuffle();
    h.render();
    h.player.toggleShuffle();
    h.render();
    assert.deepEqual(
        h.hub.queue,
        tracks,
        "fallback order must also be installed",
    );
    h.player.skip(1);
    h.render();
    assert.equal(h.hub.current, tracks[1]);
});

test("revoking a pending attenuated review restores output and prevents late autoplay", (t) => {
    const h = setup(t);
    output(h, 0.63);
    h.hub.reviewPlay(a, { at: 53, previewGain: 0.2 });
    h.render();
    h.hub.stopReview(a.reviewProjectId);
    h.render();
    assert.equal(h.hub.current, tracks[0]);
    assert.deepEqual(h.hub.queue, tracks);
    assertOutput(h, 0.63);
    h.audio.metadata(tracks[0].duration);
    t.mock.timers.tick(30000);
    h.render();
    assert.equal(h.audio.currentTime, 0);
    assert.equal(h.audio.paused, true);
    assert.equal(h.hub.playing, false);
    assert.deepEqual(h.audio.playRequests, []);
});

test("the actual audio error handler revokes an unavailable review and leaves a usable catalog queue", (t) => {
    const h = setup(t);
    output(h, 0.61);
    comparison(h);
    h.audio.emit("error");
    h.render();
    assert.equal(h.hub.current, tracks[0]);
    assert.equal(h.audio.paused, true);
    assert.equal(h.hub.playing, false);
    assert.deepEqual(h.hub.queue, tracks);
    assertOutput(h, 0.61);
    const alert = [...elements(h.tree)].find(
        (node) => node.props.role === "alert",
    );
    assert.ok(alert, "media failure must surface an actionable error");
    assert.match(
        [alert.props.children].flat().join(""),
        /unavailable|access|retry|refresh/i,
    );
});

// Exercise the real React reconciler as well as the command harness above.
// A minimal host supplies just the DOM operations used by this stubbed shell.
test("20 playback toggles update playback consumers without rendering unrelated subscriptions", async t => {
    class Host extends AudioDouble {
        constructor(tag, document) {
            super();
            this.nodeType = 1;
            this.nodeName = this.tagName = tag.toUpperCase();
            this.namespaceURI = "http://www.w3.org/1999/xhtml";
            this.ownerDocument = document;
            this.style = {};
        }
        appendChild(node) { node.parentNode = this; }
        removeChild(node) { node.parentNode = null; }
        setAttribute(name, value) { this[name] = value; }
        removeAttribute(name) { delete this[name]; }
    }
    const window = Object.assign(new EventTarget(), { HTMLIFrameElement: class {}, setTimeout });
    const document = Object.assign(new EventTarget(), {
        nodeType: 9,
        defaultView: window,
        createElement: tag => new Host(tag, document),
    });
    window.document = document;
    document.documentElement = new Host("html", document);
    const globals = {
        window, document, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
        localStorage: { setItem() {} },
    };
    for (const [name, value] of Object.entries(globals)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, configurable: true });
        t.after(() => {
            if (original) Object.defineProperty(globalThis, name, original);
            else delete globalThis[name];
        });
    }
    const renders = {};
    const values = {};
    function Reader({ name }) {
        values[name] = subscriptions[name]();
        renders[name] = (renders[name] ?? 0) + 1;
        return null;
    }
    const probes = ["useHubActions", "usePlaying", "useLibrary", "usePlaylists",
        "useLikes", "useCurrentTrack", "useRecent", "useQueue"];
    const root = createRoot(new Host("div", document));
    try {
        flushSync(() => root.render(createElement(RenderHub, {},
            ...probes.map(name => createElement(Reader, { name, key: name })),
        )));
        const actions = values.useHubActions;
        for (let i = 0; i < 20; i++) {
            flushSync(() => actions.togglePlayback());
            assert.equal(values.usePlaying, i % 2 === 0);
        }
        assert.equal(renders.usePlaying, 21);
        assert.equal(renders.useRecent, 2); // First play moves the current song to the front.
        for (const key of probes.filter(k => !["usePlaying", "useRecent"].includes(k)))
            assert.equal(renders[key], 1, key);
        flushSync(() => actions.play(tracks[2], [tracks[2]]));
        assert.equal(values.useCurrentTrack, tracks[2]);
        assert.deepEqual(values.useQueue, [tracks[2]]);
        flushSync(() => actions.like(tracks[2]));
        flushSync(() => actions.like(tracks[3]));
        assert.deepEqual(values.useLikes, [2, 3]);
        assert.equal(renders.useHubActions, 1);
        assert.equal(values.useHubActions, actions);
    } finally {
        flushSync(() => root.unmount());
        await new Promise(resolve => setImmediate(resolve));
    }
});
