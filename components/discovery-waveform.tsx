import { useEffect, useState, type RefObject } from "react";
import type { DiscoverySong } from "@/lib/discovery";
import { clock } from "@/lib/music";

// Keep frequent audio updates local to the waveform.
export function DiscoveryWaveform({ audio, song, active }: {
    audio: RefObject<HTMLAudioElement | null>;
    song: Pick<DiscoverySong, "hook" | "dna">;
    active: boolean;
}) {
    const { start, duration } = song.hook;
    const levels = song.dna.waveform;
    const [elapsed, setElapsed] = useState(0);

    useEffect(() => {
        const el = audio.current;
        if (!el || !active) return;
        const update = () => setElapsed(Math.min(duration, Math.max(0, el.currentTime - start)));
        el.addEventListener("timeupdate", update);
        const frame = requestAnimationFrame(update);
        return () => {
            cancelAnimationFrame(frame);
            el.removeEventListener("timeupdate", update);
        };
    }, [audio, active, duration, start]);

    const time = active ? elapsed : 0;
    const progress = time / duration;
    const value = clock(progress === 1 ? Math.round(duration) : time) + " / " + clock(Math.round(duration));
    return (
        <div className="fd-progress" role="progressbar" aria-label="Hook playback progress"
            aria-valuenow={Math.round(progress * 100)} aria-valuetext={value}>
            <div className="fd-wave">
                {levels.map((level, index) => (
                    <i key={index} style={{ height: Math.max(8, level) + "%" }}
                        className={index < progress * levels.length ? "fd-played" : undefined} />
                ))}
            </div>
            <span>{value}</span>
        </div>
    );
}
