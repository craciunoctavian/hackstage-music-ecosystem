"use client";

import Link from "next/link";
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    ArrowUpRight,
    ChevronDown,
    ChevronRight,
    Guitar,
    Moon,
    Zap,
    ArrowRight,
    AudioLines,
    Bookmark,
    Check,
    Compass,
    Headphones,
    Heart,
    Info,
    ListMusic,
    Radio,
    Search,
    Share2,
    SlidersHorizontal,
    Sparkles,
    Stamp,
    UserCheck,
    UserPlus,
    Vote,
    Waves,
    X,
    BarChart3,
} from "lucide-react";
import { artists, byline } from "@/lib/music";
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
    type DiscoveryMatch,
} from "@/lib/discovery";
import { observeDiscoveryHook } from "@/lib/discovery-telemetry";
import { useAccount } from "./account";
import { useDiscoveryHook, useHubActions, useLikes, usePlaying } from "./hub-context";
import { useDiscoveryState } from "./discovery-state";
import { DiscoveryChallenges } from "./discovery-challenges";
import { DiscoveryInsights } from "./discovery-insights";
import { DiscoveryDeck } from "./discovery-deck";
import { DatasetDiscovery } from "./dataset-discovery";
import { useSearchParams } from "next/navigation";
import { HardDrive } from "lucide-react";
import { FanPassport } from "./fan-passport";
import { Avatar, Cover, PlayIcon } from "./tracks";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";

type Tab = "discover" | "saved" | "passport" | "challenges" | "feedback";
type Mode = "for-you" | "emerging" | "previews";
type Selection = { id: number; reason: string };

const moodChips = [
    { label: "Night drive", icon: Moon, value: moodPresets[0] },
    { label: "Focus", icon: Headphones, value: moodPresets[1] },
    { label: "Acoustic", icon: Guitar, value: moodPresets[2] },
    { label: "Dance", icon: Zap, value: moodPresets[3] },
];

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
    const params = useSearchParams();
    if (loading) return <DiscoveryLoading />;
    if (params.get("dataset") === "local")
        return <DatasetDiscovery key={account?.id ?? "guest"} />;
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
    const [localAvailable, setLocalAvailable] = useState(false);
    const [forward, setForward] = useState<number[]>([]);
    const observer = useRef<(() => void) | null>(null);
    const observedTrack = useRef<number | null>(null);
    const shareBusy = useRef(false);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        const frame = requestAnimationFrame(() => {
            setLocalAvailable(window.location.hostname === "localhost");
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
        if (!notice) return;
        const timer = setTimeout(() => setNotice(""), 3200);
        return () => clearTimeout(timer);
    }, [notice]);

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

    const getMix = useCallback((skippedIds: number[]) =>
        state ? rankDiscovery({
            genres: state.genres,
            events: state.events,
            query,
            savedIds: likes.filter((id): id is number => typeof id === "number"),
            skippedIds,
            followedArtistIds: state.followedArtistIds,
            mode,
        }).filter(({ song }) => !community || song.community === community) : [],
        [state, query, likes, mode, community],
    );
    const ranked = useMemo(() => getMix(state?.skippedIds ?? []), [getMix, state]);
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
    // Revisit a queue jump in the same order when navigating back and forward.
    const upcoming = available.filter(item => item.song !== song).sort((a, b) => {
        const position = (item: DiscoveryMatch) => {
            const index = forward.indexOf(Number(item.song.track.id));
            return index < 0 ? forward.length : index;
        };
        return position(a) - position(b);
    });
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
        pin(item);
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

    function next(dismiss = false, direction: 1 | -1 = 1, pick?: DiscoveryMatch) {
        if (!song || !state) return;
        const id = Number(song.track.id);
        const previous = visited.at(-1);
        cancelPreview();
        let match: DiscoveryMatch | undefined = pick ?? upcoming[0];
        if (direction === -1 && previous !== undefined) {
            match = {
                song: discoveryCatalog.find(item => item.track.id === previous)!,
                reason: "Back to your previous discovery.",
            };
            setVisited(visited.slice(0, -1));
            setForward([id, ...forward]);
        } else {
            if (dismiss) {
                match = getMix([...state.skippedIds, id]).find(item =>
                    !visited.includes(Number(item.song.track.id)));
                action({ type: "skip", trackId: id });
                event(id, "skip");
                setNotice("We’ll recommend fewer tracks like this.");
            }
            setVisited([...visited, id]);
            setForward(forward.filter(value => value !== match?.song.track.id));
        }
        setExhausted(!match);
        setSelection(match ? { id: Number(match.song.track.id), reason: match.reason } : null);
        if (match && (audible || pick)) preview(match.song);
    }

    function resetFeed(resetSkips = false) {
        cancelPreview();
        if (resetSkips) action({ type: "reset-skips" });
        setVisited([]);
        setForward([]);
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

    if (!state) return <DiscoveryLoading />;

    return (
        <div className="fd-root">
            <div className="fd-page-heading">
                <h1>Fan <span>Discovery</span></h1>
                {tab === "discover" && (
                    <form className="fd-mood-search" onSubmit={(e) => {
                        e.preventDefault();
                        search(draftQuery);
                    }}>
                        <Sparkles size={17} />
                        <input
                            aria-label="Describe a mood or search a song or artist"
                            maxLength={200}
                            value={draftQuery}
                            onChange={(e) => setDraftQuery(e.target.value)}
                            placeholder="Search by mood, song or artist"
                        />
                        {(draftQuery || query) && (
                            <button type="button" aria-label="Clear mood search" onClick={() => search("")}>
                                <X size={16} />
                            </button>
                        )}
                        <button type="submit" aria-label="Find my sound"><Search size={17} /></button>
                    </form>
                )}
                <button className="fd-tune" onClick={() => {
                    cancelPreview();
                    setTasteOpen(true);
                }} aria-label="Tune your musical taste">
                    <SlidersHorizontal size={16} /> Tune taste
                    {state.genres.length > 0 && <span>{state.genres.length}</span>}
                </button>
            </div>

            <div className="fd-tabs" role="group" aria-label="Fan discovery sections">
                {tabs.map(({ id, label, icon: Icon }) => (
                    <button key={id} aria-current={tab === id ? "page" : undefined}
                        onClick={() => changeTab(id)}>
                        <Icon size={17} />
                        {label}
                        {id === "saved" && saved.length > 0 && <small>{saved.length}</small>}
                        {id === "passport" && state.discoveries.length > 0 && <small>{state.discoveries.length}</small>}
                    </button>
                ))}
                {localAvailable && <Link href="/discover?dataset=local" prefetch={false}>
                    <HardDrive size={16} /> Local dataset
                </Link>}
                <Link href="/explore">Explore catalog <ArrowUpRight size={15} /></Link>
            </div>
            {storageError && <p role="alert" className="fd-error">{storageError}</p>}
            <div className="fd-status" role="status">{notice}</div>

            {tab === "discover" && (
                <>
                    <div className="fd-filters">
                        <div className="fd-mood-presets" role="group" aria-label="Mood shortcuts">
                            <button aria-pressed={!query} onClick={() => search("")}>
                                <Waves size={16} /> All moods
                            </button>
                            {moodChips.map(({ label, icon: Icon, value }) => (
                                <button key={value} aria-pressed={query === value}
                                    onClick={() => search(query === value ? "" : value)}>
                                    <Icon size={15} />{label}
                                </button>
                            ))}
                        </div>
                        <label className="fd-mode">
                            <Radio size={16} />
                            <select aria-label="Discovery mode" value={mode}
                                onChange={e => chooseMode(e.target.value as Mode)}>
                                <option value="for-you">For you</option>
                                <option value="emerging">Early finds</option>
                                <option value="previews">Preview room</option>
                            </select>
                            <ChevronDown size={15} />
                        </label>
                    </div>
                    {mode === "previews" && (
                        <div className="fd-preview-note">
                            <select aria-label="Preview community" value={community}
                                onChange={e => {
                                    resetFeed();
                                    setCommunity(e.target.value);
                                }}>
                                <option value="">All demo communities</option>
                                {communities.map(name => <option key={name}>{name}</option>)}
                            </select>
                            Public demos grouped by community. No exclusive releases.
                        </div>
                    )}
                    {mode === "emerging" && (
                        <p className="fd-mode-note">Early finds are editorial picks from the demo catalog.</p>
                    )}
                    {song && activeMatch ? (
                        <div className="fd-feed-layout">
                            <DiscoveryDeck
                                song={song}
                                upcoming={upcoming.map(match => match.song)}
                                position={visited.length}
                                onPrevious={() => next(false, -1)}
                                onNext={() => next()}
                                onPick={item => next(false, 1, upcoming.find(match => match.song === item))}
                                onReset={() => resetFeed()}
                                onPreview={() => { pin(song); preview(song); }}
                                onSave={() => saveSong(song)}
                                onDismiss={() => next(true)}
                                onFull={() => fullSong(song)}
                                queueFooter={
                                    <button className="fd-why" onClick={() => setAboutOpen(true)}>
                                        <Info size={15} /> Why this track? <ChevronRight size={15} />
                                    </button>
                                }
                                analysisLink={<Link href={`/music-dna?track=${song.track.id}`}>Full analysis <ArrowUpRight size={15} /></Link>}
                                extraActions={<>
                                    <button title="Add to playlist" aria-label={`Add ${song.track.title} to a playlist`}
                                        onClick={() => open({ kind: "add", track: song.track })}>
                                        <ListMusic size={19} /><span>Playlist</span>
                                    </button>
                                    <button title="Share" aria-label={`Share ${song.track.title}`} onClick={() => void share(song)}>
                                        <Share2 size={18} /><span>Share</span>
                                    </button>
                                </>}
                            >
                                <h2>Behind the track</h2>
                                <div className="fd-artist-row">
                                    {song.track.credits.map(artistId => {
                                        const artist = artists[artistId];
                                        const followed = state.followedArtistIds.includes(artistId);
                                        return (
                                            <div className="fd-artist" key={artistId}>
                                                <button className="fd-artist-profile" onClick={() => open({ kind: "artist", id: artistId })}
                                                    aria-label={`View ${artist.name}`}>
                                                    <Avatar id={artistId} />
                                                    <span><b>{artist.name}</b><small>{artist.role}</small></span>
                                                </button>
                                                <button className="fd-follow" aria-pressed={followed}
                                                    aria-label={`${followed ? "Unfollow" : "Follow"} ${artist.name}`}
                                                    onClick={() => follow(song, artistId)}>
                                                    {followed ? <UserCheck size={15} /> : <UserPlus size={15} />}
                                                    {followed ? "Following" : "Follow"}
                                                </button>
                                            </div>
                                        );
                                    })}
                                </div>
                            </DiscoveryDeck>
                            <button className="fd-challenge-teaser" onClick={() => changeTab("challenges")}>
                                <span><Vote size={18} /> Discovery challenges <ArrowRight size={16} /></span>
                                Compare hooks and vote for your favorite.
                                <small>{Object.keys(state.votes).length} of {challenges.length} completed</small>
                            </button>
                        </div>
                    ) : (
                        <div className="fd-empty">
                            <Headphones size={36} />
                            <h2>{exhausted ? "You reached the end of this mix." : "No matching hooks"}</h2>
                            <p>{exhausted ? "Replay the selection or try another mood." : "Try another mood, check your genre filters or revisit your saved songs."}</p>
                            <div>
                                {exhausted && <Button onClick={() => resetFeed()}>Replay mix</Button>}
                                <Button variant="outline" onClick={() => {
                                    chooseMode("for-you");
                                    setQuery("");
                                    setDraftQuery("");
                                    action({ type: "set-genres", genres: [] });
                                }}>Clear filters</Button>
                                {state.skippedIds.length > 0 && <Button variant="outline" onClick={() => resetFeed(true)}>Restore dismissed</Button>}
                                <Button onClick={() => changeTab("saved")}>Saved tracks <ArrowRight size={16} /></Button>
                            </div>
                        </div>
                    )}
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
                    Music DNA analyzes the public recordings to select short
                    highlights and compare tracks. Genres and moods are editorial.
                    Recommendations use local listening history and preferences. “Early finds” and community previews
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
                        Only show tracks in the genres you select. Choose All genres to remove this filter.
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
                                    resetFeed();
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
                        <Button onClick={() => {
                            setTasteOpen(false);
                            changeTab("discover");
                        }}>
                            Find my next sound
                            <ArrowRight size={16} />
                        </Button>
                    </div>
                </Modal>
            )}
            {aboutOpen && (
                <Modal
                    title="Why this track?"
                    close={() => setAboutOpen(false)}
                >
                    <div className="space-y-4 text-sm text-muted-foreground">
                        <p className="text-primary-light">{activeMatch?.reason}</p>
                        {song && <p>{song.description}</p>}
                        <p>
                            Music DNA compares tempo, rhythm, loudness and frequency balance.
                            Saves and completed hooks favor similar sounds. Dismissals move
                            them down. We also mix in different artists.
                        </p>
                        <p>
                            The preview finder looks for sustained energy, repeated sections
                            and changes in rhythm, then starts near a strong attack.
                            The highlight may differ from the chorus.
                        </p>
                        <p>Genre and mood tags come from the demo catalog. Your listening history stays in this browser.</p>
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
