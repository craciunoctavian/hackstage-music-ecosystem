"use client";

import Link from "next/link";
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type PointerEvent,
} from "react";
import {
    ArrowDown,
    ArrowRight,
    ArrowUp,
    AudioLines,
    Bookmark,
    Check,
    Compass,
    Headphones,
    Heart,
    Info,
    ListMusic,
    Music2,
    Radio,
    Search,
    Share2,
    ShieldCheck,
    SlidersHorizontal,
    Sparkles,
    Stamp,
    UserCheck,
    UserPlus,
    Vote,
    Waves,
    X,
    BarChart3,
    RotateCcw,
} from "lucide-react";
import { artists, byline, clock } from "@/lib/music";
import {
    challenges,
    communities,
    discoveryCatalog,
    moodPresets,
    rankDiscovery,
    recordDiscovery,
    tasteOptions,
    updateDiscovery,
    type DiscoveryAction,
    type DiscoveryEvent,
    type DiscoverySong,
} from "@/lib/discovery";
import { observeDiscoveryHook } from "@/lib/discovery-telemetry";
import { useAccount } from "./account";
import { useDiscoveryHook, useHubActions, useLikes, usePlaying } from "./hub-context";
import { useDiscoveryState } from "./discovery-state";
import { DiscoveryChallenges } from "./discovery-challenges";
import { DiscoveryInsights } from "./discovery-insights";
import { FanPassport } from "./fan-passport";
import { Avatar, Cover, PlayIcon } from "./tracks";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";

type Tab = "discover" | "saved" | "passport" | "challenges" | "feedback";
type Mode = "for-you" | "emerging" | "previews";
type Selection = { id: number; reason: string };

const tabs = [
    { id: "discover", label: "Hook feed", icon: Compass },
    { id: "saved", label: "Saved", icon: Bookmark },
    { id: "passport", label: "Fan Passport", icon: Stamp },
    { id: "challenges", label: "Challenges", icon: Vote },
    { id: "feedback", label: "Feedback", icon: BarChart3 },
] as const;

function DiscoveryLoading() {
    return (
        <div className="fd-loading" role="status">
            <AudioLines size={30} />
            <p>Getting your next discovery ready…</p>
        </div>
    );
}

export function FanDiscovery() {
    const { account, loading } = useAccount();
    if (loading) return <DiscoveryLoading />;
    return (
        <DiscoverySession
            key={account?.id ?? "guest"}
            accountId={account?.id}
        />
    );
}

function DiscoverySession({ accountId }: { accountId?: string }) {
    const { state, change, storageError } = useDiscoveryState(accountId);
    const { audio, playHook, stopHook, playFullSong, togglePlayback, like, open } = useHubActions();
    const playing = usePlaying();
    const hook = useDiscoveryHook();
    const likes = useLikes();
    const [tab, setTab] = useState<Tab>("discover");
    const [mode, setMode] = useState<Mode>("for-you");
    const [draftQuery, setDraftQuery] = useState("");
    const [query, setQuery] = useState("");
    const [community, setCommunity] = useState("");
    const [selection, setSelection] = useState<Selection | null>(null);
    const [visited, setVisited] = useState<number[]>([]);
    const [exhausted, setExhausted] = useState(false);
    const [tasteOpen, setTasteOpen] = useState(false);
    const [aboutOpen, setAboutOpen] = useState(false);
    const [notice, setNotice] = useState("");
    const [shareFallback, setShareFallback] = useState("");
    const [hookProgress, setHookProgress] = useState(0);
    const observer = useRef<(() => void) | null>(null);
    const observedTrack = useRef<number | null>(null);
    const shareBusy = useRef(false);
    const pointer = useRef<{ x: number; y: number } | null>(null);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        const frame = requestAnimationFrame(() => {
            const value = new URLSearchParams(window.location.search).get(
                "track",
            );
            const shared = discoveryCatalog.find(
                (song) => String(song.track.id) === value,
            );
            if (shared)
                setSelection({
                    id: Number(shared.track.id),
                    reason: "A sound shared with you. Press play to discover it.",
                });
        });
        return () => {
            mounted.current = false;
            cancelAnimationFrame(frame);
            observer.current?.();
            stopHook();
        };
    }, [stopHook]);

    useEffect(() => {
        if (
            observedTrack.current === null ||
            hook?.trackId === observedTrack.current
        )
            return;
        observer.current?.();
        observedTrack.current = null;
    }, [hook]);

    useEffect(() => {
        const el = audio.current;
        if (!el) return;
        const update = () =>
            setHookProgress(
                hook
                    ? Math.min(
                          1,
                          Math.max(
                              0,
                              (el.currentTime - hook.start) /
                                  (hook.end - hook.start),
                          ),
                      )
                    : 0,
            );
        el.addEventListener("timeupdate", update);
        el.addEventListener("loadedmetadata", update);
        const frame = requestAnimationFrame(update);
        return () => {
            cancelAnimationFrame(frame);
            el.removeEventListener("timeupdate", update);
            el.removeEventListener("loadedmetadata", update);
        };
    }, [audio, hook]);

    const event = useCallback(
        (trackId: number, type: DiscoveryEvent["type"]) => {
            const at = new Date().toISOString();
            change((old) =>
                updateDiscovery(old, {
                    type: "event",
                    event: { id: crypto.randomUUID(), trackId, type, at },
                }),
            );
        },
        [change],
    );

    const ranked = useMemo(
        () =>
            state
                ? rankDiscovery({
                      genres: state.genres,
                      query,
                      savedIds: likes.filter(
                          (id): id is number => typeof id === "number",
                      ),
                      skippedIds: state.skippedIds,
                      followedArtistIds: state.followedArtistIds,
                      mode,
                  }).filter(
                      ({ song }) => !community || song.community === community,
                  )
                : [],
        [state, query, likes, mode, community],
    );
    const available = ranked.filter(
        ({ song }) => !visited.includes(Number(song.track.id)),
    );
    const activeMatch = selection
        ? {
              song: discoveryCatalog.find(
                  (song) => song.track.id === selection.id,
              )!,
              reason: selection.reason,
          }
        : exhausted
          ? null
          : (available[0] ?? null);
    const song = activeMatch?.song;
    const active = !!song && hook?.trackId === song.track.id;
    const audible = active && playing;
    const saved = discoveryCatalog.filter((item) =>
        likes.includes(item.track.id),
    );

    function action(next: DiscoveryAction) {
        change((old) => updateDiscovery(old, next));
    }

    function cancelPreview() {
        observer.current?.();
        observer.current = null;
        observedTrack.current = null;
        stopHook();
    }

    function preview(item: DiscoverySong) {
        const el = audio.current;
        if (!el) return;
        if (hook?.trackId === item.track.id && el.currentTime < hook.end) {
            togglePlayback();
            return;
        }
        observer.current?.();
        observedTrack.current = Number(item.track.id);
        observer.current = observeDiscoveryHook(el, {
            src: item.track.src,
            start: item.hook.start,
            duration: item.hook.duration,
            onStart: () => {
                if (!mounted.current) return;
                change((old) =>
                    recordDiscovery(
                        old,
                        Number(item.track.id),
                        new Date().toISOString(),
                    ),
                );
                event(Number(item.track.id), "hook_start");
            },
            onComplete: () => {
                if (mounted.current)
                    event(Number(item.track.id), "hook_complete");
            },
        });
        playHook(item.track, item.hook.start, item.hook.duration);
    }

    function pin(item: DiscoverySong) {
        if (tab === "discover")
            setSelection({
                id: Number(item.track.id),
                reason: activeMatch?.reason ?? "Keep exploring your sound.",
            });
    }

    function saveSong(item: DiscoverySong) {
        pin(item);
        const wasSaved = likes.includes(item.track.id);
        like(item.track);
        if (!wasSaved) event(Number(item.track.id), "save");
        setNotice(
            wasSaved
                ? `Removed ${item.track.title} from saved tracks.`
                : `${item.track.title} saved to your library.`,
        );
    }

    function follow(item: DiscoverySong, artistId: number) {
        if (!state) return;
        pin(item);
        const followed = state.followedArtistIds.includes(artistId);
        action({ type: followed ? "unfollow" : "follow", artistId });
        if (!followed) event(Number(item.track.id), "follow");
        setNotice(
            followed
                ? `Unfollowed ${artists[artistId].name}.`
                : `You’re now following ${artists[artistId].name} in this browser.`,
        );
    }

    function fullSong(item: DiscoverySong) {
        observer.current?.();
        observedTrack.current = null;
        playFullSong(item.track);
        event(Number(item.track.id), "full_song");
        setNotice(`Playing the full song: ${item.track.title}.`);
    }

    async function share(item: DiscoverySong) {
        if (shareBusy.current) return;
        pin(item);
        shareBusy.current = true;
        const url = new URL("/discover", window.location.origin);
        url.searchParams.set("track", String(item.track.id));
        const nativeShare = typeof navigator.share === "function";
        try {
            if (nativeShare) {
                await navigator.share({
                    title: `${item.track.title} · ${byline(item.track)}`,
                    text: "Found a sound I think you’ll love on Hackstage.",
                    url: url.href,
                });
            } else if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(url.href);
            } else throw new Error("Clipboard unavailable");
            if (mounted.current) {
                event(Number(item.track.id), "share");
                setNotice(
                    nativeShare
                        ? "Share action completed."
                        : "Discovery link copied. Send a little good music.",
                );
            }
        } catch (cause) {
            if (
                mounted.current &&
                !(cause instanceof Error && cause.name === "AbortError")
            )
                setShareFallback(url.href);
        } finally {
            shareBusy.current = false;
        }
    }

    function next(dismiss = false, direction: 1 | -1 = 1) {
        if (!song) return;
        const id = Number(song.track.id);
        const continuePlaying = audible;
        cancelPreview();
        if (dismiss) {
            action({ type: "skip", trackId: id });
            event(id, "skip");
            setNotice(
                "Less like this. We’ll use the musical traits to tune your feed.",
            );
        }
        const nextVisited =
            direction === 1 ? [...visited, id] : visited.slice(0, -1);
        const previousId = visited.at(-1);
        const nextMatch =
            direction === -1 && previousId !== undefined
                ? {
                      song: discoveryCatalog.find(
                          (item) => item.track.id === previousId,
                      )!,
                      reason: "Back to your previous discovery.",
                  }
                : ranked.find(
                      (item) =>
                          item.song.track.id !== id &&
                          !nextVisited.includes(Number(item.song.track.id)),
                  );
        setVisited(nextVisited);
        setExhausted(!nextMatch);
        setSelection(
            nextMatch
                ? {
                      id: Number(nextMatch.song.track.id),
                      reason: nextMatch.reason,
                  }
                : null,
        );
        if (nextMatch && continuePlaying) preview(nextMatch.song);
    }

    function resetFeed(resetSkips = false) {
        cancelPreview();
        if (resetSkips) action({ type: "reset-skips" });
        setVisited([]);
        setSelection(null);
        setExhausted(false);
    }

    function chooseMode(value: Mode) {
        resetFeed();
        setMode(value);
        setCommunity("");
    }

    function search(value: string) {
        resetFeed();
        setDraftQuery(value);
        setQuery(value.trim());
    }

    function changeTab(value: Tab) {
        cancelPreview();
        setTab(value);
        setNotice("");
    }

    function endSwipe(e: PointerEvent<HTMLDivElement>) {
        if (!pointer.current) return;
        const dx = e.clientX - pointer.current.x;
        const dy = e.clientY - pointer.current.y;
        pointer.current = null;
        if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            if (dx < 0) next();
            else if (visited.length) next(false, -1);
        }
    }

    if (!state) return <DiscoveryLoading />;

    return (
        <div className="fd-root">
            <div className="fd-page-heading">
                <div>
                    <p className="fd-kicker">
                        <AudioLines size={15} /> RECOMMENDED FOR YOU
                    </p>
                    <h1>
                        Fan <span>Discovery</span>
                    </h1>
                    <p>
                        Hear short hooks by mood. For artists and full tracks,{" "}
                        <Link className="text-primary-light hover:underline" href="/explore">
                            explore the catalog
                        </Link>.
                    </p>
                </div>
                <button
                    className="fd-passport-shortcut"
                    onClick={() => changeTab("passport")}
                >
                    <Stamp size={21} />
                    <span>
                        <b>Your fan passport</b>
                        <small>
                            {state.discoveries.length} discoveries collected
                        </small>
                    </span>
                    <ArrowRight size={17} />
                </button>
            </div>

            <div className="fd-tabs" aria-label="Fan discovery sections">
                {tabs.map(({ id, label, icon: Icon }) => (
                    <button
                        key={id}
                        aria-current={tab === id ? "page" : undefined}
                        onClick={() => changeTab(id)}
                    >
                        <Icon size={17} />
                        {label}
                        {id === "saved" && saved.length > 0 && (
                            <small>{saved.length}</small>
                        )}
                    </button>
                ))}
            </div>
            {storageError && (
                <p role="alert" className="fd-error">
                    {storageError}
                </p>
            )}
            <div className="fd-status" role="status" aria-live="polite">
                {notice}
            </div>

            {tab === "discover" && (
                <>
                    <form
                        className="fd-mood-search"
                        onSubmit={(e) => {
                            e.preventDefault();
                            search(draftQuery);
                        }}
                    >
                        <Sparkles size={20} />
                        <label className="sr-only" htmlFor="discovery-mood">
                            Describe a mood or search a song or artist
                        </label>
                        <input
                            id="discovery-mood"
                            maxLength={200}
                            value={draftQuery}
                            onChange={(e) => setDraftQuery(e.target.value)}
                            placeholder="Songs that sound like driving alone at night…"
                        />
                        {(draftQuery || query) && (
                            <button
                                type="button"
                                aria-label="Clear mood search"
                                onClick={() => search("")}
                            >
                                <X size={17} />
                            </button>
                        )}
                        <Button type="submit">
                            <Search size={16} />
                            <span>Find my sound</span>
                        </Button>
                    </form>
                    <div className="fd-mood-presets">
                        <span>Set the scene</span>
                        {moodPresets.map((mood) => (
                            <button
                                key={mood}
                                aria-pressed={query === mood}
                                onClick={() => search(mood)}
                            >
                                {mood}
                            </button>
                        ))}
                    </div>
                    <div className="fd-feed-layout">
                        <div className="fd-feed-main">
                            <div className="fd-feed-tools">
                                <div
                                    className="fd-modes"
                                    aria-label="Discovery mode"
                                >
                                    <button
                                        aria-pressed={mode === "for-you"}
                                        onClick={() => chooseMode("for-you")}
                                    >
                                        <Waves size={15} />
                                        For you
                                    </button>
                                    <button
                                        aria-pressed={mode === "emerging"}
                                        onClick={() => chooseMode("emerging")}
                                    >
                                        Early finds
                                    </button>
                                    <button
                                        aria-pressed={mode === "previews"}
                                        onClick={() => chooseMode("previews")}
                                    >
                                        Preview room
                                    </button>
                                </div>
                                <button
                                    className="fd-tune"
                                    onClick={() => {
                                        cancelPreview();
                                        setTasteOpen(true);
                                    }}
                                    aria-label="Tune your musical taste"
                                >
                                    <SlidersHorizontal size={16} />
                                    <span>Tune your taste</span>
                                </button>
                            </div>
                            {mode === "previews" && (
                                <div className="fd-preview-note">
                                    <Radio size={19} />
                                    <div>
                                        <b>Inside the preview room</b>
                                        <p>
                                            Try community-tagged public demos.
                                            Artist-approved unreleased audio and
                                            member-only access aren’t live yet.
                                        </p>
                                        <label
                                            className="sr-only"
                                            htmlFor="discovery-community"
                                        >
                                            Preview community
                                        </label>
                                        <select
                                            id="discovery-community"
                                            value={community}
                                            onChange={(e) => {
                                                resetFeed();
                                                setCommunity(e.target.value);
                                            }}
                                        >
                                            <option value="">
                                                All demo communities
                                            </option>
                                            {communities.map((name) => (
                                                <option key={name}>
                                                    {name}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            )}
                            {mode === "emerging" && (
                                <p className="fd-mode-note">
                                    Discover before the hype. “Early find” is a
                                    demo curation label, not a verified audience
                                    or release-date claim.
                                </p>
                            )}

                            {song && activeMatch ? (
                                <>
                                    <div className="fd-card-row">
                                        <article
                                            className="fd-song-card"
                                            aria-label={`Discover ${song.track.title}`}
                                        >
                                            <div
                                                className="fd-artwork"
                                                onPointerDown={(e) => {
                                                    if (
                                                        !(
                                                            e.target as HTMLElement
                                                        ).closest("button")
                                                    )
                                                        pointer.current = {
                                                            x: e.clientX,
                                                            y: e.clientY,
                                                        };
                                                }}
                                                onPointerUp={endSwipe}
                                                onPointerCancel={() => {
                                                    pointer.current = null;
                                                }}
                                                tabIndex={0}
                                                role="group"
                                                aria-label="Song artwork. Use left and right arrow keys to browse tracks."
                                                onKeyDown={(e) => {
                                                    if (
                                                        e.target !==
                                                        e.currentTarget
                                                    )
                                                        return;
                                                    if (
                                                        e.key ===
                                                            "ArrowRight" ||
                                                        e.key === "ArrowDown"
                                                    ) {
                                                        e.preventDefault();
                                                        next();
                                                    }
                                                    if (
                                                        (e.key ===
                                                            "ArrowLeft" ||
                                                            e.key ===
                                                                "ArrowUp") &&
                                                        visited.length
                                                    ) {
                                                        e.preventDefault();
                                                        next(false, -1);
                                                    }
                                                }}
                                            >
                                                <Cover track={song.track} />
                                                <div className="fd-artwork-shade" />
                                                <div className="fd-card-badges">
                                                    <span>
                                                        <Headphones size={13} />
                                                        {song.hook.duration}s
                                                        HOOK
                                                    </span>
                                                    {song.emerging && (
                                                        <span className="fd-early">
                                                            <Sparkles
                                                                size={12}
                                                            />
                                                            EARLY FIND
                                                        </span>
                                                    )}
                                                </div>
                                                <button
                                                    className="fd-big-play"
                                                    aria-label={`${audible ? "Pause" : "Play"} ${song.hook.duration}-second hook from ${song.track.title}`}
                                                    onClick={() => {
                                                        pin(song);
                                                        preview(song);
                                                    }}
                                                >
                                                    <PlayIcon
                                                        active={audible}
                                                        size={29}
                                                    />
                                                </button>
                                                <div
                                                    className="fd-card-copy"
                                                    aria-live="polite"
                                                >
                                                    <div className="fd-card-tags">
                                                        <span>
                                                            {song.genre}
                                                        </span>
                                                        <span>
                                                            {song.moods[0]}
                                                        </span>
                                                    </div>
                                                    <h2>{song.track.title}</h2>
                                                    <p>{byline(song.track)}</p>
                                                    <div className="fd-hook-position">
                                                        <AudioLines size={15} />
                                                        <span>
                                                            {active
                                                                ? `${clock(hookProgress * song.hook.duration)} / `
                                                                : ""}
                                                            {song.hook.duration}
                                                            s hook ·{" "}
                                                            {clock(
                                                                song.hook.start,
                                                            )}
                                                            –
                                                            {clock(
                                                                song.hook
                                                                    .start +
                                                                    song.hook
                                                                        .duration,
                                                            )}
                                                        </span>
                                                        <span>
                                                            {song.track.bpm} BPM
                                                        </span>
                                                    </div>
                                                    <div
                                                        className="fd-hook-meter"
                                                        role="progressbar"
                                                        aria-label="Hook playback progress"
                                                        aria-valuenow={Math.round(
                                                            active
                                                                ? hookProgress *
                                                                      100
                                                                : 0,
                                                        )}
                                                        aria-valuemin={0}
                                                        aria-valuemax={100}
                                                    >
                                                        <span
                                                            style={{
                                                                width: `${active ? hookProgress * 100 : 0}%`,
                                                            }}
                                                        />
                                                    </div>
                                                </div>
                                            </div>
                                            <div className="fd-match">
                                                <Sparkles size={16} />
                                                <span>
                                                    {activeMatch.reason}
                                                </span>
                                                <button
                                                    aria-label="How discovery matching works"
                                                    onClick={() =>
                                                        setAboutOpen(true)
                                                    }
                                                >
                                                    <Info size={16} />
                                                </button>
                                            </div>
                                        </article>
                                        <div className="fd-rail">
                                            <button
                                                className={
                                                    likes.includes(
                                                        song.track.id,
                                                    )
                                                        ? "fd-rail-active"
                                                        : ""
                                                }
                                                aria-pressed={likes.includes(
                                                    song.track.id,
                                                )}
                                                aria-label={`${likes.includes(song.track.id) ? "Unsave" : "Save"} ${song.track.title}`}
                                                onClick={() => saveSong(song)}
                                            >
                                                <span>
                                                    <Heart
                                                        size={23}
                                                        fill={
                                                            likes.includes(
                                                                song.track.id,
                                                            )
                                                                ? "currentColor"
                                                                : "none"
                                                        }
                                                    />
                                                </span>
                                                <small>
                                                    {likes.includes(
                                                        song.track.id,
                                                    )
                                                        ? "Saved"
                                                        : "Save"}
                                                </small>
                                            </button>
                                            <button
                                                aria-label={`Share ${song.track.title}`}
                                                onClick={() => void share(song)}
                                            >
                                                <span>
                                                    <Share2 size={22} />
                                                </span>
                                                <small>Share</small>
                                            </button>
                                            <button
                                                aria-label={`Add ${song.track.title} to a playlist`}
                                                onClick={() =>
                                                    open({
                                                        kind: "add",
                                                        track: song.track,
                                                    })
                                                }
                                            >
                                                <span>
                                                    <ListMusic size={23} />
                                                </span>
                                                <small>Playlist</small>
                                            </button>
                                            <button
                                                aria-label={`Recommend less like ${song.track.title}`}
                                                onClick={() => next(true)}
                                            >
                                                <span>
                                                    <X size={24} />
                                                </span>
                                                <small>Not for me</small>
                                            </button>
                                        </div>
                                    </div>
                                    <div className="fd-track-detail">
                                        <div>
                                            <b>
                                                A little more of this feeling?
                                            </b>
                                            <p>
                                                {song.description.replace(
                                                    "Synthetic public demo: ",
                                                    "",
                                                )}
                                            </p>
                                        </div>
                                        <Button onClick={() => fullSong(song)}>
                                            <Music2 size={17} />
                                            Listen to full song
                                            <ArrowRight size={16} />
                                        </Button>
                                    </div>
                                    <div className="fd-artist-row">
                                        {song.track.credits.map((artistId) => {
                                            const followed =
                                                state.followedArtistIds.includes(
                                                    artistId,
                                                );
                                            return (
                                                <div
                                                    className="fd-artist"
                                                    key={artistId}
                                                >
                                                    <button
                                                        className="fd-artist-profile"
                                                        onClick={() =>
                                                            open({
                                                                kind: "artist",
                                                                id: artistId,
                                                            })
                                                        }
                                                        aria-label={`View ${artists[artistId].name}`}
                                                    >
                                                        <Avatar id={artistId} />
                                                        <span>
                                                            <b>
                                                                {
                                                                    artists[
                                                                        artistId
                                                                    ].name
                                                                }
                                                            </b>
                                                            <small>
                                                                {
                                                                    artists[
                                                                        artistId
                                                                    ].role
                                                                }
                                                            </small>
                                                        </span>
                                                    </button>
                                                    <button
                                                        className="fd-follow"
                                                        aria-pressed={followed}
                                                        onClick={() =>
                                                            follow(
                                                                song,
                                                                artistId,
                                                            )
                                                        }
                                                    >
                                                        {followed ? (
                                                            <UserCheck
                                                                size={15}
                                                            />
                                                        ) : (
                                                            <UserPlus
                                                                size={15}
                                                            />
                                                        )}
                                                        {followed
                                                            ? "Following"
                                                            : "Follow"}
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <div className="fd-browse-controls">
                                        <span>
                                            Swipe artwork to find your next
                                            sound
                                        </span>
                                        <div>
                                            <button
                                                aria-label="Previous discovery"
                                                disabled={!visited.length}
                                                onClick={() => next(false, -1)}
                                            >
                                                <ArrowUp size={17} />
                                            </button>
                                            <button
                                                aria-label="Next discovery"
                                                onClick={() => next()}
                                            >
                                                <ArrowDown size={17} />
                                            </button>
                                        </div>
                                    </div>
                                </>
                            ) : (
                                <div className="fd-empty">
                                    <Headphones size={38} />
                                    <h2>
                                        {query
                                            ? "A different kind of feeling?"
                                            : "You’ve heard this little corner of music."}
                                    </h2>
                                    <p>
                                        {query
                                            ? "No more matching demos in this selection. Try a scene above, a genre, an artist name, or a different community."
                                            : "Revisit your saved finds, change your taste, or bring dismissed tracks back into the mix."}
                                    </p>
                                    <div>
                                        <Button
                                            variant="outline"
                                            onClick={() => {
                                                search("");
                                                setCommunity("");
                                                resetFeed(true);
                                            }}
                                        >
                                            <RotateCcw size={16} />
                                            Refresh the mix
                                        </Button>
                                        <Button
                                            onClick={() => changeTab("saved")}
                                        >
                                            Your saved sounds
                                            <ArrowRight size={16} />
                                        </Button>
                                    </div>
                                </div>
                            )}
                        </div>
                        <div className="fd-sidebar">
                            <div className="fd-compass">
                                <div className="fd-side-heading">
                                    <span className="fd-icon-orbit">
                                        <Waves size={20} />
                                    </span>
                                    <span>YOUR LISTENING COMPASS</span>
                                </div>
                                <h2>
                                    Good music.
                                    <br />
                                    Your kind of good.
                                </h2>
                                <p>
                                    No popularity contest. Your saves, skips,
                                    moods, and musical taste shape what comes
                                    next.
                                </p>
                                <div className="fd-taste-summary">
                                    {state.genres.length ? (
                                        state.genres.map((genre) => (
                                            <span key={genre}>{genre}</span>
                                        ))
                                    ) : (
                                        <span className="fd-open-ears">
                                            Open ears. All genres welcome.
                                        </span>
                                    )}
                                </div>
                                <button
                                    className="fd-text-link"
                                    onClick={() => {
                                        cancelPreview();
                                        setTasteOpen(true);
                                    }}
                                >
                                    Make it more you <ArrowRight size={15} />
                                </button>
                            </div>
                            {song && (
                                <div className="fd-sonic">
                                    <div className="fd-side-heading">
                                        <AudioLines size={17} />
                                        <span>THE SHAPE OF THIS SOUND</span>
                                    </div>
                                    {[
                                        ["Energy", song.features.energy],
                                        ["Warmth", song.features.warmth],
                                        ["Groove", song.features.danceability],
                                    ].map(([label, value]) => (
                                        <div
                                            className="fd-sonic-row"
                                            key={label}
                                        >
                                            <span>{label}</span>
                                            <div
                                                aria-label={`${label}: ${Math.round(Number(value) * 100)} out of 100`}
                                            >
                                                <i
                                                    style={{
                                                        width: `${Number(value) * 100}%`,
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    ))}
                                    <p>
                                        Curated demo traits, not live audio
                                        analysis.
                                    </p>
                                </div>
                            )}
                            <button
                                className="fd-challenge-teaser"
                                onClick={() => changeTab("challenges")}
                            >
                                <div>
                                    <Vote size={21} />
                                    <span>YOUR EARS. YOUR CALL.</span>
                                </div>
                                <h3>
                                    Which track stays
                                    <br />
                                    on repeat?
                                </h3>
                                <p>
                                    Compare hooks. Pick your favorite.
                                    <br />
                                    Try a discovery challenge.
                                </p>
                                <span className="fd-text-link">
                                    Cast your local vote{" "}
                                    <ArrowRight size={15} />
                                </span>
                                <small>
                                    {Object.keys(state.votes).length} /{" "}
                                    {challenges.length} sample challenges
                                    completed
                                </small>
                            </button>
                            <div className="fd-local-note">
                                <ShieldCheck size={17} />
                                <p>
                                    Just your music, in this browser.
                                    <br />
                                    No listening data sent to an AI service.
                                </p>
                            </div>
                        </div>
                    </div>
                </>
            )}

            {tab === "saved" && (
                <section className="fd-saved-section">
                    <div className="fd-section-heading">
                        <div>
                            <p className="fd-kicker">THE ONES THAT STAYED</p>
                            <h2>Your saved sounds</h2>
                            <p>
                                Same hearts, same library. Pick up where a hook
                                left you.
                            </p>
                        </div>
                        <Button
                            variant="outline"
                            onClick={() => changeTab("discover")}
                        >
                            <Compass size={16} />
                            Keep discovering
                        </Button>
                    </div>
                    {saved.length ? (
                        <div className="fd-saved-grid">
                            {saved.map((item) => (
                                <article
                                    className="fd-saved-card"
                                    key={item.track.id}
                                >
                                    <button
                                        className="fd-saved-art"
                                        aria-label={`Preview ${item.track.title}`}
                                        onClick={() => preview(item)}
                                    >
                                        <Cover track={item.track} />
                                        <span>
                                            <PlayIcon
                                                active={
                                                    hook?.trackId ===
                                                        item.track.id && playing
                                                }
                                                size={23}
                                            />
                                        </span>
                                    </button>
                                    <h3>{item.track.title}</h3>
                                    <p>{byline(item.track)}</p>
                                    <div>
                                        <button
                                            className="fd-text-link"
                                            onClick={() => fullSong(item)}
                                        >
                                            Full song <ArrowRight size={14} />
                                        </button>
                                        <button
                                            className="control"
                                            aria-label={`Share ${item.track.title}`}
                                            onClick={() => void share(item)}
                                        >
                                            <Share2 size={17} />
                                        </button>
                                        <button
                                            className="control"
                                            aria-label={`Unsave ${item.track.title}`}
                                            onClick={() => saveSong(item)}
                                        >
                                            <Heart
                                                size={18}
                                                fill="currentColor"
                                            />
                                        </button>
                                    </div>
                                </article>
                            ))}
                        </div>
                    ) : (
                        <div className="fd-empty">
                            <Bookmark size={34} />
                            <h3>Your next favorite belongs here.</h3>
                            <p>
                                Tap a heart in the discovery feed to save a
                                sound to your library.
                            </p>
                            <Button onClick={() => changeTab("discover")}>
                                Find a first favorite
                            </Button>
                        </div>
                    )}
                </section>
            )}
            {tab === "passport" && (
                <FanPassport
                    state={state}
                    onAction={action}
                    onListen={fullSong}
                />
            )}
            {tab === "challenges" && (
                <DiscoveryChallenges
                    state={state}
                    onPreview={preview}
                    activeTrackId={
                        typeof hook?.trackId === "number" ? hook.trackId : null
                    }
                    playing={playing}
                    onVote={(challengeId, trackId) => {
                        const challenge = challenges.find(
                            (item) => item.id === challengeId,
                        );
                        if (
                            !challenge ||
                            Object.hasOwn(state.votes, challengeId) ||
                            !challenge.trackIds.includes(trackId) ||
                            !challenge.trackIds.every((id) =>
                                state.events.some(
                                    (item) =>
                                        item.trackId === id &&
                                        item.type === "hook_start",
                                ),
                            )
                        )
                            return;
                        action({ type: "vote", challengeId, trackId });
                        event(trackId, "vote");
                        setNotice(
                            "Your local vote is locked in. Thanks for listening.",
                        );
                    }}
                />
            )}
            {tab === "feedback" && <DiscoveryInsights state={state} />}

            <details className="fd-prototype-notes">
                <summary>
                    <Info size={14} />
                    About this prototype & your data
                </summary>
                <p>
                    Nine synthetic public tracks and fictional artist profiles.
                    Hooks and musical traits are curated; mood matching is a
                    local, deterministic recommendation system, not a trained AI
                    audio model. “Early finds” and community previews
                    demonstrate the experience, not real exclusivity, global
                    discovery ranks, or artist release approvals.
                </p>
                <p>
                    Passport entries, follows, votes, and the latest 1,000
                    feedback events stay in this browser, separated by signed-in
                    account or guest. Saves use the existing browser-local
                    library. Records are editable local data, not verified
                    proof. Export before clearing browser data. Concerts and
                    supported releases are self-reported; payments, merchandise,
                    ticketing, gated unreleased audio, and artist/label
                    reporting are not connected. Local previews, private uploads and
                    shared mixes stay out of this feed.
                </p>
            </details>

            {tasteOpen && (
                <Modal
                    title="Tune your taste"
                    close={() => setTasteOpen(false)}
                >
                    <p className="mb-5 text-sm text-muted-foreground">
                        Choose the sounds you come back to. These guide your mix
                        without hiding everything else.
                    </p>
                    <div className="fd-taste-options">
                        {tasteOptions.map((genre) => (
                            <button
                                key={genre}
                                aria-pressed={state.genres.includes(genre)}
                                onClick={() => {
                                    const genres = state.genres.includes(genre)
                                        ? state.genres.filter(
                                              (value) => value !== genre,
                                          )
                                        : [...state.genres, genre];
                                    action({ type: "set-genres", genres });
                                    setSelection(null);
                                    setVisited([]);
                                    setExhausted(false);
                                }}
                            >
                                {genre}
                                {state.genres.includes(genre) && (
                                    <Check size={15} />
                                )}
                            </button>
                        ))}
                    </div>
                    <div className="mt-6 flex justify-between gap-3">
                        <Button
                            variant="ghost"
                            onClick={() => {
                                action({ type: "set-genres", genres: [] });
                                resetFeed();
                            }}
                        >
                            All genres
                        </Button>
                        <Button onClick={() => setTasteOpen(false)}>
                            Find my next sound
                            <ArrowRight size={16} />
                        </Button>
                    </div>
                </Modal>
            )}
            {aboutOpen && (
                <Modal
                    title="Signals, not charts"
                    close={() => setAboutOpen(false)}
                >
                    <div className="space-y-4 text-sm text-muted-foreground">
                        <p>
                            We match scene words and genres against curated
                            musical tags. Your saved songs and skips add
                            positive and negative musical-feature signals.
                            Following an artist adds a taste signal, while a
                            diversity pass makes room for other artists.
                        </p>
                        <p>
                            No popularity, follower counts, or paid placements
                            are used in this prototype. The short hooks are
                            editorial selections, not AI-generated highlights.
                        </p>
                        <p className="rounded-xl bg-primary/10 p-4 text-primary-light">
                            A small catalog. An honest starting point. A
                            music-first way to find what feels like you.
                        </p>
                    </div>
                </Modal>
            )}
            {shareFallback && (
                <Modal
                    title="Share this discovery"
                    close={() => setShareFallback("")}
                >
                    <p className="mb-4 text-sm text-muted-foreground">
                        Sharing isn’t available in this browser. Copy this
                        public demo link manually.
                    </p>
                    <label className="sr-only" htmlFor="discovery-share-link">
                        Public discovery link
                    </label>
                    <input
                        className="field text-sm"
                        id="discovery-share-link"
                        value={shareFallback}
                        readOnly
                        onFocus={(e) => e.currentTarget.select()}
                    />
                    <p className="mt-3 text-xs text-muted-foreground">
                        No share event is counted for opening this fallback.
                    </p>
                </Modal>
            )}
        </div>
    );
}
