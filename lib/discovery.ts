import { artists, tracks, type Track } from "./music";

export type DiscoverySong = {
    track: Track;
    genre: string;
    moods: string[];
    description: string;
    community: string;
    hook: { start: number; duration: number };
    features: {
        energy: number;
        warmth: number;
        danceability: number;
        acousticness: number;
    };
    emerging: boolean;
    preview: boolean;
};

// Editorial metadata for synthetic public demos, never uploads or review/library tracks.
// `emerging` is a demo curation badge; `preview` showcases an already-public asset.
export const discoveryCatalog: DiscoverySong[] = [
    {
        track: tracks[0],
        genre: "Electronica",
        moods: ["nocturnal", "reflective", "driving"],
        description:
            "Synthetic public demo: glassy pulses for a reflective night drive.",
        community: "Night Shift",
        hook: { start: 32, duration: 24 },
        features: {
            energy: 0.64,
            warmth: 0.4,
            danceability: 0.68,
            acousticness: 0.12,
        },
        emerging: false,
        preview: true,
    },
    {
        track: tracks[1],
        genre: "R&B",
        moods: ["late-night", "warm", "reflective"],
        description:
            "Synthetic public demo: warm low-end and an unhurried late-night groove.",
        community: "Low Light",
        hook: { start: 41, duration: 22 },
        features: {
            energy: 0.35,
            warmth: 0.84,
            danceability: 0.55,
            acousticness: 0.3,
        },
        emerging: true,
        preview: false,
    },
    {
        track: tracks[2],
        genre: "House",
        moods: ["uplifting", "dance", "energetic"],
        description:
            "Synthetic public demo: bright layers over a buoyant dancefloor pulse.",
        community: "Dancefloor Lab",
        hook: { start: 48, duration: 30 },
        features: {
            energy: 0.89,
            warmth: 0.58,
            danceability: 0.96,
            acousticness: 0.06,
        },
        emerging: false,
        preview: true,
    },
    {
        track: tracks[3],
        genre: "Synthwave",
        moods: ["driving", "nocturnal", "energetic"],
        description:
            "Synthetic public demo: retro synths and forward motion after dark.",
        community: "Night Shift",
        hook: { start: 28, duration: 25 },
        features: {
            energy: 0.84,
            warmth: 0.35,
            danceability: 0.82,
            acousticness: 0.04,
        },
        emerging: true,
        preview: false,
    },
    {
        track: tracks[4],
        genre: "Ambient",
        moods: ["calm", "focus", "spacious", "acoustic"],
        description:
            "Synthetic public demo: spacious, softly textured tones for quiet focus.",
        community: "Quiet Spaces",
        hook: { start: 36, duration: 20 },
        features: {
            energy: 0.15,
            warmth: 0.62,
            danceability: 0.15,
            acousticness: 0.78,
        },
        emerging: true,
        preview: false,
    },
    {
        track: tracks[5],
        genre: "Alt-pop",
        moods: ["melancholic", "intimate", "reflective", "acoustic"],
        description:
            "Synthetic public demo: intimate pop textures with a wistful edge.",
        community: "Bedroom Pop",
        hook: { start: 52, duration: 23 },
        features: {
            energy: 0.32,
            warmth: 0.67,
            danceability: 0.35,
            acousticness: 0.55,
        },
        emerging: false,
        preview: true,
    },
    {
        track: tracks[6],
        genre: "Electronica",
        moods: ["focus", "nocturnal", "hypnotic"],
        description:
            "Synthetic public demo: a restrained, repeating electronic pattern.",
        community: "Night Shift",
        hook: { start: 44, duration: 18 },
        features: {
            energy: 0.6,
            warmth: 0.32,
            danceability: 0.65,
            acousticness: 0.15,
        },
        emerging: false,
        preview: false,
    },
    {
        track: tracks[7],
        genre: "Soul",
        moods: ["warm", "intimate", "calm", "acoustic"],
        description:
            "Synthetic public demo: a warm, close-up soul groove with organic textures.",
        community: "Low Light",
        hook: { start: 38, duration: 21 },
        features: {
            energy: 0.3,
            warmth: 0.96,
            danceability: 0.42,
            acousticness: 0.82,
        },
        emerging: true,
        preview: false,
    },
    {
        track: tracks[8],
        genre: "Indie pop",
        moods: ["uplifting", "warm", "hopeful", "acoustic"],
        description:
            "Synthetic public demo: hopeful indie-pop color and a sunny rhythmic lift.",
        community: "Bedroom Pop",
        hook: { start: 45, duration: 15 },
        features: {
            energy: 0.68,
            warmth: 0.86,
            danceability: 0.7,
            acousticness: 0.72,
        },
        emerging: true,
        preview: false,
    },
];

export const moodPresets: string[] = [
    "driving alone at night",
    "quiet focus",
    "warm acoustic comfort",
    "uplifting dance energy",
];
export const tasteOptions: string[] = [
    ...new Set(discoveryCatalog.map((song) => song.genre)),
];
export const communities: string[] = [
    ...new Set(discoveryCatalog.map((song) => song.community)),
];
export const challenges: {
    id: string;
    title: string;
    description: string;
    trackIds: number[];
}[] = [
    {
        id: "night-drive",
        title: "Soundtrack the night drive",
        description:
            "Choose one synthetic public demo for the journey home. One local vote per challenge.",
        trackIds: [0, 3, 6],
    },
    {
        id: "warm-discovery",
        title: "Find a warmer frequency",
        description:
            "Choose one warm-textured public demo. These are local demo votes, not global standings.",
        trackIds: [1, 7, 8],
    },
];

const publicIds = new Set(discoveryCatalog.map((song) => song.track.id));
const publicArtistIds = new Set(
    discoveryCatalog.flatMap((song) => song.track.credits),
);
const featureNames = [
    "energy",
    "warmth",
    "danceability",
    "acousticness",
] as const;
const maxEvents = 1000;
const maxConcerts = 50;

function isTrackId(value: unknown): value is number {
    return (
        typeof value === "number" &&
        Number.isInteger(value) &&
        publicIds.has(value)
    );
}
function isArtistId(value: unknown): value is number {
    return (
        typeof value === "number" &&
        Number.isInteger(value) &&
        publicArtistIds.has(value)
    );
}
function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function normalize(text: string) {
    return text
        .toLowerCase()
        .replaceAll("ø", "o")
        .normalize("NFKD")
        .replace(/\p{M}/gu, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}
function hasPhrase(text: string, phrase: string) {
    return (" " + text + " ").includes(" " + normalize(phrase) + " ");
}
function knownGenres(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return [
        ...new Set(
            value.flatMap((item) => {
                if (typeof item !== "string") return [];
                const genre = tasteOptions.find(
                    (option) => normalize(option) === normalize(item),
                );
                return genre ? [genre] : [];
            }),
        ),
    ];
}
function knownIds(
    value: unknown,
    valid: (id: unknown) => id is number,
): number[] {
    return Array.isArray(value) ? [...new Set(value.filter(valid))] : [];
}

const moodSignals = [
    {
        label: "Night-drive / late-night mood tags",
        terms: [
            "driving",
            "drive",
            "road trip",
            "cruising",
            "night",
            "nocturnal",
            "midnight",
            "after dark",
            "nighttime",
        ],
        moods: ["driving", "nocturnal", "late-night"],
    },
    {
        label: "Calm / spacious mood tags",
        terms: [
            "calm",
            "relax",
            "relaxing",
            "relaxed",
            "chill",
            "peaceful",
            "unwind",
            "soft",
            "quiet",
            "spacious",
        ],
        moods: ["calm", "spacious"],
    },
    {
        label: "Focus / hypnotic mood tags",
        terms: [
            "focus",
            "focused",
            "study",
            "studying",
            "concentrate",
            "concentration",
            "work",
            "hypnotic",
        ],
        moods: ["focus", "hypnotic"],
    },
    {
        label: "Warm / intimate mood tags",
        terms: [
            "warm",
            "warmth",
            "cozy",
            "cosy",
            "comfort",
            "comforting",
            "intimate",
            "gentle",
        ],
        moods: ["warm", "intimate"],
    },
    {
        label: "Acoustic texture tag",
        terms: ["acoustic", "organic", "unplugged"],
        moods: ["acoustic"],
    },
    {
        label: "Uplifting / hopeful mood tags",
        terms: [
            "uplifting",
            "happy",
            "happier",
            "joyful",
            "hopeful",
            "sunny",
            "feel good",
            "cheerful",
        ],
        moods: ["uplifting", "hopeful"],
    },
    {
        label: "Energetic / dance mood tags",
        terms: [
            "energetic",
            "energy",
            "dance",
            "dancing",
            "dancefloor",
            "workout",
            "gym",
            "upbeat",
            "party",
        ],
        moods: ["energetic", "dance"],
    },
    {
        label: "Reflective / melancholic mood tags",
        terms: [
            "reflective",
            "reflection",
            "melancholic",
            "melancholy",
            "sad",
            "sadness",
            "wistful",
            "lonely",
            "heartbreak",
        ],
        moods: ["reflective", "melancholic"],
    },
];
const genreTerms: Record<string, string[]> = {
    Electronica: ["electronica", "electronic"],
    "R&B": ["r&b", "rnb", "rhythm and blues"],
    House: ["house"],
    Synthwave: ["synthwave", "synth wave", "retro synth"],
    Ambient: ["ambient"],
    "Alt-pop": ["alt pop", "alternative pop"],
    Soul: ["soul"],
    "Indie pop": ["indie pop", "indie"],
};

export type DiscoveryRankOptions = {
    genres: string[];
    query: string;
    savedIds: number[];
    skippedIds: number[];
    followedArtistIds: number[];
    mode: "for-you" | "emerging" | "previews";
};
export type DiscoveryMatch = { song: DiscoverySong; reason: string };

function similarity(a: DiscoverySong, b: DiscoverySong) {
    return (
        1 -
        featureNames.reduce(
            (distance, key) =>
                distance + Math.abs(a.features[key] - b.features[key]),
            0,
        ) /
            featureNames.length
    );
}
function averageSimilarity(song: DiscoverySong, references: DiscoverySong[]) {
    return references.length
        ? references.reduce(
              (total, reference) => total + similarity(song, reference),
              0,
          ) / references.length
        : 0;
}

/** Saved and skipped songs are reference signals, not recommendations. No popularity or randomness. */
export function rankDiscovery({
    genres,
    query,
    savedIds,
    skippedIds,
    followedArtistIds,
    mode,
}: DiscoveryRankOptions): DiscoveryMatch[] {
    if (
        typeof query !== "string" ||
        !["for-you", "emerging", "previews"].includes(mode)
    )
        return [];
    const selectedGenres = knownGenres(genres);
    if (Array.isArray(genres) && genres.length && !selectedGenres.length)
        return [];
    const saved = knownIds(savedIds, isTrackId);
    const skipped = knownIds(skippedIds, isTrackId);
    const followed = knownIds(followedArtistIds, isArtistId);
    // A skip takes precedence over a contradictory save.
    const positive = discoveryCatalog.filter(
        (song) =>
            saved.includes(song.track.id as number) &&
            !skipped.includes(song.track.id as number),
    );
    const negative = discoveryCatalog.filter((song) =>
        skipped.includes(song.track.id as number),
    );
    const needle = normalize(query);
    if (query.trim() && !needle) return [];
    const activeMoods = needle
        ? moodSignals.filter((signal) =>
              signal.terms.some((term) => hasPhrase(needle, term)),
          )
        : [];
    // A named title/artist is more specific than a mood word inside that name (e.g. Neon Drive).
    const namedTitles = needle
        ? discoveryCatalog.filter((song) => hasPhrase(needle, song.track.title))
        : [];
    const namedArtists = needle
        ? discoveryCatalog.filter((song) =>
              song.track.credits.some((id) =>
                  hasPhrase(needle, artists[id].name),
              ),
          )
        : [];
    const namedSongs = namedTitles.length ? namedTitles : namedArtists;
    const candidates = discoveryCatalog
        .flatMap((song) => {
            const id = song.track.id as number;
            if (saved.includes(id) || skipped.includes(id)) return [];
            if (namedSongs.length && !namedSongs.includes(song)) return [];
            if (selectedGenres.length && !selectedGenres.includes(song.genre))
                return [];
            if (
                (mode === "emerging" && !song.emerging) ||
                (mode === "previews" && !song.preview)
            )
                return [];
            const title = normalize(song.track.title);
            const names = song.track.credits.map((artistId) =>
                normalize(artists[artistId].name),
            );
            const titleMatch =
                !!needle &&
                (title.includes(needle) || hasPhrase(needle, title));
            const artistMatch =
                !!needle &&
                names.some(
                    (name) => name.includes(needle) || hasPhrase(needle, name),
                );
            const genreMatch =
                !!needle &&
                genreTerms[song.genre].some((term) => hasPhrase(needle, term));
            const communityMatch =
                !!needle && hasPhrase(needle, song.community);
            const moods = activeMoods.filter((signal) =>
                signal.moods.some((mood) => song.moods.includes(mood)),
            );
            if (
                needle &&
                !titleMatch &&
                !artistMatch &&
                !genreMatch &&
                !communityMatch &&
                !moods.length
            )
                return [];

            const reasons: string[] = [];
            let score = 0;
            if (titleMatch) {
                score += 8;
                reasons.push("Title matches your search");
            }
            if (artistMatch) {
                score += 7;
                reasons.push("Artist credit matches your search");
            }
            if (genreMatch || selectedGenres.includes(song.genre)) {
                score += 3;
                reasons.push(song.genre + " genre match");
            }
            if (communityMatch) {
                score += 3;
                reasons.push(song.community + " community match");
            }
            for (const mood of moods) {
                score += 2;
                reasons.push(mood.label);
            }
            if (
                song.track.credits.some((artistId) =>
                    followed.includes(artistId),
                )
            ) {
                score += 2.5;
                reasons.push("Credits an artist you follow");
            }
            const positiveSimilarity = averageSimilarity(song, positive);
            score +=
                4 * positiveSimilarity - 5 * averageSimilarity(song, negative);
            if (positiveSimilarity >= 0.7)
                reasons.push("Similar curated features to your saved demos");
            if (negative.length)
                reasons.push("Adjusted using skipped demos' curated features");
            if (mode === "emerging")
                reasons.push("Emerging demo curation badge");
            if (mode === "previews")
                reasons.push("Public demo showcase — already-public audio");
            if (!reasons.length)
                reasons.push(
                    "Curated public demo · " +
                        song.genre +
                        " · " +
                        song.moods[0],
                );
            return [{ song, score, reason: reasons.join(" · ") }];
        })
        .sort(
            (a, b) =>
                b.score - a.score ||
                Number(a.song.track.id) - Number(b.song.track.id),
        );

    // Round-robin primary artists within the matching pool, preserving signal order per artist.
    const result: DiscoveryMatch[] = [];
    const seenArtists = new Set<number>();
    while (candidates.length) {
        let index = candidates.findIndex(
            (candidate) => !seenArtists.has(candidate.song.track.credits[0]),
        );
        if (index < 0) {
            seenArtists.clear();
            index = 0;
        }
        const [{ song, reason }] = candidates.splice(index, 1);
        seenArtists.add(song.track.credits[0]);
        result.push({ song, reason });
    }
    return result;
}

export type DiscoveryEvent = {
    id: string;
    trackId: number;
    type:
        | "hook_start"
        | "hook_complete"
        | "save"
        | "share"
        | "full_song"
        | "follow"
        | "skip"
        | "vote";
    at: string;
};
export type DiscoveryConcert = {
    id: string;
    artist: string;
    title: string;
    date: string;
};
export type DiscoveryState = {
    version: 1;
    genres: string[];
    followedArtistIds: number[];
    skippedIds: number[];
    discoveries: { trackId: number; discoveredAt: string }[];
    votes: Record<string, number>;
    events: DiscoveryEvent[];
    concerts: DiscoveryConcert[];
    supportedReleaseIds: number[];
};
export type DiscoveryAction =
    | { type: "set-genres"; genres: string[] }
    | { type: "follow"; artistId: number }
    | { type: "unfollow"; artistId: number }
    | { type: "skip"; trackId: number }
    | { type: "reset-skips" }
    | { type: "vote"; challengeId: string; trackId: number }
    | { type: "event"; event: DiscoveryEvent }
    | { type: "concert"; concert: DiscoveryConcert }
    | { type: "remove-concert"; id: string }
    | { type: "support"; trackId: number }
    | { type: "remove-support"; trackId: number }
    | { type: "clear" };

export function emptyDiscoveryState(): DiscoveryState {
    return {
        version: 1,
        genres: [],
        followedArtistIds: [],
        skippedIds: [],
        discoveries: [],
        votes: {},
        events: [],
        concerts: [],
        supportedReleaseIds: [],
    };
}

function validId(value: unknown): value is string {
    return (
        typeof value === "string" &&
        /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$/.test(value)
    );
}
// Accept UTC ISO timestamps with optional millisecond precision; reject Date's calendar rollover.
function validTimestamp(value: unknown): value is string {
    if (typeof value !== "string") return false;
    const match =
        /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?Z$/.exec(value);
    if (!match || !Number.isFinite(Date.parse(value))) return false;
    return (
        new Date(value).toISOString() ===
        match[1] + "." + (match[2] ?? "").padEnd(3, "0") + "Z"
    );
}
function validDate(value: unknown): value is string {
    if (validTimestamp(value)) return true;
    return (
        typeof value === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(value) &&
        validTimestamp(value + "T00:00:00Z")
    );
}
function cleanText(value: unknown, limit: number): string | undefined {
    return typeof value === "string" &&
        value.trim().length > 0 &&
        value.length <= limit &&
        !/[\u0000-\u001f\u007f]/.test(value)
        ? value.trim()
        : undefined;
}
const eventTypes: DiscoveryEvent["type"][] = [
    "hook_start",
    "hook_complete",
    "save",
    "share",
    "full_song",
    "follow",
    "skip",
    "vote",
];
function readEvent(value: unknown): DiscoveryEvent | undefined {
    if (
        !isObject(value) ||
        !validId(value.id) ||
        !isTrackId(value.trackId) ||
        !eventTypes.includes(value.type as DiscoveryEvent["type"]) ||
        !validTimestamp(value.at)
    )
        return;
    return {
        id: value.id,
        trackId: value.trackId,
        type: value.type as DiscoveryEvent["type"],
        at: value.at,
    };
}
function readConcert(value: unknown): DiscoveryConcert | undefined {
    if (!isObject(value) || !validId(value.id) || !validDate(value.date))
        return;
    const artist = cleanText(value.artist, 120),
        title = cleanText(value.title, 160);
    if (artist && title)
        return { id: value.id, artist, title, date: value.date };
}

/** Input is an already-decoded JSON value. Unknown versions fail closed; extra fields are discarded. */
export function parseDiscoveryState(value: unknown): DiscoveryState {
    const state = emptyDiscoveryState();
    if (!isObject(value) || value.version !== 1) return state;
    state.genres = knownGenres(value.genres);
    state.followedArtistIds = knownIds(value.followedArtistIds, isArtistId);
    state.skippedIds = knownIds(value.skippedIds, isTrackId);
    state.supportedReleaseIds = knownIds(value.supportedReleaseIds, isTrackId);
    const discovered = new Set<number>();
    if (Array.isArray(value.discoveries))
        for (const receipt of value.discoveries) {
            if (
                !isObject(receipt) ||
                !isTrackId(receipt.trackId) ||
                !validTimestamp(receipt.discoveredAt) ||
                discovered.has(receipt.trackId)
            )
                continue;
            discovered.add(receipt.trackId);
            state.discoveries.push({
                trackId: receipt.trackId,
                discoveredAt: receipt.discoveredAt,
            });
        }
    if (isObject(value.votes))
        for (const challenge of challenges) {
            const trackId = value.votes[challenge.id];
            if (
                Object.hasOwn(value.votes, challenge.id) &&
                isTrackId(trackId) &&
                challenge.trackIds.includes(trackId)
            )
                state.votes[challenge.id] = trackId;
        }
    const eventIds = new Set<string>();
    if (Array.isArray(value.events))
        for (const item of value.events) {
            const event = readEvent(item);
            if (!event || eventIds.has(event.id)) continue;
            eventIds.add(event.id);
            state.events.push(event);
        }
    // First occurrence wins on duplicate IDs; retain the latest unique entries in insertion order.
    state.events = state.events.slice(-maxEvents);
    const concertIds = new Set<string>();
    if (Array.isArray(value.concerts))
        for (const item of value.concerts) {
            const concert = readConcert(item);
            if (!concert || concertIds.has(concert.id)) continue;
            concertIds.add(concert.id);
            state.concerts.push(concert);
        }
    state.concerts = state.concerts.slice(-maxConcerts);
    return state;
}

export function discoveryStorageKey(accountId?: string): string {
    // Separate namespaces even when an account is literally named "guest"; stringify preserves exact identity.
    return typeof accountId === "string" && accountId.trim()
        ? "hackstage:discovery:v1:account:" + JSON.stringify(accountId)
        : "hackstage:discovery:v1:guest";
}

export function recordDiscovery(
    state: DiscoveryState,
    trackId: number,
    nowISO: string,
): DiscoveryState {
    if (
        !isTrackId(trackId) ||
        !validTimestamp(nowISO) ||
        state.discoveries.some((receipt) => receipt.trackId === trackId)
    )
        return state;
    return {
        ...state,
        discoveries: [...state.discoveries, { trackId, discoveredAt: nowISO }],
    };
}

/** Follow/skip/support are add-only, with explicit reversal actions. Votes are immutable; telemetry is explicit via `event`. */
export function updateDiscovery(
    state: DiscoveryState,
    action: DiscoveryAction,
): DiscoveryState {
    if (!isObject(action)) return state;
    switch (action.type) {
        case "set-genres": {
            if (!Array.isArray(action.genres)) return state;
            const genres = knownGenres(action.genres);
            return genres.length === state.genres.length &&
                genres.every((genre, i) => genre === state.genres[i])
                ? state
                : { ...state, genres };
        }
        case "follow":
            return !isArtistId(action.artistId) ||
                state.followedArtistIds.includes(action.artistId)
                ? state
                : {
                      ...state,
                      followedArtistIds: [
                          ...state.followedArtistIds,
                          action.artistId,
                      ],
                  };
        case "unfollow":
            return !isArtistId(action.artistId) ||
                !state.followedArtistIds.includes(action.artistId)
                ? state
                : {
                      ...state,
                      followedArtistIds: state.followedArtistIds.filter(
                          (artistId) => artistId !== action.artistId,
                      ),
                  };
        case "skip":
            return !isTrackId(action.trackId) ||
                state.skippedIds.includes(action.trackId)
                ? state
                : {
                      ...state,
                      skippedIds: [...state.skippedIds, action.trackId],
                  };
        case "reset-skips":
            return state.skippedIds.length
                ? { ...state, skippedIds: [] }
                : state;
        case "support":
            return !isTrackId(action.trackId) ||
                state.supportedReleaseIds.includes(action.trackId)
                ? state
                : {
                      ...state,
                      supportedReleaseIds: [
                          ...state.supportedReleaseIds,
                          action.trackId,
                      ],
                  };
        case "remove-support":
            return !isTrackId(action.trackId) ||
                !state.supportedReleaseIds.includes(action.trackId)
                ? state
                : {
                      ...state,
                      supportedReleaseIds: state.supportedReleaseIds.filter(
                          (trackId) => trackId !== action.trackId,
                      ),
                  };
        case "vote": {
            const challenge = challenges.find(
                (item) => item.id === action.challengeId,
            );
            if (
                !challenge ||
                !isTrackId(action.trackId) ||
                !challenge.trackIds.includes(action.trackId) ||
                Object.hasOwn(state.votes, challenge.id)
            )
                return state;
            return {
                ...state,
                votes: { ...state.votes, [challenge.id]: action.trackId },
            };
        }
        case "event": {
            const event = readEvent(action.event);
            if (!event || state.events.some((item) => item.id === event.id))
                return state;
            return {
                ...state,
                events: [...state.events, event].slice(-maxEvents),
            };
        }
        case "concert": {
            const concert = readConcert(action.concert);
            if (!concert) return state;
            const old = state.concerts.find((item) => item.id === concert.id);
            if (
                old &&
                old.artist === concert.artist &&
                old.title === concert.title &&
                old.date === concert.date
            )
                return state;
            return {
                ...state,
                concerts: [
                    ...state.concerts.filter((item) => item.id !== concert.id),
                    concert,
                ].slice(-maxConcerts),
            };
        }
        case "remove-concert":
            return !state.concerts.some((concert) => concert.id === action.id)
                ? state
                : {
                      ...state,
                      concerts: state.concerts.filter(
                          (concert) => concert.id !== action.id,
                      ),
                  };
        case "clear":
            return emptyDiscoveryState();
        default:
            return state;
    }
}

export type DiscoveryInsight = {
    trackId: number;
    starts: number;
    completions: number;
    saves: number;
    shares: number;
    fullSongClicks: number;
    follows: number;
    skips: number;
    votes: number;
    completionRate: number;
};

/** Local event counts only, not audience size, global engagement, or verified listening sessions. */
export function discoveryInsights(state: DiscoveryState): DiscoveryInsight[] {
    const insights: DiscoveryInsight[] = discoveryCatalog.map((song) => ({
        trackId: song.track.id as number,
        starts: 0,
        completions: 0,
        saves: 0,
        shares: 0,
        fullSongClicks: 0,
        follows: 0,
        skips: 0,
        votes: 0,
        completionRate: 0,
    }));
    const fields = {
        hook_start: "starts",
        hook_complete: "completions",
        save: "saves",
        share: "shares",
        full_song: "fullSongClicks",
        follow: "follows",
        skip: "skips",
        vote: "votes",
    } as const;
    for (const event of parseDiscoveryState(state).events) {
        const insight = insights.find(
            (item) => item.trackId === event.trackId,
        )!;
        insight[fields[event.type]]++;
    }
    for (const insight of insights)
        insight.completionRate = insight.starts
            ? Math.min(1, insight.completions / insight.starts)
            : 0;
    return insights;
}
