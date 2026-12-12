type PlaybackAnchor = {
    position: number;
    time: number;
    rate: number;
    audible: boolean;
    playedEnd: number | null;
};

/**
 * Attach to the Hub's existing audio element BEFORE calling hub.playHook().
 * Only playing/timeupdate can start telemetry. A pause or paused timeupdate at
 * the endpoint may finish the last playing interval, but cannot start one.
 * Play requests and metadata are not evidence. Never controls playback.
 *
 * Completion measures forward media seconds with non-muted, positive output,
 * not whether the listener can physically hear their device. Sparse events are
 * allowed, but progress must fit elapsed monotonic time at the observed rate.
 * Endpoint overshoot is limited to 0.5 media seconds and never earns credit.
 * Native seek events break continuity; eventless, wall-clock-plausible seeks
 * cannot be distinguished from playback by an HTMLAudioElement observer.
 */
export function observeDiscoveryHook(
    audio: HTMLAudioElement,
    options: {
        src: string;
        start: number;
        duration: number;
        onStart: () => void;
        onComplete: () => void;
        /** Monotonic milliseconds; defaults to performance.now(). */
        now?: () => number;
    },
): () => void {
    const { src, start, duration, onStart, onComplete } = options;
    const end = start + duration;
    if (
        !src.trim() ||
        !Number.isFinite(start) ||
        start < 0 ||
        !Number.isFinite(duration) ||
        duration <= 0 ||
        !Number.isFinite(end) ||
        end <= start
    )
        return () => {};

    const now = options.now ?? (() => performance.now());
    function sourceKey(value: string) {
        try {
            return new URL(value, audio.baseURI).href;
        } catch {
            return value.trim();
        }
    }
    const expected = sourceKey(src);
    let disposed = false;
    let armed = false;
    let selectedExpected = false;
    let seeking = false;
    let started = false;
    let heard = 0;
    let lastTime = -Infinity;
    let anchor: PlaybackAnchor | null = null;

    function cleanup() {
        if (disposed) return;
        disposed = true;
        anchor = null;
        for (const [event, listener] of Object.entries(listeners))
            audio.removeEventListener(event, listener);
    }

    function ownsSource(loading = false) {
        if (disposed) return false;
        const assigned = audio.getAttribute("src");
        const selected = audio.currentSrc;
        const requested = assigned ?? (selected || audio.src);
        if (!requested || sourceKey(requested) !== expected) {
            anchor = null;
            seeking = false;
            // Attaching before playHook may still see the previous track's events.
            if (armed) cleanup();
            return false;
        }
        if (loading) {
            armed = true;
            selectedExpected = false;
        }
        if (selected && sourceKey(selected) !== expected) {
            anchor = null;
            // src may already be new while currentSrc still describes the old load.
            if (selectedExpected) cleanup();
            return false;
        }
        armed = true;
        if (selected) selectedExpected = true;
        return true;
    }

    function reset() {
        if (ownsSource()) anchor = null;
    }

    function playedThrough(position: number): number | null {
        const ranges = audio.played;
        if (!ranges) return null;
        for (let i = 0; i < ranges.length; i++) {
            if (ranges.start(i) <= position && ranges.end(i) >= position)
                return ranges.end(i);
        }
        return null;
    }

    function sample(final = false) {
        if (!ownsSource()) return;
        const previous = anchor;
        let position = audio.currentTime;
        const rate = audio.playbackRate;
        const atEndpoint = position >= end - 0.15 && position <= end + 0.5;
        const continuing = started && previous !== null;
        // finish() may seek back to end before pause's queued events arrive.
        // Only newly played, contiguous endpoint coverage can prove that this
        // pending seek followed actual playback, rather than jumping to end.
        const playedEnd =
            final &&
            audio.seeking &&
            !seeking &&
            atEndpoint &&
            previous?.playedEnd != null &&
            previous.playedEnd < end
                ? playedThrough(previous.position)
                : null;
        const endpointPlayed = playedEnd !== null && playedEnd >= end;
        if (endpointPlayed) position = Math.max(position, playedEnd);
        const continuingPlayback = !audio.seeking || endpointPlayed;
        if (
            (final
                ? !audio.paused || !continuing || !atEndpoint
                : audio.paused || audio.ended) ||
            audio.error ||
            audio.readyState < 2 ||
            !continuingPlayback ||
            seeking ||
            !Number.isFinite(position) ||
            position < start ||
            position > end + 0.5 ||
            (position > end && !continuing) ||
            !Number.isFinite(rate) ||
            rate <= 0
        ) {
            anchor = null;
            return;
        }

        const time = now();
        const audible = !audio.muted && audio.volume > 0;
        // A bad injected clock fails closed, including until a rollback catches up.
        const validTime = Number.isFinite(time) && time >= lastTime;
        // A final sample consumes the playing anchor even if it cannot complete.
        anchor =
            !final && validTime
                ? {
                      position,
                      time,
                      rate,
                      audible,
                      playedEnd: playedThrough(position),
                  }
                : null;
        if (validTime) lastTime = time;
        if (!started) {
            started = true;
            onStart();
            return;
        }
        if (!previous || !validTime || previous.rate !== rate) return;

        const forward = position - previous.position;
        const inHook = Math.min(position, end) - previous.position;
        const possible = ((time - previous.time) / 1000) * previous.rate;
        // Check raw progress before clamping so overshoot cannot hide a jump.
        // Small media-clock rounding tolerance never earns extra credited time.
        if (inHook <= 0 || possible <= 0 || forward > possible + 0.05) return;
        if (!previous.audible || !audible) return;
        heard += Math.min(inHook, possible);
        if (heard + 1e-6 >= duration * 0.9 && atEndpoint) {
            // Retire before invoking user code so reentrant/queued events are inert.
            cleanup();
            onComplete();
        }
    }

    function playing() {
        sample();
    }

    function timeUpdated() {
        // Native pause() sets paused before its queued timeupdate/pause events.
        sample(audio.paused);
    }

    function paused() {
        // A stale queued pause must not interrupt a newer active playing anchor.
        if (audio.paused) sample(true);
    }

    function loadStarted() {
        if (disposed) return;
        anchor = null;
        seeking = false;
        ownsSource(true);
    }

    function seekStarted() {
        if (!ownsSource()) return;
        anchor = null;
        seeking = true;
    }

    function seekFinished() {
        if (!ownsSource()) return;
        anchor = null;
        seeking = false;
    }

    const listeners = {
        playing,
        timeupdate: timeUpdated,
        pause: paused,
        waiting: reset,
        stalled: reset,
        ended: reset,
        emptied: reset,
        error: reset,
        seeking: seekStarted,
        seeked: seekFinished,
        ratechange: reset,
        volumechange: reset,
        loadstart: loadStarted,
        loadedmetadata: reset,
        durationchange: reset,
    };
    for (const [event, listener] of Object.entries(listeners))
        audio.addEventListener(event, listener);
    // Establish source ownership without fabricating a start on attachment.
    ownsSource();
    return cleanup;
}
