import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { observeDiscoveryHook } from "../lib/discovery-telemetry.ts";
import { tracks } from "../lib/music.ts";

// Match discovery-playback.test.mjs for the shared-controller integration test.
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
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
let createDiscoveryPlayback;
try {
    ({ createDiscoveryPlayback } =
        await import("../lib/discovery-playback.ts"));
} finally {
    hooks.deregister();
}

const src = tracks[0].src;
const start = 32;
const duration = 20;
const end = start + duration;

class AudioDouble extends EventTarget {
    baseURI = "https://hub.example/discover";
    src = src;
    currentSrc = new URL(src, this.baseURI).href;
    currentTime = start;
    duration = 180;
    readyState = 4;
    paused = true;
    seeking = false;
    ended = false;
    error = null;
    playbackRate = 1;
    volume = 0.37;
    muted = false;
    calls = [];
    listeners = new Map();
    addEventListener(event, listener, options) {
        if (!this.listeners.has(event)) this.listeners.set(event, new Set());
        this.listeners.get(event).add(listener);
        super.addEventListener(event, listener, options);
    }
    removeEventListener(event, listener, options) {
        this.listeners.get(event)?.delete(listener);
        super.removeEventListener(event, listener, options);
    }
    get listenerCount() {
        return [...this.listeners.values()].reduce(
            (sum, listeners) => sum + listeners.size,
            0,
        );
    }
    getAttribute(name) {
        return name === "src" ? this.src : null;
    }
    emit(event) {
        this.dispatchEvent(new Event(event));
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
        this.currentSrc = "";
        this.ended = false;
        this.error = null;
        this.emit("emptied");
        this.emit("loadstart");
    }
    play() {
        this.calls.push("play");
        this.paused = false;
        this.ended = false;
        this.emit("play");
        this.emit("playing");
        return Promise.resolve();
    }
    metadata() {
        this.currentSrc = new URL(this.src, this.baseURI).href;
        this.readyState = 4;
        this.emit("loadedmetadata");
    }
}

function setup(t, { audio = new AudioDouble(), ...options } = {}) {
    let clock = 1000;
    const events = [];
    const cleanup = observeDiscoveryHook(audio, {
        src,
        start,
        duration,
        now: () => clock,
        onStart: () => events.push("start"),
        onComplete: () => events.push("complete"),
        ...options,
    });
    t.after(() => {
        cleanup();
        assert.equal(audio.listenerCount, 0, "observer listeners are released");
    });
    return {
        audio,
        events,
        cleanup,
        begin() {
            audio.paused = false;
            audio.emit("playing");
        },
        advance(seconds, elapsedMs = (seconds / audio.playbackRate) * 1000) {
            clock += elapsedMs;
            audio.currentTime += seconds;
            audio.emit("timeupdate");
        },
        tick(ms) {
            clock += ms;
        },
        seek(position) {
            audio.seeking = true;
            audio.emit("seeking");
            audio.currentTime = position;
            audio.emit("timeupdate");
            audio.seeking = false;
            audio.emit("seeked");
        },
    };
}

function listen(session, seconds) {
    for (let i = 0; i < seconds; i++) session.advance(1);
}

test("attaching, play requests, and metadata never fabricate playback", (t) => {
    const s = setup(t);
    assert.deepEqual(s.events, []);
    s.audio.paused = false;
    for (const event of [
        "play",
        "loadstart",
        "loadedmetadata",
        "durationchange",
        "canplay",
    ])
        s.audio.emit(event);
    s.tick(60000);
    assert.deepEqual(s.events, []);
    assert.deepEqual(s.audio.calls, []);
    s.audio.emit("playing");
    assert.deepEqual(
        s.events,
        ["start"],
        "start is synchronous with real playback",
    );
    s.audio.emit("playing");
    s.audio.emit("timeupdate");
    assert.deepEqual(s.events, ["start"]);
});

test("timeupdate can observe an already playing element without a playing event", (t) => {
    const audio = new AudioDouble();
    audio.paused = false;
    const s = setup(t, { audio });
    assert.deepEqual(s.events, []);
    s.advance(1);
    assert.deepEqual(s.events, ["start"]);
    listen(s, 19);
    assert.deepEqual(s.events, ["start", "complete"]);
});

test("paused, unready, seeking, ended, erroneous, and out-of-range events cannot start", (t) => {
    const s = setup(t);
    s.audio.emit("playing");
    s.audio.emit("timeupdate");
    s.audio.paused = false;
    for (const [property, value] of [
        ["readyState", 0],
        ["readyState", 1],
        ["seeking", true],
        ["ended", true],
        ["error", new Error("unavailable")],
        ["currentTime", start - 0.01],
        ["currentTime", end + 0.01],
        ["currentTime", NaN],
        ["currentTime", Infinity],
        ["playbackRate", 0],
        ["playbackRate", -1],
        ["playbackRate", Infinity],
        ["playbackRate", NaN],
    ]) {
        const original = s.audio[property];
        s.audio[property] = value;
        s.audio.emit("playing");
        s.audio.emit("timeupdate");
        assert.deepEqual(s.events, [], `${property}=${value}`);
        s.audio[property] = original;
    }
    s.audio.readyState = 2;
    s.audio.emit("playing");
    assert.deepEqual(s.events, ["start"]);
});

test("wrong-source events and the old source's first loadstart are ignored before handoff", (t) => {
    const audio = new AudioDouble();
    audio.src = "/private-review";
    audio.currentSrc = new URL(audio.src, audio.baseURI).href;
    audio.paused = false;
    const s = setup(t, { audio });
    for (const event of [
        "loadstart",
        "loadedmetadata",
        "playing",
        "timeupdate",
        "error",
    ])
        audio.emit(event);
    assert.deepEqual(s.events, []);
    assert.ok(
        audio.listenerCount > 0,
        "old events do not cancel the pending observer",
    );

    audio.src = src;
    audio.readyState = 0;
    audio.emit("loadstart");
    audio.emit("playing");
    audio.emit("timeupdate");
    assert.deepEqual(
        s.events,
        [],
        "old currentSrc is not the newly assigned source",
    );
    audio.currentSrc = new URL(src, audio.baseURI).href;
    audio.readyState = 4;
    audio.emit("loadedmetadata");
    assert.deepEqual(s.events, []);
    audio.emit("playing");
    assert.deepEqual(s.events, ["start"]);
    listen(s, duration);
    assert.deepEqual(s.events, ["start", "complete"]);
});

test("a selected old source cannot count just because src now names the expected track", (t) => {
    const audio = new AudioDouble();
    audio.currentSrc = "https://hub.example/private-review";
    audio.paused = false;
    const s = setup(t, { audio });
    audio.emit("playing");
    listen(s, duration);
    assert.deepEqual(s.events, []);
});

test("relative expected URLs match absolute browser-selected sources, not lookalike hosts", (t) => {
    const audio = new AudioDouble();
    audio.src = new URL(src, audio.baseURI).href;
    const s = setup(t, { audio });
    s.begin();
    assert.deepEqual(s.events, ["start"]);
    audio.src = `https://other.example${src}`;
    audio.currentSrc = audio.src;
    audio.emit("timeupdate");
    assert.equal(audio.listenerCount, 0);
    listen(s, duration);
    assert.deepEqual(s.events, ["start"]);
});

test("expected loadstart arms ownership even before expected playback starts", (t) => {
    const audio = new AudioDouble();
    audio.src = "/old";
    audio.currentSrc = "https://hub.example/old";
    const s = setup(t, { audio });
    audio.src = src;
    audio.readyState = 0;
    audio.emit("loadstart");
    audio.src = "/replacement";
    audio.currentSrc = "https://hub.example/replacement";
    audio.emit("loadstart");
    assert.equal(audio.listenerCount, 0);
    audio.src = src;
    audio.currentSrc = new URL(src, audio.baseURI).href;
    audio.readyState = 4;
    s.begin();
    listen(s, duration);
    assert.deepEqual(
        s.events,
        [],
        "returning to the expected source cannot revive it",
    );
});

test("source changes invalidate a started observer, including selected-source-only changes", (t) => {
    for (const changeAssigned of [true, false]) {
        const s = setup(t);
        s.begin();
        listen(s, 19);
        if (changeAssigned) s.audio.src = "/replacement";
        s.audio.currentSrc = "https://hub.example/replacement";
        s.audio.emit("timeupdate");
        assert.equal(s.audio.listenerCount, 0);
        s.audio.src = src;
        s.audio.currentSrc = new URL(src, s.audio.baseURI).href;
        s.advance(1);
        assert.deepEqual(s.events, ["start"]);
    }
});

test("completion needs both 90 percent heard and an in-range endpoint observation", (t) => {
    const s = setup(t);
    s.begin();
    listen(s, 18);
    assert.deepEqual(
        s.events,
        ["start"],
        "90 percent alone is not an endpoint",
    );
    s.advance(1.8);
    assert.deepEqual(s.events, ["start"], "end - 0.2 is too early");
    s.advance(0.1);
    assert.deepEqual(s.events, ["start", "complete"]);
    assert.equal(s.audio.listenerCount, 0);
    for (const event of [
        "timeupdate",
        "playing",
        "ended",
        "pause",
        "loadstart",
    ])
        s.audio.emit(event);
    assert.deepEqual(s.events, ["start", "complete"]);
    assert.deepEqual(s.audio.calls, [], "telemetry never controls playback");
});

test("starting at the endpoint cannot manufacture heard time", (t) => {
    const audio = new AudioDouble();
    audio.currentTime = end;
    const s = setup(t, { audio });
    s.begin();
    s.tick(60000);
    audio.emit("timeupdate");
    audio.emit("playing");
    assert.deepEqual(s.events, ["start"]);
});

test("seeking to the end cannot complete, even after 90 percent was heard", (t) => {
    const s = setup(t);
    s.begin();
    listen(s, 18);
    s.tick(10000);
    s.seek(end);
    s.audio.emit("playing");
    s.audio.emit("timeupdate");
    assert.deepEqual(s.events, ["start"]);
});

test("seeking and seeked break continuity even when a mock omits the seeking property", (t) => {
    const s = setup(t);
    s.begin();
    listen(s, 1);
    s.audio.emit("seeking");
    s.tick(20000);
    s.audio.currentTime = end - 0.5;
    s.audio.emit("timeupdate");
    s.audio.emit("playing");
    assert.deepEqual(s.events, ["start"]);
    s.audio.emit("seeked");
    s.audio.emit("timeupdate");
    s.advance(0.5);
    assert.deepEqual(s.events, ["start"]);
});

test("instantaneous and faster-than-wall-clock position jumps earn no time", (t) => {
    for (const elapsedMs of [0, 100, 1000]) {
        const s = setup(t);
        s.begin();
        s.advance(duration, elapsedMs);
        assert.deepEqual(s.events, ["start"]);
    }
});

test("small rounded position jumps cannot accumulate free elapsed time", (t) => {
    const s = setup(t);
    s.begin();
    for (let i = 0; i < 1000; i++) s.advance(0.02, 0);
    assert.deepEqual(s.events, ["start"]);
});

test("an endpoint jump is rejected even when enough earlier playback was heard", (t) => {
    const s = setup(t);
    s.begin();
    listen(s, 18);
    s.advance(2, 1);
    assert.deepEqual(s.events, ["start"]);
});

test("backward eventless jumps do not earn time and later real progress can recover", (t) => {
    const s = setup(t);
    s.begin();
    listen(s, 2);
    s.advance(-2, 1000);
    assert.deepEqual(s.events, ["start"]);
    listen(s, duration);
    assert.deepEqual(s.events, ["start", "complete"]);
});

test("pause/resume sums real segments but does not credit paused time or positions", (t) => {
    const s = setup(t);
    s.begin();
    listen(s, 10);
    s.audio.paused = true;
    s.audio.emit("pause");
    s.tick(600000);
    s.audio.emit("playing");
    s.audio.emit("timeupdate");
    assert.deepEqual(s.events, ["start"]);
    s.begin();
    listen(s, 10);
    assert.deepEqual(s.events, ["start", "complete"]);
});

test("a paused seek cannot bridge elapsed time to complete on resume", (t) => {
    const s = setup(t);
    s.begin();
    listen(s, 1);
    s.audio.paused = true;
    s.audio.emit("pause");
    s.tick(60000);
    s.audio.currentTime = end - 0.5;
    s.begin();
    s.advance(0.5);
    assert.deepEqual(s.events, ["start"]);
});

test("buffering, metadata, rate changes, and output changes reset the timing anchor", (t) => {
    for (const event of [
        "waiting",
        "stalled",
        "emptied",
        "error",
        "loadedmetadata",
        "durationchange",
        "ratechange",
        "volumechange",
        "ended",
    ]) {
        const s = setup(t);
        s.begin();
        s.advance(1);
        s.audio.emit(event);
        s.tick(30000);
        s.audio.currentTime = end;
        s.audio.emit("timeupdate");
        assert.deepEqual(s.events, ["start"], event);
    }
});

test("muted and zero-volume playback can start but do not count toward completion", (t) => {
    for (const property of ["muted", "volume"]) {
        const s = setup(t);
        s.audio[property] = property === "muted" ? true : 0;
        s.begin();
        listen(s, duration);
        assert.deepEqual(s.events, ["start"]);
        s.seek(start);
        s.audio[property] = property === "muted" ? false : 0.37;
        s.audio.emit("volumechange");
        s.audio.emit("timeupdate");
        listen(s, duration);
        assert.deepEqual(s.events, ["start", "complete"]);
    }
});

test("unmuting cannot credit the preceding muted interval", (t) => {
    const s = setup(t);
    s.begin();
    s.advance(1);
    s.audio.muted = true;
    s.audio.emit("volumechange");
    s.audio.emit("timeupdate");
    s.tick(20000);
    s.audio.currentTime = end - 0.5;
    s.audio.muted = false;
    s.audio.emit("volumechange");
    s.audio.emit("timeupdate");
    s.advance(0.5);
    assert.deepEqual(s.events, ["start"]);
});

test("playback rate scales plausible media progress in both directions", (t) => {
    for (const rate of [0.5, 2, 4]) {
        const s = setup(t);
        s.audio.playbackRate = rate;
        s.begin();
        listen(s, duration);
        assert.deepEqual(s.events, ["start", "complete"], `rate=${rate}`);
    }
    const s = setup(t);
    s.audio.playbackRate = 0.5;
    s.begin();
    s.advance(duration, duration * 1000);
    assert.deepEqual(s.events, ["start"], "1x progress is implausible at 0.5x");
});

test("a rate change cannot retroactively justify a position jump", (t) => {
    for (const emitRateChange of [true, false]) {
        const s = setup(t);
        s.begin();
        s.advance(1);
        s.audio.playbackRate = 10;
        if (emitRateChange) s.audio.emit("ratechange");
        s.advance(19, 2000);
        assert.deepEqual(s.events, ["start"]);
    }
});

test("rate changes preserve previously heard segments", (t) => {
    const s = setup(t);
    s.begin();
    listen(s, 10);
    s.audio.playbackRate = 2;
    s.audio.emit("ratechange");
    s.audio.emit("timeupdate");
    listen(s, 10);
    assert.deepEqual(s.events, ["start", "complete"]);
});

test("throttled timeupdates count plausible progress without a fixed gap limit", (t) => {
    const s = setup(t);
    s.begin();
    s.advance(duration, 120000);
    assert.deepEqual(s.events, ["start", "complete"]);
});

test("elapsed time alone and stalled media positions do not count", (t) => {
    const s = setup(t);
    s.begin();
    s.tick(3600000);
    s.audio.emit("timeupdate");
    assert.deepEqual(s.events, ["start"]);
    s.advance(duration, 100);
    assert.deepEqual(s.events, ["start"], "stalled wall time is not banked");
});

test("invalid clocks and rollbacks cannot supply completion credit", (t) => {
    for (const badTime of [NaN, Infinity, -Infinity, -10000]) {
        let clock = 1000;
        const s = setup(t, { now: () => clock });
        s.begin();
        clock = badTime;
        s.audio.currentTime = end;
        s.audio.emit("timeupdate");
        assert.deepEqual(s.events, ["start"]);
    }
    let clock = 1000;
    const s = setup(t, { now: () => clock });
    s.begin();
    clock = 0;
    s.audio.emit("timeupdate");
    clock = 500;
    s.audio.currentTime = end;
    s.audio.emit("timeupdate");
    assert.deepEqual(
        s.events,
        ["start"],
        "rollback stays invalid until it catches up",
    );
});

test("the default clock is monotonic performance.now, not wall-clock Date.now", (t) => {
    let clock = 1000;
    t.mock.method(performance, "now", () => clock);
    t.mock.method(Date, "now", () => {
        throw new Error("wall clock used");
    });
    const s = setup(t, { now: undefined });
    s.begin();
    clock += duration * 1000;
    s.audio.currentTime = end;
    s.audio.emit("timeupdate");
    assert.deepEqual(s.events, ["start", "complete"]);
});

test("cleanup is idempotent and already captured event callbacks become no-ops", (t) => {
    const s = setup(t);
    const captured = [...s.audio.listeners.values()].flatMap((set) => [...set]);
    s.cleanup();
    s.cleanup();
    s.audio.paused = false;
    s.audio.currentTime = end;
    for (const callback of captured) callback();
    assert.deepEqual(s.events, []);
    assert.equal(s.audio.listenerCount, 0);
    assert.deepEqual(s.audio.calls, []);
});

test("cleanup from onStart is safe during synchronous event dispatch", (t) => {
    let cleanup;
    const events = [];
    const s = setup(t, {
        onStart() {
            events.push("start");
            cleanup();
        },
        onComplete: () => events.push("complete"),
    });
    cleanup = s.cleanup;
    s.begin();
    listen(s, duration);
    assert.deepEqual(events, ["start"]);
    assert.equal(s.audio.listenerCount, 0);
});

test("onComplete runs once even if it synchronously emits more playback events", (t) => {
    const events = [];
    const audio = new AudioDouble();
    const s = setup(t, {
        audio,
        onStart: () => events.push("start"),
        onComplete() {
            events.push("complete");
            audio.emit("playing");
            audio.emit("timeupdate");
        },
    });
    s.begin();
    listen(s, duration);
    assert.deepEqual(events, ["start", "complete"]);
});

test("observation does not write source, position, rate, volume, muted, or call playback APIs", (t) => {
    const audio = new AudioDouble();
    audio.paused = false;
    for (const property of [
        "src",
        "currentSrc",
        "currentTime",
        "playbackRate",
        "volume",
        "muted",
    ]) {
        const value = audio[property];
        Object.defineProperty(audio, property, {
            get: () => value,
            set: () => assert.fail(`observer wrote ${property}`),
        });
    }
    const s = setup(t, { audio });
    for (const event of [
        "playing",
        "timeupdate",
        "pause",
        "seeking",
        "seeked",
        "loadstart",
    ])
        audio.emit(event);
    s.cleanup();
    assert.deepEqual(audio.calls, []);
});

test("invalid hook options attach no listeners and return a safe cleanup", () => {
    for (const invalid of [
        { src: "" },
        { src: "   " },
        { start: -1 },
        { start: NaN },
        { start: Infinity },
        { duration: 0 },
        { duration: -1 },
        { duration: NaN },
        { duration: Infinity },
        { start: Number.MAX_VALUE, duration: Number.MAX_VALUE },
        { start: 1e20, duration: 1 },
    ]) {
        const audio = new AudioDouble();
        const cleanup = observeDiscoveryHook(audio, {
            src,
            start,
            duration,
            onStart: () => assert.fail("invalid start"),
            onComplete: () => assert.fail("invalid completion"),
            ...invalid,
        });
        assert.equal(audio.listenerCount, 0);
        cleanup();
        cleanup();
    }
});

test("attaching before playHook observes the shared element before its endpoint handler pauses", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const audio = new AudioDouble();
    audio.src = "/private-review";
    audio.currentSrc = "https://hub.example/private-review";
    audio.paused = false;
    const playback = createDiscoveryPlayback(audio);
    t.after(() => playback.cancel());
    const s = setup(t, { audio });
    assert.deepEqual(playback.playHook(tracks[0], start, duration), {
        trackId: tracks[0].id,
        start,
        end,
    });
    assert.deepEqual(s.events, []);
    audio.metadata();
    assert.deepEqual(s.events, ["start"]);
    listen(s, duration);
    assert.deepEqual(s.events, ["start", "complete"]);
    assert.equal(
        audio.paused,
        true,
        "only the playback controller enforces the end",
    );
    playback.cancel();
});

test("the controller's boundary timer completes from the last playing anchor without a final timeupdate", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const rate of [0.5, 1, 2]) {
        for (const overshoot of [0, 0.1, 0.5]) {
            const audio = new AudioDouble();
            audio.playbackRate = rate;
            const playback = createDiscoveryPlayback(audio);
            t.after(() => playback.cancel());
            const s = setup(t, { audio });
            playback.playHook(tracks[0], start, duration);
            listen(s, 19);
            s.advance(0.75);
            assert.deepEqual(s.events, ["start"], "last update is 0.25s short");

            const elapsed = ((0.25 + overshoot) / rate) * 1000;
            s.tick(elapsed);
            audio.currentTime = end + overshoot;
            t.mock.timers.tick(elapsed);
            assert.equal(audio.paused, true);
            assert.equal(
                audio.currentTime,
                end,
                "controller corrects the endpoint after pausing",
            );
            assert.deepEqual(
                s.events,
                ["start", "complete"],
                `rate=${rate}, overshoot=${overshoot}`,
            );
            for (const event of ["pause", "timeupdate", "seeked", "playing"])
                audio.emit(event);
            assert.deepEqual(s.events, ["start", "complete"]);
            playback.cancel();
        }
    }
});

test("a queued paused timeupdate can finalize before the controller's queued pause event", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const audio = new AudioDouble();
    audio.pause = function () {
        this.calls.push("pause");
        // Native pause() changes state synchronously but queues media events.
        this.paused = true;
    };
    const playback = createDiscoveryPlayback(audio);
    t.after(() => playback.cancel());
    const s = setup(t, { audio });
    playback.playHook(tracks[0], start, duration);
    listen(s, 19);
    s.advance(0.75);
    s.tick(250);
    audio.currentTime = end;
    t.mock.timers.tick(250);
    assert.equal(audio.paused, true);
    assert.deepEqual(s.events, ["start"]);
    audio.emit("timeupdate");
    assert.deepEqual(s.events, ["start", "complete"]);
    audio.emit("pause");
    audio.emit("timeupdate");
    assert.deepEqual(s.events, ["start", "complete"]);
    playback.cancel();
});

test("small playing overshoots complete but cannot start an observation", (t) => {
    for (const overshoot of [0.01, 0.25, 0.5]) {
        const s = setup(t);
        s.begin();
        listen(s, 19);
        s.advance(0.75);
        s.advance(0.25 + overshoot);
        assert.deepEqual(s.events, ["start", "complete"]);

        const audio = new AudioDouble();
        audio.currentTime = end + overshoot;
        const late = setup(t, { audio });
        late.begin();
        audio.emit("timeupdate");
        audio.pause();
        assert.deepEqual(
            late.events,
            [],
            "overshoot is only valid with prior playing evidence",
        );
    }
});

test("the final pause interval can supply the remaining credit toward 90 percent", (t) => {
    const s = setup(t);
    s.seek(start + 1.9);
    s.begin();
    listen(s, 17);
    s.advance(0.85);
    assert.deepEqual(s.events, ["start"], "only 17.85 of 20 seconds counted");
    s.tick(250);
    s.audio.currentTime = end;
    s.audio.pause();
    assert.deepEqual(s.events, ["start", "complete"]);
});

test("overshoot is clamped and cannot supply missing hook coverage", (t) => {
    for (const finalPause of [true, false]) {
        const s = setup(t);
        s.seek(start + 2.25);
        s.begin();
        listen(s, 17);
        s.advance(0.5);
        s.tick(750);
        s.audio.currentTime = end + 0.5;
        if (finalPause) s.audio.pause();
        else s.audio.emit("timeupdate");
        assert.deepEqual(
            s.events,
            ["start"],
            "only 17.75 seconds belong to the hook",
        );
    }
});

test("overshoot larger than 0.5s is rejected even if wall-clock plausible", (t) => {
    for (const finalPause of [true, false]) {
        const s = setup(t);
        s.begin();
        listen(s, 19);
        s.advance(0.75);
        s.tick(2000);
        s.audio.currentTime = end + 0.51;
        if (finalPause) s.audio.pause();
        else s.audio.emit("timeupdate");
        assert.deepEqual(s.events, ["start"]);
    }
});

test("raw overshoot must fit elapsed time before the position is clamped", (t) => {
    for (const finalPause of [true, false]) {
        const s = setup(t);
        s.begin();
        listen(s, 19);
        s.advance(0.75);
        s.tick(250);
        s.audio.currentTime = end + 0.4;
        if (finalPause) s.audio.pause();
        else s.audio.emit("timeupdate");
        assert.deepEqual(
            s.events,
            ["start"],
            "0.65s of raw progress cannot fit 0.25s",
        );
    }
});

test("pause or paused timeupdate without a prior playing anchor never starts or completes", (t) => {
    const s = setup(t);
    s.tick(20000);
    s.audio.currentTime = end;
    s.audio.emit("pause");
    s.audio.emit("timeupdate");
    assert.deepEqual(s.events, []);

    s.audio.currentTime = start;
    s.begin();
    listen(s, 19);
    s.advance(0.75);
    s.audio.pause();
    s.tick(10000);
    s.audio.currentTime = end;
    s.audio.emit("pause");
    s.audio.emit("timeupdate");
    assert.deepEqual(
        s.events,
        ["start"],
        "a second pause cannot reuse the old anchor",
    );
});

test("manual endpoint seeks cannot complete on pause, including before native seeking events arrive", (t) => {
    for (const phase of ["pending", "seeking", "seeked"]) {
        const s = setup(t);
        s.begin();
        listen(s, 19);
        s.advance(0.75);
        s.tick(1000);
        s.audio.seeking = true;
        s.audio.currentTime = end;
        if (phase !== "pending") s.audio.emit("seeking");
        if (phase === "seeked") {
            s.audio.seeking = false;
            s.audio.emit("seeked");
        }
        s.audio.pause();
        s.audio.emit("timeupdate");
        s.audio.seeking = false;
        s.audio.emit("seeked");
        s.audio.emit("pause");
        assert.deepEqual(s.events, ["start"], phase);
    }
});

test("queued final events recognize newly played coverage before the controller's correction seek", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    for (const finalEvent of ["timeupdate", "pause"]) {
        const audio = new AudioDouble();
        let stoppedAt = start;
        audio.played = {
            length: 1,
            start: () => start,
            end: () => (audio.paused ? stoppedAt : audio.currentTime),
        };
        audio.pause = function () {
            this.calls.push("pause");
            if (!this.paused) stoppedAt = this.currentTime;
            this.paused = true;
        };
        const playback = createDiscoveryPlayback(audio);
        t.after(() => playback.cancel());
        const s = setup(t, { audio });
        playback.playHook(tracks[0], start, duration);
        listen(s, 19);
        s.advance(0.75);

        let position = end + 0.1;
        Object.defineProperty(audio, "currentTime", {
            get: () => position,
            set(next) {
                position = next;
                // Setting currentTime starts a native seek before events dispatch.
                audio.seeking = true;
            },
        });
        s.tick(350);
        t.mock.timers.tick(350);
        assert.equal(audio.paused, true);
        assert.equal(audio.currentTime, end);
        assert.equal(audio.seeking, true);
        assert.deepEqual(s.events, ["start"]);
        audio.emit(finalEvent);
        assert.deepEqual(s.events, ["start", "complete"]);
        audio.emit("seeking");
        audio.seeking = false;
        audio.emit("seeked");
        audio.emit("timeupdate");
        assert.deepEqual(s.events, ["start", "complete"]);
        playback.cancel();
    }
});

test("played history cannot turn a manual pending endpoint seek into completion", (t) => {
    for (const previouslyPlayedEndpoint of [true, false]) {
        const audio = new AudioDouble();
        audio.played = {
            length: 1,
            start: () => start,
            end: () =>
                previouslyPlayedEndpoint
                    ? end
                    : Math.min(audio.currentTime, end - 0.25),
        };
        const s = setup(t, { audio });
        s.begin();
        listen(s, 19);
        s.advance(0.75);
        s.tick(1000);
        audio.currentTime = end;
        audio.seeking = true;
        audio.pause();
        audio.emit("timeupdate");
        assert.deepEqual(
            s.events,
            ["start"],
            "coverage must be newly extended through end",
        );
    }
});

test("played proof of a correction seek cannot bypass raw overshoot or elapsed-time limits", (t) => {
    for (const [overshoot, elapsed] of [
        [0.4, 250],
        [0.51, 1000],
    ]) {
        const audio = new AudioDouble();
        let stoppedAt = start;
        audio.played = {
            length: 1,
            start: () => start,
            end: () => (audio.paused ? stoppedAt : audio.currentTime),
        };
        const s = setup(t, { audio });
        s.begin();
        listen(s, 19);
        s.advance(0.75);
        s.tick(elapsed);
        stoppedAt = end + overshoot;
        audio.currentTime = end;
        audio.seeking = true;
        audio.paused = true;
        audio.emit("pause");
        assert.deepEqual(s.events, ["start"]);
    }
});

test("final pause samples retain source, output, readiness, clock, and rate guards", (t) => {
    for (const [property, value] of [
        ["src", "/replacement"],
        ["currentSrc", "https://hub.example/replacement"],
        ["muted", true],
        ["volume", 0],
        ["readyState", 1],
        ["error", new Error("unavailable")],
        ["playbackRate", 2],
    ]) {
        const s = setup(t);
        s.begin();
        listen(s, 19);
        s.advance(0.75);
        s.tick(250);
        s.audio.currentTime = end;
        s.audio[property] = value;
        s.audio.pause();
        assert.deepEqual(s.events, ["start"], property);
    }
    for (const elapsedMs of [0, 1, -1000, NaN]) {
        const s = setup(t);
        s.begin();
        listen(s, 19);
        s.advance(0.75);
        s.tick(elapsedMs);
        s.audio.currentTime = end;
        s.audio.pause();
        assert.deepEqual(s.events, ["start"], `elapsed=${elapsedMs}`);
    }
});
