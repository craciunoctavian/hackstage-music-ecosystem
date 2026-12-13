import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dnaSimilarity, detectHook, discoveryProfile } from "../lib/dna/discovery.ts";
import { analyze } from "../lib/dna/signal.ts";
import index from "../lib/discovery-index.json" with { type: "json" };
import { registerHooks } from "node:module";
import { extname } from "node:path";
import { artists, tracks } from "../lib/music.ts";

// Match the existing review tests: resolve extensionless TS imports without a loader dependency.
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
let discovery;
try {
    discovery = await import("../lib/discovery.ts");
} finally {
    hooks.deregister();
}
const {
    discoveryCatalog,
    moodPresets,
    tasteOptions,
    communities,
    challenges,
    rankDiscovery,
    emptyDiscoveryState,
    parseDiscoveryState,
    discoveryStorageKey,
    recordDiscovery,
    updateDiscovery,
    discoveryInsights,
} = discovery;

const at = "2026-12-12T12:00:00Z";
const later = "2026-12-13T12:00:00.123Z";
const privateIds = [
    "0",
    "blob:local",
    "upload:private",
    "review:version",
    "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp3",
    "../../private.wav",
];
const badIds = [...privateIds, -1, 9, 999, 0.5, NaN, Infinity, null, true, {}];
const rank = (overrides = {}) =>
    rankDiscovery({
        genres: [],
        query: "",
        savedIds: [],
        skippedIds: [],
        followedArtistIds: [],
        mode: "for-you",
        ...overrides,
    });
const ids = (matches) => matches.map(({ song }) => song.track.id);
const song = (id) => discoveryCatalog.find((item) => item.track.id === id);
const event = (id, type = "save", trackId = 0) => ({ id, trackId, type, at });
const concert = (id, overrides = {}) => ({
    id,
    artist: "Octi",
    title: "Public demo listening night",
    date: "2026-12-20",
    ...overrides,
});
function freeze(value) {
    if (value && typeof value === "object") {
        for (const item of Object.values(value)) freeze(item);
        Object.freeze(value);
    }
    return value;
}

// Catalog and ranking: no network, uploads, global popularity, or runtime randomness.
test("catalog contains exactly the nine public synthetic demos and valid bounded hooks/features", () => {
    assert.equal(discoveryCatalog.length, 9);
    assert.deepEqual(
        discoveryCatalog.map((item) => item.track.id),
        tracks.map((track) => track.id),
    );
    for (const item of discoveryCatalog) {
        const { track, hook, dna } = item;
        assert.equal(track, tracks[track.id]);
        assert.ok(Number.isInteger(track.id));
        assert.equal(track.src, `/audio/${track.id}.mp3`);
        assert.equal(track.cover, `/art/${track.id}.webp`);
        for (const file of [track.src, track.cover])
            assert.ok(existsSync("public" + file), file);
        assert.ok(!track.reviewProjectId && !track.reviewVersionId);
        for (const id of track.credits) assert.ok(artists[id]);
        assert.ok(item.genre && item.community && item.moods.length);
        assert.ok(item.moods.every((mood) => typeof mood === "string" && mood));
        assert.match(item.description, /synthetic public demo/i);
        assert.doesNotMatch(item.description, /unreleased|exclusive|gated/i);
        assert.equal(typeof item.emerging, "boolean");
        assert.equal(typeof item.preview, "boolean");
        assert.ok(Number.isFinite(hook.start) && hook.start >= 0);
        assert.ok(hook.duration >= 15 && hook.duration <= 30);
        assert.ok(hook.start + hook.duration <= track.duration);
        const digest = createHash("sha256").update(readFileSync("public" + track.src)).digest("hex");
        assert.equal(index.entries[track.id].digest, digest);
        assert.equal(hook, dna.hook);
        assert.equal(dna.bands.length, 7);
        assert.ok(Math.abs(dna.bands.reduce((a,b) => a+b, 0) - 1) < .001);
        assert.ok(dna.waveform.length === 112 && Math.max(...dna.waveform) === 100);
        assert.ok(dna.waveform.every(value => Number.isInteger(value) && value >= 0 && value <= 100));
        assert.ok(Number.isFinite(dna.rms) && Number.isFinite(dna.motion));
        assert.equal(dnaSimilarity(dna, dna), 1);
    }
});

test("automatic selection finds sustained audio, moves with it, and ignores isolated peaks", () => {
    const rate = 16000;
    for (const start of [10, 35]) {
        const samples = new Float32Array(70 * rate);
        samples[rate * 3] = 1;
        for (let i = rate * start; i < rate * (start + 25); i++)
            samples[i] = Math.sin(i * 2 * Math.PI * 220 / rate) * (i % 8000 < 2000 ? .35 : .18);
        const dna = analyze(samples, undefined, rate);
        const profile = discoveryProfile(dna, samples);
        assert.ok(profile.hook.start >= start - 1.25);
        assert.ok(profile.hook.start + profile.hook.duration <= start + 26.25);
        assert.deepEqual(profile.hook, discoveryProfile(dna, samples).hook);
        assert.equal(profile.tempo, dna.tempo);
        assert.ok(profile.bands[2] > .95);
    }
});

test("unknown pulse, minimum duration and unavailable signals have safe boundaries", () => {
    const samples = Float32Array.from({ length: 15 * 16000 }, (_, i) => .2 * Math.sin(i * .05));
    const dna = analyze(samples, undefined, 16000);
    assert.deepEqual(detectHook({ ...dna, tempo: null }), { start: 0, duration: 15 });
    assert.throws(() => detectHook({ ...dna, duration: 14.99 }), /15 seconds/);
    assert.throws(() => analyze(new Float32Array(samples.length), undefined, 16000), /usable signal/);
    const profile = discoveryProfile(dna, samples);
    assert.equal(dnaSimilarity({ ...profile, tempo: null }, profile), 1);
    assert.equal(dnaSimilarity({ ...profile, tempo: 80 }, { ...profile, tempo: 160 }), 1);
});

test("only paired completions personalize, replays cap and dismissals override history", () => {
    const listen = (id, trackId) => [event(id + "-s", "hook_start", trackId), event(id + "-c", "hook_complete", trackId)];
    const first = listen("a", 0);
    assert.deepEqual(rank({ events: [first[0]] }), rank());
    assert.deepEqual(rank({ events: [first[1]] }), rank());
    assert.deepEqual(rank({ events: first.toReversed() }), rank());
    const personalized = rank({ events: first });
    assert.equal(ids(personalized)[0], 3);
    assert.match(personalized[0].reason, /hooks you finished/i);
    assert.deepEqual(rank({ events: first, skippedIds: [0] }), rank({ skippedIds: [0] }));
    const history = [...first, ...listen("b", 0), ...listen("c", 1)];
    assert.deepEqual(rank({ events: [...history, ...listen("d", 0)] }), rank({ events: history }));
    assert.deepEqual(rank({ events: listen("e", "blob:local") }), rank());
});

test("UI presets, genre options, communities and two challenges are concrete catalog metadata", () => {
    assert.equal(moodPresets.length, 4);
    assert.equal(new Set(moodPresets).size, 4);
    assert.ok(moodPresets.includes("driving alone at night"));
    assert.deepEqual(tasteOptions, [
        ...new Set(discoveryCatalog.map((item) => item.genre)),
    ]);
    assert.deepEqual(communities, [
        ...new Set(discoveryCatalog.map((item) => item.community)),
    ]);
    for (const query of moodPresets) assert.ok(rank({ query }).length, query);
    assert.equal(challenges.length, 2);
    assert.equal(new Set(challenges.map((challenge) => challenge.id)).size, 2);
    for (const challenge of challenges) {
        assert.ok(challenge.id && challenge.title && challenge.description);
        assert.ok(challenge.trackIds.length >= 2);
        assert.equal(
            new Set(challenge.trackIds).size,
            challenge.trackIds.length,
        );
        for (const id of challenge.trackIds) assert.ok(song(id));
    }
});

test("cold-start ranking is complete, deterministic and stable with numeric ID tie breaking", () => {
    const result = rank();
    assert.deepEqual(ids(result), [0, 1, 2, 3, 4, 5, 7, 8, 6]);
    assert.deepEqual(rank(), result);
    assert.equal(new Set(ids(result)).size, 9);
    for (const match of result) {
        assert.equal(match.song, song(match.song.track.id));
        assert.match(match.reason, /curated public demo/i);
        assert.ok(match.reason.includes(match.song.genre));
    }
});

test("genre and mode filters intersect rather than silently falling back", () => {
    assert.deepEqual(
        ids(rank({ genres: [" electronica ", "Electronica"] })),
        [0, 6],
    );
    assert.deepEqual(ids(rank({ genres: ["R&B", "Soul"] })), [1, 7]);
    assert.deepEqual(ids(rank({ mode: "emerging" })), [1, 3, 4, 7, 8]);
    assert.deepEqual(ids(rank({ mode: "previews" })), [0, 2, 5]);
    assert.deepEqual(rank({ genres: ["House"], mode: "emerging" }), []);
    assert.deepEqual(rank({ genres: ["private-genre"] }), []);
    assert.deepEqual(ids(rank({ genres: ["private-genre", "House"] })), [2]);
    assert.deepEqual(rank({ mode: "popular" }), []);
    for (const match of rank({ mode: "previews" })) {
        assert.match(match.reason, /public demo showcase.*already-public/i);
        assert.doesNotMatch(match.reason, /unreleased|exclusive|unlock|gated/i);
    }
});

test("saved and skipped songs are excluded, including their union and all-catalog exclusions", () => {
    const excluded = [0, 2, 4];
    const result = rank({ savedIds: [0, 2, 2], skippedIds: [2, 4, 4] });
    assert.equal(result.length, 6);
    assert.ok(ids(result).every((id) => !excluded.includes(id)));
    assert.deepEqual(
        rank({ savedIds: discoveryCatalog.map((item) => item.track.id) }),
        [],
    );
    assert.deepEqual(
        rank({ skippedIds: discoveryCatalog.map((item) => item.track.id) }),
        [],
    );
    assert.deepEqual(
        rank({
            savedIds: badIds,
            skippedIds: badIds,
            followedArtistIds: badIds,
        }),
        rank(),
    );
});

test("unrecognized sentences, private references and punctuation never produce random recommendations", () => {
    for (const query of [
        "qzxw",
        "a sentence about telescopes",
        "no such song",
        ...privateIds,
        "!!!",
        "🎻",
    ]) {
        assert.deepEqual(rank({ query }), [], query);
        assert.deepEqual(
            rank({ query, genres: ["House"], savedIds: [0] }),
            [],
            query,
        );
    }
    assert.deepEqual(rank({ query: "   \n " }), rank());
    assert.deepEqual(rank({ query: null }), []);
});

test("natural-language night-drive synonyms select only matching public mood tags", () => {
    const first = rank({
        query: "Please play something for driving alone at night",
    });
    assert.deepEqual(
        ids(first),
        ids(rank({ query: "A road trip after dark" })),
    );
    assert.deepEqual(new Set(ids(first)), new Set([0, 1, 3, 6]));
    for (const { song: item, reason } of first) {
        assert.ok(
            item.moods.some((mood) =>
                ["driving", "nocturnal", "late-night"].includes(mood),
            ),
        );
        assert.match(reason, /mood tags/i);
        assert.doesNotMatch(
            reason,
            /AI|certain|guarantee|we know|understand your feelings/i,
        );
    }
});

test("calm, focus, comfort, acoustic, happy, dance and reflective synonym groups are deterministic", () => {
    for (const [first, second] of [
        ["I need relaxing music", "something peaceful to unwind"],
        ["music to study", "help me concentrate"],
        ["something cozy", "something comforting"],
        ["organic", "unplugged"],
        ["feeling happy", "something hopeful"],
        ["music for dancing", "music for the gym"],
        ["feeling sad", "heartbreak"],
    ]) {
        const result = rank({ query: first });
        assert.ok(result.length, first);
        assert.deepEqual(
            ids(result),
            ids(rank({ query: second })),
            `${first} / ${second}`,
        );
    }
    assert.deepEqual(rank({ query: "woodwork" }), []);
    assert.deepEqual(rank({ query: "partygoers" }), []);
});

test("case-insensitive titles, complete artist names in sentences and NØVA transliteration work", () => {
    assert.deepEqual(ids(rank({ query: "  NEON  " })), [3]);
    assert.deepEqual(
        ids(rank({ query: "I want to hear Neon Drive please" })),
        [3],
    );
    assert.deepEqual(ids(rank({ query: "music by Nova" })), [2]);
    assert.deepEqual(ids(rank({ query: "NØVA" })), [2]);
    assert.deepEqual(ids(rank({ query: "Luna Rae" })), [0, 5]);
    assert.deepEqual(ids(rank({ query: "After Hours" })), [1]);
    assert.match(rank({ query: "Neon" })[0].reason, /title matches/i);
    assert.match(rank({ query: "Kairo" })[0].reason, /artist credit matches/i);
});

test("genre aliases and communities are searchable metadata, still subject to hard filters", () => {
    assert.deepEqual(ids(rank({ query: "rnb" })), [1]);
    assert.deepEqual(ids(rank({ query: "rhythm and blues" })), [1]);
    assert.deepEqual(ids(rank({ query: "electronic" })), [0, 6]);
    assert.deepEqual(ids(rank({ query: "alternative pop" })), [5]);
    assert.deepEqual(ids(rank({ query: "indie" })), [8]);
    assert.deepEqual(ids(rank({ query: "Low Light" })), [1, 7]);
    assert.match(rank({ query: "Low Light" })[0].reason, /community match/);
    assert.deepEqual(rank({ query: "Low Light", genres: ["House"] }), []);
    assert.deepEqual(rank({ query: "Neon", mode: "previews" }), []);
});

test("follow signals include collaborators and truthful credit-based reasons", () => {
    assert.deepEqual(ids(rank({ followedArtistIds: [1] })).slice(0, 2), [0, 5]);
    assert.deepEqual(ids(rank({ followedArtistIds: [6] })).slice(0, 2), [4, 6]);
    assert.match(
        rank({ followedArtistIds: [6] })[0].reason,
        /credits an artist you follow/i,
    );
    assert.deepEqual(
        rank({ followedArtistIds: [1, 1, ...badIds] }),
        rank({ followedArtistIds: [1] }),
    );
});

test("saves rank the nearest measured DNA across genres", () => {
    const energetic = rank({ savedIds: [2] });
    const quiet = rank({ savedIds: [4] });
    assert.equal(energetic[0].song.track.id, 8);
    assert.equal(quiet[0].song.track.id, 0);
    assert.notEqual(energetic[0].song.genre, song(2).genre);
    assert.notEqual(quiet[0].song.genre, song(4).genre);
    assert.match(
        energetic[0].reason,
        /similar Music DNA to your saved tracks/i,
    );
    assert.match(
        quiet[0].reason,
        /similar Music DNA to your saved tracks/i,
    );
    assert.deepEqual(rank({ savedIds: [2, 2, ...badIds] }), energetic);
});

test("skips negatively weight similar features and override contradictory saves", () => {
    const result = rank({ skippedIds: [2] });
    assert.equal(result[0].song.track.id, 5);
    assert.ok(ids(result).indexOf(5) < ids(result).indexOf(8));
    assert.match(result[0].reason, /adjusted for tracks you dismissed/i);
    assert.deepEqual(rank({ savedIds: [2], skippedIds: [2] }), result);
    assert.deepEqual(rank({ skippedIds: [2, 2, ...badIds] }), result);
    assert.notDeepEqual(ids(rank({ savedIds: [2] })), ids(result));
});

test("primary-artist diversity precedes repeating an artist, even with strong follow signals", () => {
    const result = rank({ followedArtistIds: [0] });
    assert.equal(result[0].song.track.id, 0);
    assert.equal(result.at(-1).song.track.id, 6);
    const primaryArtists = result
        .slice(0, 8)
        .map((match) => match.song.track.credits[0]);
    assert.equal(new Set(primaryArtists).size, 8);
    assert.deepEqual(ids(rank({ genres: ["Electronica"] })), [0, 6]);
});

test("ranking ignores popularity fields and never reads randomness or wall-clock time", () => {
    const before = rank();
    const random = Math.random,
        now = Date.now;
    try {
        Math.random = () => {
            throw new Error("Random ranking is forbidden");
        };
        Date.now = () => {
            throw new Error("Time-dependent ranking is forbidden");
        };
        for (const [index, item] of discoveryCatalog.entries()) {
            item.popularity = 1_000_000 * index;
            item.track.plays = 1_000_000 * index;
            item.track.followers = 1_000_000 * index;
        }
        assert.deepEqual(rank(), before);
        assert.equal(rank({ savedIds: [2] })[0].song.track.id, 8);
    } finally {
        Math.random = random;
        Date.now = now;
        for (const item of discoveryCatalog) {
            delete item.popularity;
            delete item.track.plays;
            delete item.track.followers;
        }
    }
});

test("ranking is pure and cannot discover an extra private library track", () => {
    const input = freeze({
        genres: ["Electronica"],
        query: "night",
        savedIds: [2],
        skippedIds: [7],
        followedArtistIds: [0],
        mode: "for-you",
    });
    const before = JSON.stringify(input);
    const catalogBefore = JSON.stringify(discoveryCatalog);
    const privateTrack = {
        ...tracks[0],
        id: "review:secret",
        title: "Secret Night Mix",
        src: "blob:secret",
        reviewProjectId: "private",
    };
    const result = rankDiscovery({
        ...input,
        library: [privateTrack],
        tracks: [privateTrack],
    });
    assert.ok(result.every((match) => typeof match.song.track.id === "number"));
    assert.deepEqual(rankDiscovery(input), result);
    assert.equal(JSON.stringify(input), before);
    assert.equal(JSON.stringify(discoveryCatalog), catalogBefore);
    assert.deepEqual(
        rank({ query: "Secret Night Mix" })
            .map((match) => match.song.track.title)
            .includes(privateTrack.title),
        false,
    );
});

// Persistence boundaries and state validation.
test("empty states are fresh, versioned, and share no mutable collections", () => {
    const first = emptyDiscoveryState(),
        second = emptyDiscoveryState();
    assert.deepEqual(first, {
        version: 1,
        genres: [],
        followedArtistIds: [],
        skippedIds: [],
        discoveries: [],
        votes: {},
        events: [],
        concerts: [],
        supportedReleaseIds: [],
    });
    for (const key of Object.keys(first).filter((key) => key !== "version"))
        assert.notEqual(first[key], second[key]);
    first.genres.push("House");
    assert.deepEqual(second.genres, []);
});

test("parsing fails closed for non-objects, missing/unknown versions and undecoded JSON", () => {
    for (const value of [
        null,
        undefined,
        false,
        1,
        "{}",
        [],
        {},
        { version: "1" },
        { version: 2, followedArtistIds: [0] },
    ]) {
        assert.deepEqual(parseDiscoveryState(value), emptyDiscoveryState());
    }
    assert.deepEqual(
        parseDiscoveryState({ version: 1 }),
        emptyDiscoveryState(),
    );
});

test("parsing normalizes genres, filters all known ID lists and removes duplicate references", () => {
    const parsed = parseDiscoveryState({
        version: 1,
        genres: [" house ", "House", "R&B", "private", null, 2],
        followedArtistIds: [0, 0, 7, ...badIds, 8],
        skippedIds: [3, 3, 8, ...badIds],
        supportedReleaseIds: [0, 0, 5, ...badIds],
    });
    assert.deepEqual(parsed.genres, ["House", "R&B"]);
    assert.deepEqual(parsed.followedArtistIds, [0, 7]);
    assert.deepEqual(parsed.skippedIds, [3, 8]);
    assert.deepEqual(parsed.supportedReleaseIds, [0, 5]);
});

test("unknown and private string IDs are rejected at every persisted track boundary", () => {
    for (const trackId of badIds) {
        const parsed = parseDiscoveryState({
            version: 1,
            skippedIds: [trackId],
            supportedReleaseIds: [trackId],
            discoveries: [{ trackId, discoveredAt: at }],
            events: [event("bad", "save", trackId)],
            votes: { [challenges[0].id]: trackId },
        });
        assert.deepEqual(parsed, emptyDiscoveryState(), String(trackId));
    }
});

test("unknown fields and prototype-shaped keys cannot inject tracks, capabilities or votes", () => {
    const input = JSON.parse(
        '{"version":1,"__proto__":{"admin":true},"admin":true,"library":[{"id":"private"}],"votes":{"__proto__":0,"constructor":0,"unknown":1}}',
    );
    const parsed = parseDiscoveryState(input);
    assert.deepEqual(parsed, emptyDiscoveryState());
    assert.equal(parsed.admin, undefined);
    assert.equal({}.admin, undefined);
    const inherited = Object.create({
        [challenges[0].id]: challenges[0].trackIds[0],
    });
    assert.deepEqual(
        parseDiscoveryState({ version: 1, votes: inherited }).votes,
        {},
    );
});

test("receipts preserve the first valid occurrence and validate real UTC ISO calendar timestamps", () => {
    const parsed = parseDiscoveryState({
        version: 1,
        discoveries: [
            null,
            { trackId: 0, discoveredAt: "bad" },
            { trackId: 0, discoveredAt: at, src: "private" },
            { trackId: 0, discoveredAt: later },
            { trackId: 1, discoveredAt: later },
        ],
    });
    assert.deepEqual(parsed.discoveries, [
        { trackId: 0, discoveredAt: at },
        { trackId: 1, discoveredAt: later },
    ]);
    for (const discoveredAt of [
        at,
        later,
        "2024-02-29T00:00:00Z",
        "2026-12-12T12:00:00.5Z",
        "2026-12-12T12:00:00.12Z",
    ]) {
        assert.equal(
            parseDiscoveryState({
                version: 1,
                discoveries: [{ trackId: 0, discoveredAt }],
            }).discoveries.length,
            1,
            discoveredAt,
        );
    }
    for (const discoveredAt of [
        null,
        123,
        "",
        "yesterday",
        "2026-12-12",
        "2026-12-12T12:00:00",
        "2026-02-30T00:00:00Z",
        "2025-02-29T00:00:00Z",
        "2026-12-12T24:00:00Z",
        "2026-13-01T00:00:00Z",
        at + "\n",
        " " + at,
    ]) {
        assert.deepEqual(
            parseDiscoveryState({
                version: 1,
                discoveries: [{ trackId: 0, discoveredAt }],
            }).discoveries,
            [],
            String(discoveredAt),
        );
    }
});

test("persisted votes must name a known challenge and one of its own public candidates", () => {
    const [first, second] = challenges;
    assert.deepEqual(
        parseDiscoveryState({
            version: 1,
            votes: { [first.id]: 0, [second.id]: 7, unknown: 0 },
        }).votes,
        { [first.id]: 0, [second.id]: 7 },
    );
    for (const votes of [
        null,
        [],
        { [first.id]: 2 },
        { [first.id]: "0" },
        { [second.id]: 0 },
    ]) {
        assert.deepEqual(parseDiscoveryState({ version: 1, votes }).votes, {});
    }
});

test("event validation accepts only known public types/IDs, bounded identifiers and valid timestamps", () => {
    const valid = event("valid.event:1");
    const parsed = parseDiscoveryState({
        version: 1,
        events: [{ ...valid, src: "blob:private", actorId: "private" }],
    });
    assert.deepEqual(parsed.events, [valid]);
    for (const invalid of [
        null,
        "save",
        {},
        { ...valid, id: "" },
        { ...valid, id: "x".repeat(121) },
        { ...valid, id: "../unsafe" },
        { ...valid, id: "id\n" },
        { ...valid, id: "id\r" },
        { ...valid, type: "play" },
        { ...valid, type: 0 },
        { ...valid, type: ["save"] },
        { ...valid, at: "2026-02-30T00:00:00Z" },
        { ...valid, at: 123 },
        { ...valid, trackId: "0" },
    ])
        assert.deepEqual(
            parseDiscoveryState({ version: 1, events: [invalid] }).events,
            [],
            JSON.stringify(invalid),
        );
    for (const type of [
        "hook_start",
        "hook_complete",
        "save",
        "share",
        "full_song",
        "follow",
        "skip",
        "vote",
    ]) {
        assert.deepEqual(
            parseDiscoveryState({
                version: 1,
                events: [event("valid", type, 8)],
            }).events,
            [event("valid", type, 8)],
        );
    }
});

test("duplicate event IDs keep the first valid payload, not a conflicting replay", () => {
    const input = [
        event("one", "invalid"),
        event("one", "save"),
        event("one", "share", 1),
        event("two", "share", 1),
    ];
    assert.deepEqual(
        parseDiscoveryState({ version: 1, events: input }).events,
        [event("one", "save"), event("two", "share", 1)],
    );
});

test("parsing keeps the last 1000 unique valid events in insertion order", () => {
    const events = Array.from({ length: 1205 }, (_, i) => event(`e${i}`));
    const state = parseDiscoveryState({
        version: 1,
        events: [...events, events[0], ...Array(20).fill(null)],
    });
    assert.equal(state.events.length, 1000);
    assert.equal(state.events[0].id, "e205");
    assert.equal(state.events.at(-1).id, "e1204");
    assert.equal(new Set(state.events.map((item) => item.id)).size, 1000);
});

test("concerts validate calendar dates/text/IDs, deduplicate, strip extras and keep at most 50", () => {
    const input = [
        concert("first", {
            artist: " Octi ",
            title: " Demo night ",
            secret: "private",
        }),
        concert("first", { title: "Duplicate" }),
        concert("timestamp", { date: at }),
        ...["", "2026-02-30", "2026-13-01", "tomorrow"].map((date, i) =>
            concert(`date${i}`, { date }),
        ),
        concert("badartist", { artist: " " }),
        concert("badtitle", { title: "a".repeat(161) }),
        concert("badcontrol", { title: "Bad\nTitle" }),
        concert("badartistlength", { artist: "a".repeat(121) }),
        concert("bad/id"),
        null,
    ];
    assert.deepEqual(
        parseDiscoveryState({ version: 1, concerts: input }).concerts,
        [
            concert("first", { title: "Demo night" }),
            concert("timestamp", { date: at }),
        ],
    );
    const many = Array.from({ length: 60 }, (_, i) => concert(`c${i}`));
    const parsed = parseDiscoveryState({ version: 1, concerts: many });
    assert.equal(parsed.concerts.length, 50);
    assert.equal(parsed.concerts[0].id, "c10");
    assert.equal(parsed.concerts.at(-1).id, "c59");
});

test("all fixed-catalog state lists are naturally bounded and parsing is idempotent and pure", () => {
    const input = freeze({
        ...emptyDiscoveryState(),
        genres: [...tasteOptions, ...tasteOptions],
        followedArtistIds: Array.from({ length: 50 }, (_, i) => i),
        skippedIds: Array.from({ length: 50 }, (_, i) => i),
        supportedReleaseIds: Array.from({ length: 50 }, (_, i) => i),
        discoveries: Array.from({ length: 50 }, (_, trackId) => ({
            trackId,
            discoveredAt: at,
        })),
        events: [event("one")],
        concerts: [concert("one")],
    });
    const before = JSON.stringify(input);
    const parsed = parseDiscoveryState(input);
    assert.equal(parsed.genres.length, tasteOptions.length);
    assert.equal(parsed.followedArtistIds.length, 8);
    for (const key of ["skippedIds", "supportedReleaseIds", "discoveries"])
        assert.equal(parsed[key].length, 9);
    assert.deepEqual(parseDiscoveryState(parsed), parsed);
    assert.deepEqual(
        parseDiscoveryState(JSON.parse(JSON.stringify(parsed))),
        parsed,
    );
    assert.equal(JSON.stringify(input), before);
    parsed.events[0].id = "changed";
    parsed.concerts[0].title = "changed";
    parsed.discoveries[0].discoveredAt = later;
    assert.equal(input.events[0].id, "one");
    assert.equal(input.concerts[0].title, concert("one").title);
    assert.equal(input.discoveries[0].discoveredAt, at);
});

test("storage keys isolate every account from other accounts and the guest namespace", () => {
    const guest = discoveryStorageKey();
    assert.equal(discoveryStorageKey(""), guest);
    assert.equal(discoveryStorageKey("   "), guest);
    const accounts = [
        "alice",
        "bob",
        "guest",
        "account:alice",
        "alice:guest",
        " alice ",
        "a/b",
        "a%2Fb",
        "🎶",
        "\ud800",
    ];
    const keys = accounts.map(discoveryStorageKey);
    assert.equal(new Set([guest, ...keys]).size, accounts.length + 1);
    for (const account of accounts)
        assert.equal(
            discoveryStorageKey(account),
            discoveryStorageKey(account),
        );
    assert.notEqual(
        discoveryStorageKey("alice"),
        discoveryStorageKey(" alice "),
    );
});

// Pure reducer API and discovery receipts.
test("recording a discovery creates only the first receipt and never invents telemetry", () => {
    const empty = freeze(emptyDiscoveryState());
    const first = recordDiscovery(empty, 0, at);
    assert.notEqual(first, empty);
    assert.deepEqual(empty.discoveries, []);
    assert.deepEqual(first.discoveries, [{ trackId: 0, discoveredAt: at }]);
    assert.equal(recordDiscovery(freeze(first), 0, later), first);
    assert.deepEqual(first.events, []);
    assert.deepEqual(recordDiscovery(first, 1, later).discoveries, [
        { trackId: 0, discoveredAt: at },
        { trackId: 1, discoveredAt: later },
    ]);
    for (const id of badIds)
        assert.equal(recordDiscovery(first, id, at), first);
    for (const invalid of ["bad", "2026-02-30T00:00:00Z", null])
        assert.equal(recordDiscovery(first, 1, invalid), first);
});

test("set-genres canonicalizes known options without mutating inputs or duplicating choices", () => {
    const state = freeze(emptyDiscoveryState());
    const action = freeze({
        type: "set-genres",
        genres: [" house ", "House", "Ambient", "private"],
    });
    const updated = updateDiscovery(state, action);
    assert.deepEqual(updated.genres, ["House", "Ambient"]);
    assert.deepEqual(state.genres, []);
    assert.equal(
        updateDiscovery(updated, {
            type: "set-genres",
            genres: ["House", "Ambient"],
        }),
        updated,
    );
    assert.deepEqual(
        updateDiscovery(updated, { type: "set-genres", genres: [] }).genres,
        [],
    );
    assert.equal(
        updateDiscovery(updated, { type: "set-genres", genres: null }),
        updated,
    );
});

test("follow, skip and support are validated add-only idempotent actions", () => {
    for (const [type, field, idKey] of [
        ["follow", "followedArtistIds", "artistId"],
        ["skip", "skippedIds", "trackId"],
        ["support", "supportedReleaseIds", "trackId"],
    ]) {
        const state = freeze(emptyDiscoveryState());
        const updated = updateDiscovery(state, { type, [idKey]: 0 });
        assert.deepEqual(updated[field], [0]);
        assert.deepEqual(state[field], []);
        assert.equal(
            updateDiscovery(freeze(updated), { type, [idKey]: 0 }),
            updated,
        );
        for (const invalid of badIds)
            assert.equal(
                updateDiscovery(updated, { type, [idKey]: invalid }),
                updated,
            );
        assert.deepEqual(updated.events, []);
    }
    const state = emptyDiscoveryState();
    assert.equal(
        updateDiscovery(state, { type: "follow", artistId: 8 }),
        state,
    );
    assert.deepEqual(
        updateDiscovery(state, { type: "support", trackId: 8 })
            .supportedReleaseIds,
        [8],
    );
});

for (const [type, field, idKey, target, absent, addType] of [
    ["unfollow", "followedArtistIds", "artistId", 1, 7, "follow"],
    ["remove-support", "supportedReleaseIds", "trackId", 2, 8, "support"],
]) {
    test(`${type} removes only the requested known ID and preserves all other state`, () => {
        const state = freeze({
            ...emptyDiscoveryState(),
            genres: ["House"],
            followedArtistIds: [0, 1],
            skippedIds: [2, 3],
            supportedReleaseIds: [0, 2],
            discoveries: [{ trackId: 0, discoveredAt: at }],
            votes: { [challenges[0].id]: 0 },
            events: [
                event("follow-history", "follow"),
                event("skip-history", "skip", 2),
            ],
            concerts: [concert("kept")],
        });
        const updated = updateDiscovery(
            state,
            freeze({ type, [idKey]: target }),
        );
        assert.notEqual(updated, state);
        assert.deepEqual(updated, { ...state, [field]: [0] });
        for (const key of Object.keys(state).filter((key) => key !== field))
            assert.equal(updated[key], state[key]);
        assert.deepEqual(state[field], [0, target]);
        assert.equal(
            updateDiscovery(freeze(updated), { type, [idKey]: target }),
            updated,
        );
        for (const invalid of [
            undefined,
            ...badIds,
            ...(type === "unfollow" ? [8] : []),
        ]) {
            assert.equal(
                updateDiscovery(state, { type, [idKey]: invalid }),
                state,
            );
        }
        assert.equal(updateDiscovery(state, { type, [idKey]: absent }), state);
        const restored = updateDiscovery(updated, {
            type: addType,
            [idKey]: target,
        });
        assert.deepEqual(restored, state);
        assert.equal(
            updateDiscovery(restored, { type: addType, [idKey]: target }),
            restored,
        );
    });
}

test("reset-skips restarts the dismissed feed without clearing passport or other state", () => {
    const state = freeze({
        ...emptyDiscoveryState(),
        genres: ["House"],
        followedArtistIds: [0, 1],
        skippedIds: [2, 3],
        supportedReleaseIds: [0, 2],
        discoveries: [{ trackId: 0, discoveredAt: at }],
        votes: { [challenges[0].id]: 0 },
        events: [
            event("follow-history", "follow"),
            event("skip-history", "skip", 2),
        ],
        concerts: [concert("kept")],
    });
    const updated = updateDiscovery(state, freeze({ type: "reset-skips" }));
    assert.notEqual(updated, state);
    assert.deepEqual(updated, { ...state, skippedIds: [] });
    for (const key of Object.keys(state).filter((key) => key !== "skippedIds"))
        assert.equal(updated[key], state[key]);
    assert.deepEqual(state.skippedIds, [2, 3]);
    assert.equal(
        updateDiscovery(freeze(updated), { type: "reset-skips" }),
        updated,
    );
    const empty = freeze(emptyDiscoveryState());
    assert.equal(updateDiscovery(empty, { type: "reset-skips" }), empty);
    assert.deepEqual(
        ids(rank({ genres: state.genres, skippedIds: state.skippedIds })),
        [],
    );
    assert.deepEqual(
        ids(rank({ genres: updated.genres, skippedIds: updated.skippedIds })),
        [2],
    );
    assert.deepEqual(discoveryInsights(updated), discoveryInsights(state));
});

test("exactly one immutable vote per challenge, with candidate membership and independent challenges", () => {
    const [first, second] = challenges;
    const empty = freeze(emptyDiscoveryState());
    const voted = updateDiscovery(empty, {
        type: "vote",
        challengeId: first.id,
        trackId: first.trackIds[0],
    });
    assert.deepEqual(voted.votes, { [first.id]: first.trackIds[0] });
    assert.deepEqual(empty.votes, {});
    for (const trackId of first.trackIds)
        assert.equal(
            updateDiscovery(freeze(voted), {
                type: "vote",
                challengeId: first.id,
                trackId,
            }),
            voted,
        );
    const both = updateDiscovery(voted, {
        type: "vote",
        challengeId: second.id,
        trackId: second.trackIds[0],
    });
    assert.deepEqual(both.votes, {
        [first.id]: first.trackIds[0],
        [second.id]: second.trackIds[0],
    });
    for (const challengeId of ["unknown", "__proto__", null])
        assert.equal(
            updateDiscovery(empty, { type: "vote", challengeId, trackId: 0 }),
            empty,
        );
    for (const trackId of [2, ...badIds])
        assert.equal(
            updateDiscovery(empty, {
                type: "vote",
                challengeId: first.id,
                trackId,
            }),
            empty,
        );
    assert.deepEqual(voted.events, []);
});

test("event actions validate and copy payloads, deduplicate IDs and do not implicitly update preferences", () => {
    const state = freeze(emptyDiscoveryState());
    const input = event("follow-one", "follow", 1);
    const updated = updateDiscovery(state, { type: "event", event: input });
    assert.deepEqual(updated.events, [input]);
    assert.notEqual(updated.events[0], input);
    input.type = "skip";
    assert.equal(updated.events[0].type, "follow");
    assert.equal(
        updateDiscovery(freeze(updated), {
            type: "event",
            event: event("follow-one", "share", 2),
        }),
        updated,
    );
    assert.deepEqual(updated.followedArtistIds, []);
    assert.deepEqual(updated.skippedIds, []);
    assert.deepEqual(updated.discoveries, []);
    assert.deepEqual(updated.votes, {});
    for (const invalid of [
        null,
        {},
        event("bad", "unknown"),
        event("private", "save", "blob:local"),
        { ...event("bad-date"), at: "bad" },
    ]) {
        assert.equal(
            updateDiscovery(updated, { type: "event", event: invalid }),
            updated,
        );
    }
});

test("reducer event history stays at 1000 without mutating the previous snapshot", () => {
    let state = emptyDiscoveryState();
    for (let i = 0; i < 1000; i++)
        state = updateDiscovery(state, {
            type: "event",
            event: event(`e${i}`),
        });
    const previous = freeze(state);
    const updated = updateDiscovery(previous, {
        type: "event",
        event: event("e1000"),
    });
    assert.equal(updated.events.length, 1000);
    assert.equal(updated.events[0].id, "e1");
    assert.equal(updated.events.at(-1).id, "e1000");
    assert.equal(previous.events[0].id, "e0");
    assert.equal(previous.events.at(-1).id, "e999");
});

test("concert actions upsert by ID, allow date-only/ISO dates, bound history and remove immutably", () => {
    const empty = freeze(emptyDiscoveryState());
    const action = freeze({ type: "concert", concert: concert("first") });
    const first = updateDiscovery(empty, action);
    assert.deepEqual(first.concerts, [concert("first")]);
    assert.deepEqual(empty.concerts, []);
    assert.equal(updateDiscovery(freeze(first), action), first);
    const edited = updateDiscovery(first, {
        type: "concert",
        concert: concert("first", { title: "Updated", date: at }),
    });
    assert.equal(edited.concerts.length, 1);
    assert.equal(edited.concerts[0].title, "Updated");
    assert.equal(first.concerts[0].title, concert("first").title);
    assert.equal(
        updateDiscovery(first, {
            type: "concert",
            concert: concert("bad", { date: "2026-02-30" }),
        }),
        first,
    );
    assert.equal(
        updateDiscovery(first, { type: "remove-concert", id: "missing" }),
        first,
    );
    assert.deepEqual(
        updateDiscovery(first, { type: "remove-concert", id: "first" })
            .concerts,
        [],
    );
    let many = first;
    for (let i = 0; i < 55; i++)
        many = updateDiscovery(many, {
            type: "concert",
            concert: concert(`c${i}`),
        });
    assert.equal(many.concerts.length, 50);
    assert.equal(many.concerts[0].id, "c5");
    assert.equal(many.concerts.at(-1).id, "c54");
});

test("clear resets the domain only, and unsupported or malformed actions are harmless", () => {
    const state = freeze(
        parseDiscoveryState({
            version: 1,
            genres: ["House"],
            events: [event("one")],
            concerts: [concert("one")],
        }),
    );
    const cleared = updateDiscovery(state, { type: "clear" });
    assert.deepEqual(cleared, emptyDiscoveryState());
    assert.equal(state.events.length, 1);
    for (const action of [
        null,
        undefined,
        {},
        { type: "private-track", trackId: "review:secret" },
    ])
        assert.equal(updateDiscovery(state, action), state);
});

// Insights are bounded local telemetry, never global popularity or inferred receipts.
test("empty insights expose zero metrics for all public tracks, with no fabricated audience data", () => {
    const insights = discoveryInsights(emptyDiscoveryState());
    assert.deepEqual(
        insights.map((item) => item.trackId),
        discoveryCatalog.map((item) => item.track.id),
    );
    for (const insight of insights) {
        assert.deepEqual(insight, {
            trackId: insight.trackId,
            starts: 0,
            completions: 0,
            saves: 0,
            shares: 0,
            fullSongClicks: 0,
            follows: 0,
            skips: 0,
            votes: 0,
            completionRate: 0,
        });
    }
});

test("insights aggregate every event type per track with a fractional completion rate", () => {
    const events = [];
    for (const [type, count] of Object.entries({
        hook_start: 4,
        hook_complete: 3,
        save: 2,
        share: 1,
        full_song: 2,
        follow: 3,
        skip: 2,
        vote: 1,
    })) {
        for (let i = 0; i < count; i++)
            events.push(event(`${type}-${i}`, type));
    }
    events.push(
        event("other-start", "hook_start", 1),
        event("other-share", "share", 1),
    );
    const state = freeze(parseDiscoveryState({ version: 1, events }));
    const before = JSON.stringify(state);
    const insights = discoveryInsights(state);
    assert.deepEqual(insights[0], {
        trackId: 0,
        starts: 4,
        completions: 3,
        saves: 2,
        shares: 1,
        fullSongClicks: 2,
        follows: 3,
        skips: 2,
        votes: 1,
        completionRate: 0.75,
    });
    assert.equal(insights[1].starts, 1);
    assert.equal(insights[1].shares, 1);
    assert.equal(insights[1].saves, 0);
    assert.equal(insights[2].starts, 0);
    assert.equal(JSON.stringify(state), before);
    assert.deepEqual(discoveryInsights(state), insights);
});

test("completion rates clamp to one, and orphan completions do not invent hook starts", () => {
    const state = parseDiscoveryState({
        version: 1,
        events: [
            event("start", "hook_start"),
            event("complete-1", "hook_complete"),
            event("complete-2", "hook_complete"),
            event("orphan", "hook_complete", 1),
        ],
    });
    const insights = discoveryInsights(state);
    assert.equal(insights[0].completionRate, 1);
    assert.equal(insights[0].completions, 2);
    assert.equal(insights[1].completionRate, 0);
    assert.equal(insights[1].starts, 0);
    assert.equal(insights[1].completions, 1);
    assert.ok(
        insights.every(
            (item) => item.completionRate >= 0 && item.completionRate <= 1,
        ),
    );
});

test("insights revalidate IDs/types, deduplicate events and aggregate only the latest 1000", () => {
    const events = Array.from({ length: 1200 }, (_, i) =>
        event(`e${i}`, "save", i < 200 ? 1 : 0),
    );
    const state = {
        ...emptyDiscoveryState(),
        events: [
            ...events,
            events[0],
            event("private", "save", "review:secret"),
            event("bad", "made-up"),
        ],
    };
    const insights = discoveryInsights(state);
    assert.equal(insights[0].saves, 1000);
    assert.equal(insights[1].saves, 0);
    assert.equal(
        insights.reduce((total, item) => total + item.saves, 0),
        1000,
    );
    assert.equal(insights.length, 9);
});

test("receipts, preferences, votes and support state never masquerade as recorded engagement", () => {
    const state = parseDiscoveryState({
        version: 1,
        genres: ["House"],
        followedArtistIds: [0],
        skippedIds: [0],
        supportedReleaseIds: [0],
        discoveries: [{ trackId: 0, discoveredAt: at }],
        votes: { [challenges[0].id]: 0 },
    });
    assert.deepEqual(
        discoveryInsights(state),
        discoveryInsights(emptyDiscoveryState()),
    );
    const local = updateDiscovery(state, {
        type: "event",
        event: event("local-save"),
    });
    assert.equal(discoveryInsights(local)[0].saves, 1);
    assert.equal(discoveryInsights(emptyDiscoveryState())[0].saves, 0);
});
