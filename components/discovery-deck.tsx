import { useRef, type PointerEvent, type ReactNode } from "react";
import {
    AudioLines, ChevronLeft, ChevronRight, Dna, Headphones, Heart,
    ListMusic, Music2, RotateCcw, Sparkles, ThumbsDown,
} from "lucide-react";
import { byline, clock } from "@/lib/music";
import type { DiscoverySong } from "@/lib/discovery";
import type { DatasetSong } from "@/lib/dataset-discovery";
import { useDiscoveryHook, useHubActions, useLikes, usePlaying } from "./hub-context";
import { Avatar, Cover, PlayIcon } from "./tracks";
import { DiscoveryWaveform } from "./discovery-waveform";

type Song = DiscoverySong | DatasetSong;
const credit = (item: Song) => "role" in item ? "Local dataset · " + item.role : byline(item.track);

export function DiscoveryDeck<T extends Song>({
    song, upcoming, position, onPrevious, onNext, onPick, onReset, onPreview,
    onSave, onDismiss, onFull, extraActions, queueFooter, analysisLink, children,
}: {
    song: T;
    upcoming: T[];
    position: number;
    onPrevious: () => void;
    onNext: () => void;
    onPick: (song: T) => void;
    onReset: () => void;
    onPreview: () => void;
    onSave: () => void;
    onDismiss: () => void;
    onFull: () => void;
    extraActions?: ReactNode;
    queueFooter: ReactNode;
    analysisLink: ReactNode;
    children?: ReactNode;
}) {
    const { audio } = useHubActions();
    const active = useDiscoveryHook()?.trackId === song.track.id;
    const playing = usePlaying();
    const audible = active && playing;
    const liked = useLikes().includes(song.track.id);
    const card = useRef<HTMLElement>(null);
    const pointer = useRef<{ x: number; y: number } | null>(null);

    function pick(item: T) {
        onPick(item);
        card.current?.focus({ preventScroll: true });
        if (card.current && card.current.getBoundingClientRect().top < 0)
            card.current.scrollIntoView({ block: "center" });
    }

    function endSwipe(e: PointerEvent<HTMLDivElement>) {
        if (!pointer.current) return;
        const dx = e.clientX - pointer.current.x;
        const dy = e.clientY - pointer.current.y;
        pointer.current = null;
        if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            if (dx < 0) onNext();
            else if (position) onPrevious();
        }
    }

    return <>
        <article ref={card} className="fd-song-card" aria-label={`Discover ${song.track.title}`}
            onPointerDown={(e) => {
                if (!(e.target as HTMLElement).closest("button, a"))
                    pointer.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerUp={endSwipe}
            onPointerCancel={() => { pointer.current = null; }}
            tabIndex={0}
            aria-describedby="fd-browse-help"
            onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                    e.preventDefault();
                    onNext();
                } else if ((e.key === "ArrowLeft" || e.key === "ArrowUp") && position) {
                    e.preventDefault();
                    onPrevious();
                }
            }}
        >
            <span className="sr-only" id="fd-browse-help">Swipe or use left and right arrow keys to browse tracks.</span>
            <Cover track={song.track} />
            <div className="fd-browse-controls">
                <span><AudioLines size={16} />{Math.round(song.hook.duration)}s hook</span>
                {"emerging" in song && song.emerging && <span><Sparkles size={14} />Early find</span>}
                <small>{position + 1} / {position + upcoming.length + 1}</small>
                <button aria-label="Previous discovery" disabled={!position}
                    onClick={() => onPrevious()}><ChevronLeft size={20} /></button>
                <button aria-label="Next discovery" onClick={onNext}>
                    <ChevronRight size={20} />
                </button>
            </div>
            <div className="fd-card-copy" aria-live="polite">
                <p>{"role" in song ? song.role : song.genre + " · " + song.moods[0]}{song.dna.tempo && ` · ${song.dna.tempo} BPM`}</p>
                <h2>{song.track.title}</h2>
                <div className="fd-credits">
                    {song.track.credits.map(id => <Avatar key={id} id={id} />)}
                    <span>{credit(song)}</span>
                </div>
            </div>
            <div className="fd-transport">
                <button className="fd-big-play"
                    aria-label={`${audible ? "Pause" : "Play"} ${Math.round(song.hook.duration)}-second hook from ${song.track.title}`}
                    onClick={onPreview}>
                    <PlayIcon active={audible} size={25} />
                </button>
                <DiscoveryWaveform key={song.track.id} song={song} audio={audio} active={active} />
            </div>
            <div className="fd-actions">
                <button aria-pressed={liked} title={liked ? "Unsave" : "Save"}
                    aria-label={`${liked ? "Unsave" : "Save"} ${song.track.title}`}
                    onClick={onSave}>
                    <Heart size={19} fill={liked ? "currentColor" : "none"} />
                    <span>{liked ? "Saved" : "Save"}</span>
                </button>
                {extraActions}
                <button title="Not for me" aria-label={`Recommend less like ${song.track.title}`} onClick={onDismiss}>
                    <ThumbsDown size={18} /><span>Not for me</span>
                </button>
                <button className="fd-full" aria-label="Listen to full song" onClick={onFull}>
                    <Music2 size={16} /> Full song
                </button>
            </div>
        </article>

        <div className="fd-queue">
            <h2><ListMusic size={20} /> Up next <small>{upcoming.length}</small></h2>
            {upcoming.length ? (
                <div className="fd-queue-list" key={song.track.id}>
                    {upcoming.map(item => (
                        <button key={item.track.id}
                            aria-label={`Preview ${item.track.title} by ${credit(item)}`}
                            onClick={() => pick(item)}>
                            <Cover track={item.track} />
                            <span>
                                <strong>{item.track.title}</strong>
                                <span className="subtitle">{credit(item)}</span>
                            </span>
                            <small>{Math.round(item.hook.duration)}s</small>
                            <PlayIcon active={false} size={13} />
                        </button>
                    ))}
                </div>
            ) : (
                <div className="fd-queue-end">
                    <Headphones size={24} />
                    <p>Last hook in this selection.</p>
                    <button className="fd-text-link" onClick={onReset}>Restart selection <RotateCcw size={14} /></button>
                </div>
            )}
            {queueFooter}
        </div>

        <div className="fd-details">
            <div className="fd-detail-title">
                <h2><Dna size={20} /> Music DNA</h2>
                {analysisLink}
            </div>
            <dl>
                <div><dt>Auto hook</dt><dd>{clock(song.hook.start)}–{clock(song.hook.start + song.hook.duration)}</dd></div>
                <div><dt>Est. tempo</dt><dd>{song.dna.tempo ? song.dna.tempo + " BPM" : "Unclear"}</dd></div>
                <div><dt>Est. key</dt><dd>{song.dna.key ?? "Unclear"}</dd></div>
                <div><dt>Loudness</dt><dd>{song.dna.loudness === null ? "—" : song.dna.loudness + " LUFS"}</dd></div>
            </dl>
            {children}
        </div>
    </>;
}
