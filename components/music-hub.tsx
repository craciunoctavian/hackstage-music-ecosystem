"use client";

import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from "react";
import {
    advance,
    catalogPreferences,
    initialPlaylists,
    shuffled,
    toggleTrack,
    tracks,
    type Playlist,
    type Track,
    type TrackId,
} from "@/lib/music";
import { AccountError, getUploads } from "@/lib/hub-client";
import { ReviewError } from "@/lib/review-client";
import { watchWorkspace } from "@/lib/workspace-poll";
import {
    switchReviewAudio,
    type ReviewPlaybackOptions,
} from "@/lib/review-playback";
import {
    createDiscoveryPlayback,
    discoveryHook,
    isPlayableDiscoveryTrack,
    type DiscoveryHook,
} from "@/lib/discovery-playback";
import { isDatasetTrack } from "@/lib/dataset-discovery";
import { useAccount } from "./account";
import {
    ActionsContext,
    CurrentTrackProvider,
    PlayingProvider,
    DiscoveryHookProvider,
    QueueProvider,
    RecentProvider,
    LibraryProvider,
    PlaylistsProvider,
    LikesProvider,
    type Panel,
} from "./hub-context";
import { DnaSession } from "./dna/session";
import { Navigation } from "./navigation";
import { Player } from "./player";
import { Panels } from "./panels";

// Event handlers read the latest committed queue and preferences without
// changing the identity of commands exposed to action-only consumers.
function useStableAction<Args extends unknown[]>(handler: (...args: Args) => void) {
    const latest = useRef(handler);
    useLayoutEffect(() => {
        latest.current = handler;
    }, [handler]);
    return useCallback((...args: Args) => latest.current(...args), []);
}

export function MusicHub({ children }: { children: ReactNode }) {
    const { account } = useAccount();
    const accountId = account?.id;
    const preferenceKey = accountId
        ? "hackstage-v1:" + accountId
        : "hackstage-v1";
    const audio = useRef<HTMLAudioElement>(null);
    const previews = useRef(new Set<string>());
    const [playing, setPlaying] = useState(false);
    const [current, setCurrent] = useState(tracks[0]);
    const currentTrack = useRef(tracks[0]);
    const pendingSource = useRef<(() => void) | null>(null);
    const discovery = useRef<ReturnType<typeof createDiscoveryPlayback> | null>(
        null,
    );
    const review = useRef<ReturnType<typeof switchReviewAudio> | null>(null);
    const autoAdvance = useRef(true);
    const [hook, setHook] = useState<DiscoveryHook | null>(null);
    const [library, setLibrary] = useState(tracks);
    const [libraryError, setLibraryError] = useState("");
    const [libraryLoading, setLibraryLoading] = useState(false);
    const libraryRequest = useRef<AbortController | null>(null);
    const [recent, setRecent] = useState(tracks.slice(1));
    const [queue, setQueue] = useState(tracks);
    const [order, setOrder] = useState(tracks);
    const [shuffle, setShuffle] = useState(false);
    const [repeat, setRepeat] = useState<"off" | "all" | "one">("off");
    const [panel, open] = useState<Panel | null>(
        account && !account.profile ? { kind: "account" } : null,
    );
    const [likes, setLikes] = useState<TrackId[]>([]);
    const [playlists, setPlaylists] = useState(initialPlaylists);
    const [error, setError] = useState("");

    // Attenuation belongs to a playback session, never the user's volume selection.
    const output = useRef({ volume: 0.75, gain: 1 });
    const setOutput = useCallback((volume: number, muted: boolean) => {
        output.current.volume = volume;
        if (!audio.current) return;
        audio.current.volume = volume * output.current.gain;
        audio.current.muted = muted;
    }, []);

    const cancelSource = useCallback(() => {
        pendingSource.current?.();
        pendingSource.current = null;
        review.current = null;
        discovery.current?.cancel();
        output.current.gain = 1;
        if (audio.current) audio.current.volume = output.current.volume;
        setHook(null);
    }, []);

    const discoveryPlayback = useCallback(() => {
        if (!audio.current) return null;
        if (!discovery.current)
            discovery.current = createDiscoveryPlayback(
                audio.current,
                setError,
            );
        return discovery.current;
    }, []);

    const playHook = useCallback(
        (track: Track, start: number, duration: number) => {
            if (!audio.current || !discoveryHook(track, start, duration))
                return;
            cancelSource();
            autoAdvance.current = false;
            currentTrack.current = track;
            setCurrent(track);
            setQueue([track]);
            setOrder([track]);
            setError("");
            const playback = discoveryPlayback()!;
            setHook(playback.playHook(track, start, duration));
            pendingSource.current = playback.cancel;
        },
        [cancelSource, discoveryPlayback],
    );

    const stopHook = useCallback(() => {
        if (!discovery.current?.stopHook()) return;
        pendingSource.current = null;
        setHook(null);
    }, []);

    const closeDataset = useCallback(() => {
        if (!isDatasetTrack(currentTrack.current)) return;
        cancelSource();
        autoAdvance.current = true;
        setQueue(tracks);
        setOrder(tracks);
        if (audio.current) {
            audio.current.pause();
            audio.current.src = tracks[0].src;
            audio.current.load();
        }
        currentTrack.current = tracks[0];
        setCurrent(tracks[0]);
        setPlaying(false);
    }, [cancelSource]);

    const playFullSong = useCallback(
        (track: Track) => {
            if (!audio.current || !isPlayableDiscoveryTrack(track)) return;
            cancelSource();
            autoAdvance.current = true;
            currentTrack.current = track;
            setCurrent(track);
            setQueue([track]);
            setOrder([track]);
            setError("");
            const playback = discoveryPlayback()!;
            playback.playFullSong(track);
            pendingSource.current = playback.cancel;
        },
        [cancelSource, discoveryPlayback],
    );

    useEffect(() => {
        const frame = requestAnimationFrame(() => {
            setLikes(old => old.filter(id => typeof id !== "string" || !id.startsWith("/__dna/audio/")));
            try {
                const saved = localStorage.getItem(preferenceKey);
                if (saved) {
                    const parsed = JSON.parse(saved);
                    const data = catalogPreferences(
                        parsed?.likes,
                        parsed?.playlists,
                        !!accountId,
                    );
                    setLikes(data.likes);
                    setPlaylists(data.playlists);
                }
            } catch {
                setError("Could not read saved music preferences.");
            }
        });
        return () => cancelAnimationFrame(frame);
    }, [accountId, preferenceKey]);

    const clearPrivateLibrary = useCallback(() => {
        const retained = (items: Track[]) =>
            items.filter((track) => !track.src.startsWith("/api/audio/"));
        setLibrary(retained);
        setRecent(retained);
        setQueue((old) => {
            const next = retained(old);
            return next.length ? next : tracks;
        });
        setOrder((old) => {
            const next = retained(old);
            return next.length ? next : tracks;
        });
        if (currentTrack.current.src.startsWith("/api/audio/")) {
            cancelSource();
            autoAdvance.current = true;
            setQueue(tracks);
            setOrder(tracks);
            if (audio.current) {
                audio.current.pause();
                audio.current.src = tracks[0].src;
                audio.current.load();
            }
            currentTrack.current = tracks[0];
            setCurrent(tracks[0]);
            setPlaying(false);
        }
    }, [cancelSource]);

    const reloadLibrary = useCallback(async () => {
        if (!accountId || libraryRequest.current) return;
        const task = new AbortController();
        libraryRequest.current = task;
        setLibraryLoading(true);
        try {
            const uploads = await getUploads(accountId, task.signal);
            if (task.signal.aborted || libraryRequest.current !== task) return;
            setLibrary((old) => [
                ...uploads.filter(
                    (track) => !old.some((item) => item.id === track.id),
                ),
                ...old,
            ]);
            setLibraryError("");
        } catch (cause) {
            if (task.signal.aborted || libraryRequest.current !== task) return;
            if (
                cause instanceof AccountError &&
                [401, 403, 404].includes(cause.status)
            ) {
                clearPrivateLibrary();
                setLibraryError(
                    "Private track access is unavailable. Retry to recheck access or sign in again.",
                );
            } else {
                setLibraryError(
                    "Couldn’t load your private tracks. Try again shortly.",
                );
            }
        } finally {
            if (libraryRequest.current === task) {
                libraryRequest.current = null;
                setLibraryLoading(false);
            }
        }
    }, [accountId, clearPrivateLibrary]);

    useEffect(() => {
        const initial = window.setTimeout(() => {
            void reloadLibrary();
        }, 0);
        return () => {
            clearTimeout(initial);
            libraryRequest.current?.abort();
            libraryRequest.current = null;
        };
    }, [reloadLibrary]);

    useEffect(() => {
        const el = audio.current;
        const urls = previews.current;
        return () => {
            cancelSource();
            el?.pause();
            urls.forEach((url) => URL.revokeObjectURL(url));
            urls.clear();
        };
    }, [accountId, cancelSource]);

    const stopReview = useCallback(
        (projectId: string) => {
            const retained = (items: Track[]) =>
                items.filter((track) => track.reviewProjectId !== projectId);
            setQueue((old) => {
                const next = retained(old);
                return next.length ? next : tracks;
            });
            setOrder((old) => {
                const next = retained(old);
                return next.length ? next : tracks;
            });
            setRecent(retained);
            if (currentTrack.current.reviewProjectId === projectId) {
                cancelSource();
                autoAdvance.current = true;
                setQueue(tracks);
                setOrder(tracks);
                audio.current?.pause();
                if (audio.current) {
                    audio.current.src = tracks[0].src;
                    audio.current.load();
                }
                currentTrack.current = tracks[0];
                setCurrent(tracks[0]);
                setPlaying(false);
            }
        },
        [cancelSource],
    );

    const reviewPlay = useCallback(
        (track: Track, options: ReviewPlaybackOptions = {}) => {
            if (!audio.current) return;
            const nextOptions =
                options.preservePosition && review.current
                    ? {
                          ...options,
                          at: options.at ?? review.current.position(),
                          autoplay:
                              options.autoplay ?? !review.current.paused(),
                      }
                    : options;
            cancelSource();
            autoAdvance.current = true;
            output.current.gain = Number.isFinite(options.previewGain)
                ? Math.min(1, Math.max(0, options.previewGain!))
                : 1;
            audio.current.volume = output.current.volume * output.current.gain;
            currentTrack.current = track;
            setCurrent(track);
            setQueue([track]);
            setOrder([track]);
            setError("");
            review.current = switchReviewAudio(
                audio.current,
                track,
                nextOptions,
                setError,
            );
            pendingSource.current = review.current;
        },
        [cancelSource],
    );

    // Keep checking even after leaving the workspace: the persistent player must not
    // retain a revoked project merely because its page is no longer mounted.
    useEffect(() => {
        const projectId = current.reviewProjectId;
        if (!projectId || !accountId) return;
        const subscription = watchWorkspace(accountId, projectId, {
            playback: true,
            failed(cause) {
                stopReview(projectId);
                setError(
                    cause instanceof ReviewError &&
                        [401, 403, 404].includes(cause.status)
                        ? "Project access ended. Its mixes were removed from the player."
                        : "Couldn’t recheck project access. Playback stopped. Refresh before trying again.",
                );
            },
        });
        return subscription.unsubscribe;
    }, [accountId, current.reviewProjectId, stopReview]);

    function save(nextLikes: TrackId[], lists: Playlist[]) {
        setLikes(nextLikes);
        setPlaylists(lists);
        try {
            localStorage.setItem(
                preferenceKey,
                JSON.stringify(
                    catalogPreferences(nextLikes, lists, !!accountId),
                ),
            );
        } catch {
            setError("Changes will only last for this session.");
        }
    }

    const like = useStableAction((track: Track) => {
        if (isDatasetTrack(track)) {
            setLikes(old => toggleTrack(old, track.id));
            return;
        }
        save(toggleTrack(likes, track.id), playlists);
    });

    function start(track: Track, restart = false) {
        const el = audio.current!;
        cancelSource();
        autoAdvance.current = true;
        setError("");
        if (track !== currentTrack.current) {
            el.src = track.src;
            currentTrack.current = track;
            setCurrent(track);
        } else if (restart) el.currentTime = 0;
        let cancelled = false;
        pendingSource.current = () => {
            cancelled = true;
        };
        el.play().catch((err) => {
            if (!cancelled && err.name !== "AbortError")
                setError("Playback failed. Try another track or audio format.");
        });
    }

    const play = useStableAction((track: Track, list?: Track[]) => {
        cancelSource();
        autoAdvance.current = true;
        if (list && list !== queue) {
            setOrder(list);
            setQueue(shuffle ? shuffled(list, track) : list);
        }
        if (track === currentTrack.current && !audio.current!.paused)
            return audio.current!.pause();
        start(track);
    });

    const togglePlayback = useCallback(() => {
        if (review.current) review.current.toggle();
        else if (!discovery.current?.toggle()) play(currentTrack.current);
    }, [play]);

    function skip(step: 1 | -1, ended = false) {
        cancelSource();
        const next = advance(queue, currentTrack.current, step, repeat, ended);
        if (next) start(next, true);
        else setPlaying(false);
    }

    const upload = useStableAction((track: Track, autoplay: boolean) => {
        if (track.src.startsWith("blob:")) previews.current.add(track.src);
        setLibrary((old) => [
            track,
            ...old.filter((item) => item.id !== track.id),
        ]);
        open(null);
        if (autoplay) play(track, [track]);
    });
    const saveLists = useStableAction((lists: Playlist[]) => save(likes, lists));

    const actions = useMemo(() => ({
        audio, open, like, play, togglePlayback, playHook, stopHook,
        playFullSong, closeDataset, reviewPlay, stopReview,
    }), [like, play, togglePlayback, playHook, stopHook, playFullSong, closeDataset, reviewPlay, stopReview]);

    // Keep the shell stable too. Context separation alone cannot prevent
    // directly rendered children from updating with their parent.
    const shell = useMemo(() => (
        <>
            <Navigation />
            <main>
                <DnaSession>{children}</DnaSession>
            </main>
        </>
    ), [children]);

    return (
        <ActionsContext.Provider value={actions}>
            <HubState current={current} playing={playing} hook={hook} queue={queue}
                recent={recent} library={library} playlists={playlists} likes={likes}>
                {shell}
                <audio
                    ref={audio}
                    preload="metadata"
                    src={tracks[0].src}
                    onPlaying={() => {
                        if (audio.current?.paused) return;
                        setPlaying(true);
                        const track = currentTrack.current;
                        if (isDatasetTrack(track)) return;
                        setRecent((old) =>
                            old[0]?.id === track.id
                                ? old
                                : [track, ...old.filter((t) => t.id !== track.id)],
                        );
                    }}
                    onPause={() => {
                        if (audio.current?.paused) setPlaying(false);
                    }}
                    onError={() => {
                        if (!audio.current?.error) return;
                        if (discovery.current?.active) {
                            setPlaying(false);
                            return;
                        }
                        cancelSource();
                        const projectId = currentTrack.current.reviewProjectId;
                        if (projectId) stopReview(projectId);
                        setPlaying(false);
                        setError(
                            projectId
                                ? "This mix is unavailable. Refresh the project to check access."
                                : "Audio is unavailable. Try another track or format.",
                        );
                    }}
                    onEnded={() => {
                        // A stopped hook or a queued ended event from an old source cannot advance.
                        if (
                            autoAdvance.current &&
                            !discovery.current?.hook &&
                            audio.current?.ended
                        )
                            skip(1, true);
                    }}
                />
                <Player
                    audio={audio}
                    setOutput={setOutput}
                    togglePlayback={togglePlayback}
                    seek={(time) => {
                        if (!Number.isFinite(time)) return;
                        if (review.current) review.current.seek(time);
                        else if (!discovery.current?.seek(time))
                            audio.current!.currentTime = time;
                    }}
                    skip={skip}
                    expanded={panel?.kind === "expanded"}
                    shuffle={shuffle}
                    toggleShuffle={() => {
                        setQueue(shuffle ? order : shuffled(order, current));
                        setShuffle(!shuffle);
                    }}
                    repeat={repeat}
                    toggleRepeat={() =>
                        setRepeat(
                            repeat === "off"
                                ? "all"
                                : repeat === "all"
                                  ? "one"
                                  : "off",
                        )
                    }
                />
                {panel && panel.kind !== "expanded" && (
                    <Panels
                        key={panel.kind}
                        panel={panel}
                        upload={upload}
                        saveLists={saveLists}
                    />
                )}
                {error && (
                    <button
                        className="toast"
                        role="alert"
                        onClick={() => setError("")}
                    >
                        {error} ×
                    </button>
                )}
                {libraryError && !error && (
                    <div
                        className="toast flex items-center gap-3"
                        role="alert"
                        aria-busy={libraryLoading}
                    >
                        <span>{libraryError}</span>
                        <button
                            className="shrink-0 font-semibold text-primary-light disabled:opacity-50"
                            disabled={libraryLoading}
                            onClick={() => {
                                void reloadLibrary();
                            }}
                        >
                            {libraryLoading ? "Retrying…" : "Retry private tracks"}
                        </button>
                    </div>
                )}
            </HubState>
        </ActionsContext.Provider>
    );
}

function HubState({
    current, playing, hook, queue, recent, library, playlists, likes, children,
}: {
    current: Track;
    playing: boolean;
    hook: DiscoveryHook | null;
    queue: Track[];
    recent: Track[];
    library: Track[];
    playlists: Playlist[];
    likes: TrackId[];
    children: ReactNode;
}) {
    return (
        <CurrentTrackProvider value={current}>
            <PlayingProvider value={playing}>
                <DiscoveryHookProvider value={hook}>
                    <QueueProvider value={queue}>
                        <RecentProvider value={recent}>
                            <LibraryProvider value={library}>
                                <PlaylistsProvider value={playlists}>
                                    <LikesProvider value={likes}>
                                        {children}
                                    </LikesProvider>
                                </PlaylistsProvider>
                            </LibraryProvider>
                        </RecentProvider>
                    </QueueProvider>
                </DiscoveryHookProvider>
            </PlayingProvider>
        </CurrentTrackProvider>
    );
}
