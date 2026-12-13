import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { catalogPreferences, tracks, trackSource } from "../lib/music.ts";
import index from "../lib/discovery-index.json" with { type: "json" };

// Use the same dependency-free TS resolution as the review playback tests.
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
let createDiscoveryPlayback,
    datasetSong,
    rankDataset,
    discoveryHook,
    isPublicDiscoveryTrack,
    switchReviewAudio;
try {
    ({ createDiscoveryPlayback, discoveryHook, isPublicDiscoveryTrack } =
        await import("../lib/discovery-playback.ts"));
    ({ switchReviewAudio } = await import("../lib/review-playback.ts"));
    ({ datasetSong, rankDataset } = await import("../lib/dataset-discovery.ts"));
} finally {
    hooks.deregister();
}

class AudioDouble extends EventTarget {
    src = "/private-review";
    duration = 180;
    currentTime = 53;
    readyState = 1;
    paused = false;
    ended = false;
    error = null;
    playbackRate = 1;
    volume = 0.37;
    muted = true;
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
        if (event === "error") this.error = new Error("media unavailable");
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
        this.ended = false;
        this.error = null;
        this.emit("emptied");
    }
    play() {
        this.calls.push("play");
        this.paused = false;
        this.ended = false;
        this.emit("play");
        this.emit("playing");
        return Promise.resolve();
    }
    metadata(duration = this.duration) {
        this.duration = duration;
        this.readyState = 1;
        this.emit("loadedmetadata");
    }
}

function setup(t) {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const audio = new AudioDouble();
    const errors = [];
    const playback = createDiscoveryPlayback(audio, (message) =>
        errors.push(message),
    );
    t.after(() => {
        playback.cancel();
        assert.equal(
            audio.listenerCount,
            0,
            "all Discovery listeners must be released",
        );
    });
    return { audio, playback, errors };
}

function playingHook(t, start = 32, duration = 24) {
    const result = setup(t);
    result.playback.playHook(tracks[0], start, duration);
    result.audio.metadata(tracks[0].duration);
    return result;
}

function localFile(id, role = "Reference") {
    return {
        src: "/__dna/audio/" + String(id).repeat(64),
        title: "Piesă_" + id,
        role,
        duration: tracks[id].duration,
        discovery: index.entries[id],
    };
}

test("local hooks require a valid entry and never become public catalog tracks", (t) => {
    const { audio, playback } = setup(t);
    const file = localFile(0);
    for (const change of [
        { src: "blob:private" }, { src: "/api/audio/private" },
        { src: file.src + "/other" }, { duration: 10 }, { duration: NaN },
        { role: "Stem" }, { discovery: { ...file.discovery, bands: [] } },
    ]) assert.equal(datasetSong({ ...file, ...change }), null);
    const { track, hook } = datasetSong(file);
    assert.equal(trackSource(track), "local");
    assert.equal(isPublicDiscoveryTrack(track), false);
    assert.equal(discoveryHook({ ...track }, hook.start, hook.duration), null);
    assert.equal(playback.playFullSong({ ...track }), false);
    const range = playback.playHook(track, hook.start, hook.duration);
    audio.metadata(track.duration);
    assert.equal(audio.src, file.src);
    assert.equal(audio.currentTime, hook.start);
    audio.currentTime = range.end;
    audio.emit("timeupdate");
    assert.equal(audio.paused, true);
    assert.equal(playback.playFullSong(track), true);
    assert.equal(audio.currentTime, 0);
    assert.deepEqual(catalogPreferences([track.id, 0], [{ name: "Mix", ids: [track.id] }], true),
        { likes: [0], playlists: [{ name: "Mix", ids: [] }] });
});

test("dataset search, filters and listening feedback use the local Music DNA", () => {
    const song = datasetSong(localFile(0, "Song"));
    const beat = datasetSong(localFile(1, "Beat"));
    const similar = datasetSong({ ...localFile(3), duration: song.track.duration, discovery: song.dna });
    const recordings = [song, beat, similar];
    const rank = (filter, query, likes = [], skipped = [], heard = []) =>
        rankDataset(recordings, filter, query, likes, skipped, heard);
    assert.deepEqual(rank("All", "piesa_1"), [beat]);
    assert.deepEqual(rank("Beat", String(beat.dna.tempo)), [beat]);
    assert.deepEqual(rank("Reference", ""), [similar]);
    assert.deepEqual(rank("Saved", "", [song.track.id]), [song]);
    assert.equal(rank("All", "", [song.track.id])[0], similar);
    assert.equal(rank("All", "", [], [], [song.track.id])[0], similar);
    assert.deepEqual(rank("All", "", [], [song.track.id]), [beat, similar]);
});

test("every automatically selected preview starts and stops at its measured boundaries", (t) => {
    const { audio, playback, errors } = setup(t);
    for (const track of tracks) {
        const { start, duration } = index.entries[track.id].hook;
        const hook = playback.playHook(track, start, duration);
        assert.deepEqual(hook, { trackId: track.id, start, end: start + duration });
        audio.metadata(track.duration);
        assert.equal(audio.currentTime, start);
        assert.equal(audio.paused, false);
        audio.currentTime = hook.end + 0.1;
        audio.emit("timeupdate");
        assert.equal(audio.paused, true);
        assert.equal(audio.currentTime, hook.end);
    }
    assert.deepEqual(errors, []);
});

test("only actual public catalog identities are accepted; IDs and public-looking copies grant nothing", (t) => {
    const { audio, playback } = setup(t);
    for (const track of tracks)
        assert.equal(isPublicDiscoveryTrack(track), true);
    for (const track of [
        { ...tracks[0] },
        { ...tracks[0], src: "blob:private" },
        { ...tracks[0], src: "/api/private" },
        { ...tracks[0], reviewProjectId: "private-project" },
        { ...tracks[0], reviewVersionId: "private-version" },
        { ...tracks[0], id: "upload-id", credits: [] },
        null,
        undefined,
    ]) {
        assert.equal(isPublicDiscoveryTrack(track), false);
        assert.equal(playback.playHook(track, 32, 24), null);
        assert.equal(playback.playFullSong(track), false);
    }
    assert.deepEqual(audio.calls, []);
    assert.equal(audio.src, "/private-review");
    assert.equal(audio.currentTime, 53);
    assert.equal(audio.paused, false);
});

test("hook ranges require finite 15–30 seconds entirely inside the catalog recording", (t) => {
    const { audio, playback } = setup(t);
    for (const [start, duration] of [
        [0, 14.99],
        [0, 30.01],
        [-1, 20],
        [140, 20],
        [155, 15],
        [NaN, 20],
        [Infinity, 20],
        [-Infinity, 20],
        [0, NaN],
        [0, Infinity],
        ["32", 24],
        [32, "24"],
        [0, 0],
        [0, -20],
    ])
        assert.equal(playback.playHook(tracks[0], start, duration), null);
    assert.deepEqual(audio.calls, []);
    assert.deepEqual(discoveryHook(tracks[0], 0, 15), {
        trackId: 0,
        start: 0,
        end: 15,
    });
    assert.deepEqual(discoveryHook(tracks[0], 125, 30), {
        trackId: 0,
        start: 125,
        end: 155,
    });
    assert.deepEqual(discoveryHook(tracks[0], 1.25, 15.5), {
        trackId: 0,
        start: 1.25,
        end: 16.75,
    });
});

test("switching pauses the shared source, waits for metadata, seeks then plays without changing output", (t) => {
    const { audio, playback } = setup(t);
    assert.deepEqual(playback.playHook(tracks[0], 32, 24), {
        trackId: 0,
        start: 32,
        end: 56,
    });
    assert.deepEqual(audio.calls, ["pause", "load"]);
    assert.equal(audio.src, tracks[0].src);
    audio.emit("loadedmetadata"); // A queued event without current metadata is not readiness.
    assert.equal(audio.calls.includes("play"), false);
    audio.metadata(tracks[0].duration);
    assert.equal(audio.currentTime, 32);
    assert.deepEqual(audio.calls, ["pause", "load", "play"]);
    assert.equal(audio.volume, 0.37);
    assert.equal(audio.muted, true);
});

test("an already loaded public source seeks and starts without a reload or accidental pause toggle", (t) => {
    const { audio, playback } = setup(t);
    audio.src = tracks[0].src;
    audio.duration = tracks[0].duration;
    playback.playHook(tracks[0], 32, 24);
    assert.equal(audio.currentTime, 32);
    assert.equal(audio.paused, false);
    assert.deepEqual(audio.calls, ["pause", "play"]);
});

test("timeupdate pauses exactly at the hook end, retains its session, and cannot repeat itself", (t) => {
    const { audio, playback } = playingHook(t);
    audio.currentTime = 56.8;
    audio.emit("timeupdate");
    assert.equal(audio.currentTime, 56);
    assert.equal(audio.paused, true);
    assert.deepEqual(playback.hook, { trackId: 0, start: 32, end: 56 });
    const plays = audio.calls.filter((call) => call === "play").length;
    audio.emit("ended");
    t.mock.timers.tick(60000);
    assert.equal(audio.calls.filter((call) => call === "play").length, plays);
    assert.equal(audio.currentTime, 56);
});

test("a timer enforces the endpoint even when no timeupdate is dispatched", (t) => {
    const { audio } = playingHook(t);
    audio.currentTime = 56.125;
    t.mock.timers.tick(24000);
    assert.equal(audio.currentTime, 56);
    assert.equal(audio.paused, true);
});

test("boundary timers follow media position and playback rate rather than stopping stalled audio early", (t) => {
    const { audio } = playingHook(t);
    t.mock.timers.tick(24000);
    assert.equal(audio.paused, false);
    assert.equal(audio.currentTime, 32);
    audio.currentTime = 50;
    audio.playbackRate = 2;
    audio.emit("ratechange");
    audio.currentTime = 56;
    t.mock.timers.tick(2999);
    assert.equal(audio.paused, false);
    t.mock.timers.tick(1);
    assert.equal(audio.paused, true);
});

test("pause/resume preserves position and resuming an exhausted hook rewinds to its start", (t) => {
    const { audio, playback } = playingHook(t);
    audio.currentTime = 40;
    playback.toggle();
    assert.equal(audio.paused, true);
    t.mock.timers.tick(60000);
    assert.equal(audio.currentTime, 40);
    playback.toggle();
    assert.equal(audio.currentTime, 40);
    assert.equal(audio.paused, false);
    audio.currentTime = 56;
    audio.emit("timeupdate");
    playback.toggle();
    assert.equal(audio.currentTime, 32);
    assert.equal(audio.paused, false);
});

test("pausing pending metadata prevents autoplay, and a queued old pause does not suppress a new hook", (t) => {
    const { audio, playback } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    audio.emit("pause");
    playback.toggle();
    audio.metadata(tracks[0].duration);
    assert.equal(audio.currentTime, 32);
    assert.equal(audio.paused, true);
    playback.toggle();
    assert.equal(audio.paused, false);
    playback.playHook(tracks[1], 20, 15);
    audio.emit("pause");
    audio.metadata(tracks[1].duration);
    assert.equal(audio.currentTime, 20);
    assert.equal(audio.paused, false);
});

test("manual seeks, including native seeking events, are clamped to the active hook", (t) => {
    const { audio, playback } = playingHook(t);
    playback.seek(-100);
    assert.equal(audio.currentTime, 32);
    playback.seek(43.5);
    assert.equal(audio.currentTime, 43.5);
    playback.seek(NaN);
    assert.equal(audio.currentTime, 43.5);
    playback.seek(200);
    assert.equal(audio.currentTime, 56);
    assert.equal(audio.paused, true);
    playback.toggle();
    audio.currentTime = 4;
    audio.emit("seeking");
    assert.equal(audio.currentTime, 32);
    audio.currentTime = 90;
    audio.emit("seeking");
    assert.equal(audio.currentTime, 56);
    assert.equal(audio.paused, true);
});

test("seeking before metadata is deferred and seeking to the end keeps a pending hook paused", (t) => {
    const { audio, playback } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    playback.seek(100);
    assert.equal(audio.currentTime, 0);
    audio.metadata(tracks[0].duration);
    assert.equal(audio.currentTime, 56);
    assert.equal(audio.paused, true);
    playback.toggle();
    assert.equal(audio.currentTime, 32);
});

test("a native resume also rewinds an exhausted hook and ignores stale playing events while paused", async (t) => {
    const { audio } = playingHook(t);
    audio.currentTime = 56;
    audio.emit("timeupdate");
    audio.emit("playing");
    assert.equal(audio.currentTime, 56);
    await audio.play();
    assert.equal(audio.currentTime, 32);
    assert.equal(audio.paused, false);
});

test("hook switching cancels stale metadata, boundary timers, and old autoplay promises", async (t) => {
    const { audio, playback, errors } = setup(t);
    let reject;
    audio.play = () =>
        new Promise((_, fail) => {
            reject = fail;
        });
    playback.playHook(tracks[0], 32, 24);
    audio.metadata(tracks[0].duration);
    playback.playHook(tracks[1], 20, 15);
    reject(new Error("stale autoplay failure"));
    await Promise.resolve();
    assert.deepEqual(errors, []);
    audio.metadata(tracks[1].duration);
    assert.equal(audio.currentTime, 20);
    assert.equal(audio.src, tracks[1].src);
    assert.deepEqual(playback.hook, { trackId: 1, start: 20, end: 35 });
});

test("stopHook cancels pending autoplay and is safe to call repeatedly or during unrelated playback", async (t) => {
    const { audio, playback } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    assert.equal(playback.stopHook(), true);
    audio.metadata(tracks[0].duration);
    assert.equal(audio.calls.includes("play"), false);
    assert.equal(playback.hook, null);
    assert.equal(audio.listenerCount, 0);
    audio.src = "/unrelated-upload";
    await audio.play();
    const count = audio.calls.length;
    assert.equal(playback.stopHook(), false);
    assert.equal(audio.calls.length, count);
    assert.equal(audio.paused, false);
});

test("stopHook checks source ownership before pausing a source switched outside Discovery", async (t) => {
    const { audio, playback } = playingHook(t);
    audio.src = "/unrelated-review";
    await audio.play();
    const count = audio.calls.length;
    playback.stopHook();
    assert.equal(audio.calls.length, count);
    assert.equal(audio.paused, false);
    assert.equal(audio.listenerCount, 0);
});

test("same-track hook to full song starts at zero and removes all hook endpoint behavior", (t) => {
    const { audio, playback } = playingHook(t);
    audio.currentTime = 40;
    playback.playFullSong(tracks[0]);
    assert.equal(playback.hook, null);
    assert.equal(audio.currentTime, 0);
    assert.equal(audio.paused, false);
    assert.equal(audio.calls.filter((call) => call === "load").length, 1);
    audio.currentTime = 80;
    audio.emit("timeupdate");
    t.mock.timers.tick(60000);
    assert.equal(audio.currentTime, 80);
    assert.equal(audio.paused, false);
    const count = audio.calls.length;
    assert.equal(playback.stopHook(), false);
    assert.equal(audio.calls.length, count);
});

test("pending hook to same-track full song cannot seek back into the old hook after metadata", (t) => {
    const { audio, playback } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    playback.playFullSong(tracks[0]);
    audio.metadata(tracks[0].duration);
    assert.equal(audio.currentTime, 0);
    assert.equal(audio.calls.filter((call) => call === "play").length, 1);
    assert.equal(playback.hook, null);
});

test("invalid requests do not interrupt an active hook", (t) => {
    const { audio, playback } = playingHook(t);
    const count = audio.calls.length;
    playback.playHook(tracks[1], -1, 24);
    playback.playFullSong({ ...tracks[1] });
    assert.equal(audio.calls.length, count);
    assert.deepEqual(playback.hook, { trackId: 0, start: 32, end: 56 });
});

test("ordinary playback and skip can cancel without a leftover handler pausing the new source", async (t) => {
    const { audio, playback } = playingHook(t);
    playback.cancel();
    assert.equal(audio.listenerCount, 0);
    audio.src = tracks[1].src;
    audio.currentTime = 80;
    await audio.play();
    audio.emit("timeupdate");
    t.mock.timers.tick(60000);
    assert.equal(audio.paused, false);
    assert.equal(audio.currentTime, 80);
    assert.equal(playback.toggle(), false);
    assert.equal(playback.seek(10), false);
    assert.equal(playback.stopHook(), false);
});

test("handoff to review playback keeps its metadata transition and is not stopped by Discovery cleanup", (t) => {
    const { audio, playback } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    playback.cancel();
    const stopReview = switchReviewAudio(
        audio,
        { src: "/private-mix", duration: 60 },
        { at: 12 },
    );
    assert.equal(playback.stopHook(), false);
    audio.metadata(60);
    assert.equal(audio.src, "/private-mix");
    assert.equal(audio.currentTime, 12);
    assert.equal(audio.paused, false);
    stopReview();
});

test("unload cleanup releases a pending hook and prevents any later autoplay", (t) => {
    const { audio, playback } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    playback.cancel();
    audio.metadata(tracks[0].duration);
    t.mock.timers.tick(60000);
    assert.equal(audio.paused, true);
    assert.equal(audio.calls.includes("play"), false);
});

test("short, invalid or shrinking decoded recordings fail closed rather than playing outside a hook", (t) => {
    const { audio, playback, errors } = setup(t);
    for (const duration of [40, NaN, Infinity, 0]) {
        audio.readyState = 0;
        playback.playHook(tracks[0], 32, 24);
        audio.metadata(duration);
        assert.equal(audio.paused, true);
        assert.equal(audio.listenerCount, 0);
    }
    audio.readyState = 0;
    playback.playHook(tracks[0], 32, 24);
    audio.metadata(tracks[0].duration);
    assert.equal(audio.paused, false);
    audio.duration = 50;
    audio.emit("durationchange");
    assert.equal(audio.paused, true);
    assert.equal(errors.length, 5);
});

test("metadata errors and load timeouts cannot leave a late autoplay listener behind", (t) => {
    const { audio, playback, errors } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    audio.emit("error");
    audio.metadata(tracks[0].duration);
    assert.equal(audio.calls.includes("play"), false);
    assert.equal(audio.listenerCount, 0);
    playback.playHook(tracks[1], 20, 15);
    t.mock.timers.tick(20000);
    audio.metadata(tracks[1].duration);
    assert.equal(audio.calls.includes("play"), false);
    assert.equal(audio.listenerCount, 0);
    assert.equal(errors.length, 2);
});

test("autoplay failure is actionable, can be retried, and abort errors do not report stale failures", async (t) => {
    const { audio, playback, errors } = setup(t);
    const originalPlay = audio.play.bind(audio);
    audio.play = () => Promise.reject(new Error("autoplay blocked"));
    playback.playHook(tracks[0], 32, 24);
    audio.metadata(tracks[0].duration);
    await Promise.resolve();
    assert.equal(audio.paused, true);
    assert.match(errors[0], /Press play/);
    audio.play = originalPlay;
    playback.toggle();
    assert.equal(audio.paused, false);
    audio.play = () =>
        Promise.reject(
            Object.assign(new Error("aborted"), { name: "AbortError" }),
        );
    playback.playHook(tracks[1], 20, 15);
    audio.metadata(tracks[1].duration);
    await Promise.resolve();
    assert.equal(errors.length, 1);
});

test("a failed seek stops playback, reports recovery, and removes all handlers", (t) => {
    const { audio, playback, errors } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    Object.defineProperty(audio, "currentTime", {
        get: () => 0,
        set: () => {
            throw new Error("not seekable");
        },
    });
    audio.metadata(tracks[0].duration);
    assert.equal(audio.paused, true);
    assert.equal(audio.listenerCount, 0);
    assert.match(errors[0], /Could not seek/);
});

test("full-song switching waits for its metadata and repeated full-song requests restart, never toggle", (t) => {
    const { audio, playback } = playingHook(t);
    playback.playFullSong(tracks[1]);
    assert.equal(audio.src, tracks[1].src);
    assert.equal(audio.paused, true);
    audio.metadata(tracks[1].duration);
    assert.equal(audio.currentTime, 0);
    assert.equal(audio.paused, false);
    audio.currentTime = 40;
    playback.playFullSong(tracks[1]);
    assert.equal(audio.currentTime, 0);
    assert.equal(audio.paused, false);
});

test("queued media errors from an old source do not cancel a replacement hook", (t) => {
    const { audio, playback, errors } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    playback.playHook(tracks[1], 20, 15);
    audio.dispatchEvent(new Event("error"));
    assert.deepEqual(errors, []);
    audio.metadata(tracks[1].duration);
    assert.equal(audio.currentTime, 20);
    assert.equal(audio.paused, false);
});

test("an errored same-track source is reloaded rather than reused by a full-song request", (t) => {
    const { audio, playback } = playingHook(t);
    audio.emit("error");
    const loads = audio.calls.filter((call) => call === "load").length;
    playback.playFullSong(tracks[0]);
    assert.equal(
        audio.calls.filter((call) => call === "load").length,
        loads + 1,
    );
    audio.metadata(tracks[0].duration);
    assert.equal(audio.currentTime, 0);
    assert.equal(audio.paused, false);
});

test("a failed metadata load can be retried by the same shared play button", (t) => {
    const { audio, playback } = setup(t);
    playback.playHook(tracks[0], 32, 24);
    audio.emit("error");
    playback.toggle();
    audio.metadata(tracks[0].duration);
    assert.equal(audio.currentTime, 32);
    assert.equal(audio.paused, false);
});

test("a queued ended event cannot stop a replacement hook that is still playing", (t) => {
    const { audio, playback } = playingHook(t);
    playback.playHook(tracks[1], 20, 15);
    audio.metadata(tracks[1].duration);
    audio.emit("ended");
    assert.equal(audio.ended, false);
    assert.equal(audio.paused, false);
    assert.equal(audio.currentTime, 20);
    audio.ended = true;
    audio.emit("ended");
    assert.equal(audio.paused, true);
    assert.equal(audio.currentTime, 35);
});

test("review handoff ignores queued error and metadata events without consuming readiness", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const audio = new AudioDouble();
    const errors = [];
    const cancel = switchReviewAudio(
        audio,
        { src: "/replacement-mix", duration: 90 },
        { at: 42 },
        (message) => errors.push(message),
    );
    t.after(cancel);
    audio.dispatchEvent(new Event("error"));
    audio.emit("loadedmetadata");
    assert.equal(audio.readyState, 0);
    assert.equal(audio.paused, true);
    assert.deepEqual(errors, []);
    audio.metadata(90);
    assert.equal(audio.currentTime, 42);
    assert.equal(audio.paused, false);
    t.mock.timers.tick(20000);
    assert.deepEqual(errors, []);
});

test("review retries reload an errored same-source recording and can be paused while loading", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const audio = new AudioDouble();
    const errors = [];
    audio.error = new Error("old source failed");
    const cancel = switchReviewAudio(
        audio,
        { src: audio.src, duration: 90 },
        { at: 42 },
        (message) => errors.push(message),
    );
    t.after(cancel);
    assert.equal(audio.readyState, 0);
    assert.equal(audio.error, null);
    audio.emit("error");
    assert.equal(errors.length, 1);
    cancel.toggle();
    assert.equal(audio.readyState, 0);
    cancel.toggle();
    audio.metadata(90);
    assert.equal(audio.currentTime, 42);
    assert.equal(audio.paused, true);
    cancel.toggle();
    assert.equal(audio.paused, false);
    assert.equal(audio.volume, 0.37);
    assert.equal(audio.muted, true);
});

test("review metadata timeout cannot autoplay late metadata and can be retried", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const audio = new AudioDouble();
    const errors = [];
    const cancel = switchReviewAudio(
        audio,
        { src: "/slow-mix", duration: 90 },
        { at: 23 },
        (message) => errors.push(message),
    );
    t.after(cancel);
    t.mock.timers.tick(20000);
    audio.metadata(90);
    assert.equal(audio.paused, true);
    assert.equal(errors.length, 1);
    cancel.toggle();
    audio.metadata(90);
    assert.equal(audio.currentTime, 23);
    assert.equal(audio.paused, false);
    assert.equal(errors.length, 1);
});

test("static dataset hooks accept only hashed audio assets and exclude private media", () => {
    const file = localFile(0);
    for (const suffix of [".mp3", ".wav", ".ogg", ".flac", ".m4a", ".aac"]) {
        const { track } = datasetSong({ ...file, src: file.src + suffix });
        assert.equal(trackSource(track), "dataset");
        assert.equal(isPublicDiscoveryTrack(track), false);
    }
    for (const suffix of [".json", ".mp3?token=123", ".wav/../secret", ".js", ".wav#x"])
        assert.equal(datasetSong({ ...file, src: file.src + suffix }), null);
});
