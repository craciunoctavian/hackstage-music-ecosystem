import { isDatasetTrack } from "./dataset-discovery";
import { tracks, type Track, type TrackId } from "./music";

export type DiscoveryHook = { trackId: TrackId; start: number; end: number };

export function isPublicDiscoveryTrack(track: Track) {
    return (
        tracks.includes(track) &&
        !track.reviewProjectId &&
        !track.reviewVersionId
    );
}

export function isPlayableDiscoveryTrack(track: Track) {
    return isPublicDiscoveryTrack(track) || isDatasetTrack(track);
}

export function discoveryHook(
    track: Track,
    start: number,
    duration: number,
): DiscoveryHook | null {
    if (
        !isPlayableDiscoveryTrack(track) ||
        !Number.isFinite(track.duration) ||
        !Number.isFinite(start) ||
        !Number.isFinite(duration) ||
        duration < 15 ||
        duration > 30 ||
        start < 0 ||
        start + duration > track.duration
    )
        return null;
    return { trackId: track.id, start, end: start + duration };
}

type Session = {
    hook: DiscoveryHook | null;
    cancel: () => void;
    toggle: () => void;
    seek: (time: number) => void;
    ownsSource: () => boolean;
};

// All sessions use the Hub's existing element. Cancellation removes ownership,
// listeners and timers, but must never pause a newer, unrelated source.
export function createDiscoveryPlayback(
    audio: HTMLAudioElement,
    onError: (message: string) => void = () => {},
) {
    let session: Session | null = null;

    function cancel() {
        session?.cancel();
        session = null;
    }

    function start(track: Track, hook: DiscoveryHook | null, reload = false) {
        cancel();
        const sameSource = audio.getAttribute("src") === track.src;
        audio.pause();
        let cancelled = false;
        let ready = false;
        let failed = false;
        let resume = true;
        let position = hook?.start ?? 0;
        let request = 0;
        let boundaryTimer: ReturnType<typeof setTimeout> | undefined;
        let metadataTimer: ReturnType<typeof setTimeout> | undefined;

        const ownsSource = () =>
            !cancelled &&
            session === next &&
            audio.getAttribute("src") === track.src;
        const clearBoundary = () => {
            clearTimeout(boundaryTimer);
            boundaryTimer = undefined;
        };
        const listeners = {
            loadedmetadata: loaded,
            error: mediaError,
            play: played,
            playing: played,
            pause: paused,
            timeupdate: bound,
            seeking: bound,
            seeked: bound,
            ratechange: bound,
            durationchange: durationChanged,
            waiting: clearBoundary,
            ended: ended,
        };
        function cleanup() {
            clearBoundary();
            clearTimeout(metadataTimer);
            for (const [event, listener] of Object.entries(listeners))
                audio.removeEventListener(event, listener);
        }
        function fail(message: string) {
            if (!ownsSource() || failed) return;
            failed = true;
            resume = false;
            request++;
            cleanup();
            audio.pause();
            onError(message);
        }
        function mediaError() {
            // load() clears MediaError; an older source's queued error is stale.
            if (audio.error) unavailable();
        }
        function unavailable() {
            fail(
                "Audio is unavailable. Try another public track or retry playback.",
            );
        }
        function validDuration() {
            return (
                Number.isFinite(audio.duration) &&
                audio.duration > 0 &&
                (!hook || audio.duration >= hook.end)
            );
        }
        function durationChanged() {
            if (ready && !validDuration())
                fail(
                    "This recording is too short or unavailable for the selected playback range.",
                );
        }
        function setPosition(time: number) {
            try {
                if (audio.currentTime !== time) audio.currentTime = time;
                return true;
            } catch {
                fail(
                    "Could not seek to the selected playback range. Retry playback.",
                );
                return false;
            }
        }
        function finish() {
            clearBoundary();
            resume = false;
            request++;
            if (!audio.paused) audio.pause();
            if (hook) setPosition(hook.end);
        }
        function schedule() {
            clearBoundary();
            if (
                !hook ||
                audio.paused ||
                !Number.isFinite(audio.playbackRate) ||
                audio.playbackRate <= 0
            )
                return;
            boundaryTimer = setTimeout(
                bound,
                Math.max(
                    1,
                    ((hook.end - audio.currentTime) * 1000) /
                        audio.playbackRate,
                ),
            );
        }
        function bound() {
            if (!ownsSource() || !ready || failed || !hook) return;
            if (audio.currentTime >= hook.end) return finish();
            if (audio.currentTime < hook.start && !setPosition(hook.start))
                return;
            schedule();
        }
        function ended() {
            if (ownsSource() && ready && hook && audio.ended) finish();
        }
        function played() {
            if (!ownsSource() || failed || audio.paused) return;
            if (!ready) {
                audio.pause();
                return;
            }
            resume = true;
            if (
                hook &&
                (audio.currentTime < hook.start ||
                    audio.currentTime >= hook.end) &&
                !setPosition(hook.start)
            )
                return;
            schedule();
        }
        function paused() {
            // A queued pause from the previous source must not cancel pending autoplay.
            if (!ownsSource() || !audio.paused) return;
            clearBoundary();
            if (ready) {
                resume = false;
                request++;
            }
        }
        function play() {
            if (!ownsSource() || !ready || failed) return;
            if (
                hook &&
                (audio.currentTime < hook.start ||
                    audio.currentTime >= hook.end) &&
                !setPosition(hook.start)
            )
                return;
            const attempt = ++request;
            void audio.play().catch((error) => {
                if (
                    ownsSource() &&
                    attempt === request &&
                    error?.name !== "AbortError"
                ) {
                    resume = false;
                    clearBoundary();
                    audio.pause();
                    onError("Playback failed. Press play to try again.");
                }
            });
        }
        function loaded() {
            if (!ownsSource() || ready || failed || audio.readyState < 1)
                return;
            clearTimeout(metadataTimer);
            if (!validDuration())
                return fail(
                    "This recording is too short or unavailable for the selected playback range.",
                );
            ready = true;
            if (!setPosition(Math.min(position, audio.duration))) return;
            if (resume) play();
        }
        const next: Session = {
            hook,
            ownsSource,
            cancel() {
                cancelled = true;
                request++;
                cleanup();
            },
            toggle() {
                if (!ownsSource()) return;
                if (failed) {
                    start(track, hook, true);
                    return;
                }
                if (!ready) {
                    resume = !resume;
                    if (resume && hook && position >= hook.end)
                        position = hook.start;
                } else if (!audio.paused) audio.pause();
                else {
                    resume = true;
                    play();
                }
            },
            seek(time) {
                if (!ownsSource() || failed || !Number.isFinite(time)) return;
                const end =
                    hook?.end ??
                    (ready
                        ? Math.min(audio.duration, track.duration)
                        : track.duration);
                position = Math.max(hook?.start ?? 0, Math.min(time, end));
                if (hook && position === hook.end) resume = false;
                if (ready) {
                    if (setPosition(position)) bound();
                }
            },
        };
        session = next;
        for (const [event, listener] of Object.entries(listeners))
            audio.addEventListener(event, listener);
        if (!reload && sameSource && !audio.error && audio.readyState >= 1)
            loaded();
        else {
            metadataTimer = setTimeout(unavailable, 20000);
            audio.src = track.src;
            audio.load();
        }
    }

    return {
        get active() {
            return !!session?.ownsSource();
        },
        get hook() {
            return session?.hook ?? null;
        },
        cancel,
        playHook(track: Track, at: number, duration: number) {
            const hook = discoveryHook(track, at, duration);
            if (!hook) return null;
            start(track, hook);
            return hook;
        },
        stopHook() {
            if (!session?.hook) return false;
            const ownsSource = session.ownsSource();
            cancel();
            if (ownsSource) audio.pause();
            return true;
        },
        playFullSong(track: Track) {
            if (!isPlayableDiscoveryTrack(track)) return false;
            start(track, null);
            return true;
        },
        toggle() {
            if (!session) return false;
            session.toggle();
            return true;
        },
        seek(time: number) {
            if (!session) return false;
            session.seek(time);
            return true;
        },
    };
}
