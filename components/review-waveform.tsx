"use client";

import { useEffect, useId, useState, type PointerEvent } from "react";
import { waveformPeaks, type ReviewComment } from "@/lib/review";
import { useCurrentTrack, useHubActions } from "./hub-context";
import "./review.css";

const MAX_FILE = 50 * 1024 * 1024;
const MAX_DECODED = 64 * 1024 * 1024;
const SAMPLE_RATE = 16000;

async function boundedAudio(response: Response, signal: AbortSignal) {
    if (Number(response.headers.get("content-length")) > MAX_FILE)
        throw new Error("File exceeds the 50 MiB waveform limit.");
    if (!response.body)
        throw new Error("Audio streaming is unavailable in this browser.");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
        while (true) {
            signal.throwIfAborted();
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > MAX_FILE)
                throw new Error("File exceeds the 50 MiB waveform limit.");
            chunks.push(value);
        }
        const result = new Uint8Array(length);
        let offset = 0;
        for (const chunk of chunks) {
            result.set(chunk, offset);
            offset += chunk.byteLength;
        }
        return result.buffer;
    } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
    }
}

export function reviewTime(ms: number) {
    const seconds = Math.max(0, ms) / 1000;
    return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;
}

type Props = {
    src: string;
    versionId: string;
    durationMs: number;
    atMs: number;
    endMs: number | null;
    comments: ReviewComment[];
    onMarker: (ms: number) => void;
    onJump: (ms: number) => void;
    onAccessDenied: () => void;
};

export function ReviewWaveform({
    src,
    versionId,
    durationMs,
    atMs,
    endMs,
    comments,
    onMarker,
    onJump,
    onAccessDenied,
}: Props) {
    const { audio } = useHubActions();
    const current = useCurrentTrack();
    const [decoded, setDecoded] = useState<{
        src: string;
        peaks: number[];
        message: string;
    } | null>(null);
    const [playhead, setPlayhead] = useState(0);
    const description = useId();
    const active = current.id === `review:${versionId}`;
    const peaks = decoded?.src === src ? decoded.peaks : [];
    const message =
        decoded?.src === src ? decoded.message : "Loading real audio waveform…";

    useEffect(() => {
        const task = new AbortController();
        let context: AudioContext | undefined;
        async function decode() {
            try {
                // Decode at a modest sample rate; nothing is connected to an audio destination.
                if ((durationMs / 1000) * SAMPLE_RATE * 2 * 4 > MAX_DECODED)
                    throw new Error(
                        "This version is too long for the waveform memory budget.",
                    );
                if (!window.AudioContext)
                    throw new Error(
                        "Web Audio decoding is unavailable in this browser.",
                    );
                const response = await fetch(src, {
                    signal: task.signal,
                    cache: "no-store",
                    credentials: "same-origin",
                });
                if (!response.ok) {
                    if ([401, 403, 404].includes(response.status)) {
                        if (!task.signal.aborted) {
                            setDecoded({
                                src,
                                peaks: [],
                                message: "Audio access is no longer available.",
                            });
                            onAccessDenied();
                        }
                        return;
                    }
                    throw new Error(
                        "The authorized audio could not be loaded.",
                    );
                }
                const data = await boundedAudio(response, task.signal);
                task.signal.throwIfAborted();
                context = new AudioContext({ sampleRate: SAMPLE_RATE });
                const buffer = await context.decodeAudioData(data);
                task.signal.throwIfAborted();
                if (buffer.length * buffer.numberOfChannels * 4 > MAX_DECODED)
                    throw new Error(
                        "Decoded audio exceeds the waveform memory budget.",
                    );
                const channels = Array.from(
                    { length: buffer.numberOfChannels },
                    (_, i) => buffer.getChannelData(i),
                );
                const next = waveformPeaks(channels, 240);
                if (!next.length)
                    throw new Error("No waveform samples were decoded.");
                setDecoded({
                    src,
                    peaks: next,
                    message:
                        "Real waveform. Click to place a note marker; this does not start playback.",
                });
            } catch (error) {
                if (!task.signal.aborted)
                    setDecoded({
                        src,
                        peaks: [],
                        message: `${error instanceof Error ? error.message : "Waveform unavailable."} The exact-time timeline remains available. Use the shared player to retry audio.`,
                    });
            } finally {
                if (context && context.state !== "closed")
                    await context.close().catch(() => {});
            }
        }
        void decode();
        return () => {
            task.abort();
            if (context && context.state !== "closed")
                void context.close().catch(() => {});
        };
    }, [src, durationMs, onAccessDenied]);

    useEffect(() => {
        const element = audio.current;
        if (!element) return;
        const update = () =>
            setPlayhead(
                active
                    ? Math.min(
                          durationMs,
                          Math.round(element.currentTime * 1000),
                      )
                    : 0,
            );
        update();
        element.addEventListener("timeupdate", update);
        element.addEventListener("seeked", update);
        return () => {
            element.removeEventListener("timeupdate", update);
            element.removeEventListener("seeked", update);
        };
    }, [audio, active, durationMs]);

    const percent = (ms: number) =>
        durationMs > 0
            ? Math.max(0, Math.min(100, (ms / durationMs) * 100))
            : 0;
    function place(event: PointerEvent<SVGSVGElement>) {
        const box = event.currentTarget.getBoundingClientRect();
        if (box.width > 0)
            onMarker(
                Math.round(
                    Math.max(
                        0,
                        Math.min(1, (event.clientX - box.left) / box.width),
                    ) * durationMs,
                ),
            );
    }
    const polygon = peaks.length
        ? [
              "0,50",
              ...peaks.map(
                  (peak, i) =>
                      `${(i / Math.max(1, peaks.length - 1)) * 1000},${50 - peak * 46}`,
              ),
              ...peaks.map((_, i) => {
                  const index = peaks.length - 1 - i;
                  return `${(index / Math.max(1, peaks.length - 1)) * 1000},${50 + peaks[index] * 46}`;
              }),
              "0,50",
          ].join(" ")
        : "";

    return (
        <div className="review-waveform">
            <svg
                className="review-waveform-svg"
                viewBox="0 0 1000 100"
                preserveAspectRatio="none"
                aria-hidden="true"
                onPointerDown={place}
            >
                <line
                    x1="0"
                    y1="50"
                    x2="1000"
                    y2="50"
                    className="review-waveform-baseline"
                />
                {polygon && (
                    <polygon
                        points={polygon}
                        className="review-waveform-fill"
                    />
                )}
                {endMs !== null && (
                    <rect
                        x={percent(atMs) * 10}
                        y="0"
                        width={Math.max(0, percent(endMs) - percent(atMs)) * 10}
                        height="100"
                        className="review-waveform-selection"
                    />
                )}
                <line
                    x1={percent(atMs) * 10}
                    x2={percent(atMs) * 10}
                    y1="0"
                    y2="100"
                    className="review-waveform-marker"
                />
                {active && (
                    <line
                        x1={percent(playhead) * 10}
                        x2={percent(playhead) * 10}
                        y1="0"
                        y2="100"
                        className="review-waveform-playhead"
                    />
                )}
            </svg>
            <label className="review-label">
                Note marker · {reviewTime(atMs)}
                <input
                    className="review-timeline"
                    type="range"
                    min="0"
                    max={durationMs}
                    step="1"
                    value={Math.min(atMs, durationMs)}
                    onChange={(event) => onMarker(Number(event.target.value))}
                    aria-describedby={description}
                    aria-valuetext={reviewTime(atMs)}
                />
            </label>
            <div className="review-row review-between review-muted">
                <span>0:00</span>
                <span>
                    {active
                        ? `Playing position ${reviewTime(playhead)} / `
                        : ""}
                    {reviewTime(durationMs)}
                </span>
            </div>
            <p id={description} className="review-help" role="status">
                {message}
            </p>
            {comments.length > 0 && (
                <div
                    className="review-marker-list"
                    aria-label="Notes on this version"
                >
                    {comments.map((comment, index) => (
                        <button
                            type="button"
                            key={comment.id}
                            className="review-marker-button"
                            onClick={() => onJump(comment.at_ms)}
                            title={comment.body}
                            aria-label={`Play note ${index + 1} at ${reviewTime(comment.at_ms)}${comment.resolved ? ", resolved" : ""}`}
                        >
                            {index + 1} · {reviewTime(comment.at_ms)}
                            {comment.end_ms !== null
                                ? `–${reviewTime(comment.end_ms)}`
                                : ""}
                            {comment.resolved ? " ✓" : ""}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
