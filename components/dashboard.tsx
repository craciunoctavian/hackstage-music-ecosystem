"use client";

import Link from "next/link";
import {
    ArrowUpRight,
    AudioLines,
    ChevronLeft,
    ChevronRight,
    Upload,
} from "lucide-react";
import { useState } from "react";
import { artists, byline, projects, tracks, trackSource } from "@/lib/music";
import { useCurrentTrack, useHubActions, useLibrary, useLikes, usePlaying, useRecent } from "./hub-context";
import { useAccount } from "./account";
import { Avatar, Cover, PlayIcon, TrackGrid } from "./tracks";
import { Button } from "./ui/button";
import { ReviewProjects } from "./review-projects";
import { RoleHome } from "./role-home";

function FeaturedProject() {
    const [index, setIndex] = useState(0);
    const { play, open } = useHubActions();
    const current = useCurrentTrack();
    const playing = usePlaying();
    const { track } = projects[index];
    const active = playing && current === track;
    const change = (step: number) =>
        setIndex((index + step + projects.length) % projects.length);
    return (
        <section
            className={"hero slide-" + index}
            aria-label="Featured sample projects"
        >
            <div className="hero-text" aria-live="polite">
                <p className="eyebrow">
                    <AudioLines size={18} strokeWidth={2.5} />
                    Sample project
                </p>
                <h1>{track.title}</h1>
                <div className="credits">
                    <span className="portraits">
                        {track.credits.map((id) => (
                            <Avatar id={id} key={id} />
                        ))}
                    </span>
                    <span>{byline(track)}</span>
                    <i />
                    {track.bpm} BPM
                    <i />
                    {track.key}
                </div>
                <div className="hero-actions">
                    <Button onClick={() => play(track, tracks)}>
                        <PlayIcon active={active} size={16} />
                        {active ? "Pause" : "Play track"}
                    </Button>
                    <Button
                        variant="outline"
                        onClick={() => open({ kind: "project", id: index })}
                    >
                        View sample <ArrowUpRight size={17} />
                    </Button>
                </div>
            </div>
            <div className="slide-controls">
                <button
                    aria-label="Previous sample project"
                    onClick={() => change(-1)}
                >
                    <ChevronLeft />
                </button>
                <button aria-label="Next sample project" onClick={() => change(1)}>
                    <ChevronRight />
                </button>
            </div>
        </section>
    );
}

function Heading({ title, href }: { title: string; href?: string }) {
    return (
        <div className="heading">
            <h2>{title}</h2>
            {href && (
                <Link href={href}>
                    View all <ChevronRight size={16} />
                </Link>
            )}
        </div>
    );
}

function ArtistGrid({ preview = false }: { preview?: boolean }) {
    const { open } = useHubActions();
    return (
        <div className={"tiles artists" + (preview ? " preview" : "")}>
            {(preview ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7]).map(
                (id) => (
                    <button
                        key={id}
                        className="tile"
                        onClick={() => open({ kind: "artist", id })}
                    >
                        <Avatar id={id} />
                        <strong className="tile-title">
                            {artists[id].name}
                        </strong>
                        <span className="subtitle">{artists[id].role}</span>
                    </button>
                ),
            )}
        </div>
    );
}

function ProjectGrid() {
    const { open } = useHubActions();
    return (
        <div className="project-grid">
            {projects.map(({ track, stage, updated }, id) => (
                <button key={id} onClick={() => open({ kind: "project", id })}>
                    <Cover track={track} />
                    <span className="min-w-0 text-left">
                        <strong>{track.title}</strong>
                        <span className="subtitle">
                            {stage} · {updated}
                        </span>
                    </span>
                    <ChevronRight
                        size={17}
                        className="ml-auto shrink-0 text-muted-foreground"
                    />
                </button>
            ))}
        </div>
    );
}

export function Home() {
    const { open } = useHubActions();
    const recent = useRecent();
    const { account } = useAccount();
    return (
        <>
            {account?.profile ? (
                <RoleHome />
            ) : (
                <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/5 p-5">
                    <div className="max-w-xl space-y-2">
                        <h2 className="text-xl font-semibold">
                            Your music, your home
                        </h2>
                        <p className="text-sm text-muted-foreground">
                            {account
                                ? "Finish your profile to choose a home view for the roles you play in music."
                                : "Sign in to choose your roles and save your home view. You can explore the demo catalog without an account."}
                        </p>
                    </div>
                    <Button
                        variant="outline"
                        onClick={() => open({ kind: "account" })}
                    >
                        {account ? "Complete your profile" : "Sign in"}
                    </Button>
                </section>
            )}
            <FeaturedProject />
            <section>
                <Heading title="Recently played" href="/recent" />
                <TrackGrid items={recent.slice(0, 6)} preview />
            </section>
            <section>
                <Heading title="Catalog artists" href="/explore" />
                <ArtistGrid preview />
            </section>
            <section>
                <Heading title="Sample projects" href="/projects#samples" />
                <ProjectGrid />
            </section>
        </>
    );
}

export function Explore() {
    return (
        <>
            <h1>Explore Catalog</h1>
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary/20 bg-primary/5 p-5">
                <div>
                    <h2 className="text-lg font-semibold">
                        Browse artists and play full tracks.
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Prefer short hooks? Fan Discovery suggests songs by mood.
                    </p>
                </div>
                <Button asChild>
                    <Link href="/discover">
                        Open Fan Discovery <ArrowUpRight size={16} />
                    </Link>
                </Button>
            </section>
            <section>
                <Heading title="Catalog artists" />
                <ArtistGrid />
            </section>
            <section>
                <Heading title="Full tracks" />
                <TrackGrid items={tracks} />
            </section>
        </>
    );
}

export function Projects() {
    return (
        <>
            <h1>Projects</h1>
            <ReviewProjects />
            <section id="samples">
                <Heading title="Sample projects" />
                <p className="muted mb-4">
                    Play a demo mix and see who worked on it. Samples are read-only.
                </p>
                <ProjectGrid />
            </section>
        </>
    );
}

export function Recent() {
    const recent = useRecent();
    return (
        <>
            <h1>Recently played</h1>
            <TrackGrid items={recent} />
        </>
    );
}

const libraryFilters = {
    all: "All tracks",
    liked: "Liked",
    local: "Local previews",
    private: "Private uploads",
} as const;
type LibraryFilter = keyof typeof libraryFilters;

export function Library() {
    const { open } = useHubActions();
    const library = useLibrary();
    const likes = useLikes();
    const { account, configured } = useAccount();
    const [filter, setFilter] = useState<LibraryFilter>("all");
    const items = library.filter((track) => {
        if (filter === "all") return true;
        if (filter === "liked") return likes.includes(track.id);
        return trackSource(track) === filter;
    });
    return (
        <>
            <h1>My Library</h1>
            <div className="mb-5 flex flex-wrap gap-2">
                {(Object.keys(libraryFilters) as LibraryFilter[]).map((key) => (
                    <Button
                        key={key}
                        onClick={() => setFilter(key)}
                        aria-pressed={filter === key}
                        variant={filter === key ? "default" : "ghost"}
                    >
                        {libraryFilters[key]}
                    </Button>
                ))}
            </div>
            <div className="mb-6 flex flex-wrap items-center gap-4">
                {filter === "local" && (
                    <>
                        <Button variant="outline" onClick={() => open({ kind: "upload", source: "local" })}>
                            <Upload size={16} /> Preview a file
                        </Button>
                        <p className="muted">Previews stay in this tab and clear on reload or account change.</p>
                    </>
                )}
                {filter === "private" && (
                    <>
                        {account ? (
                            <Button variant="outline" onClick={() => open({ kind: "upload", source: "private" })}>
                                <Upload size={16} /> Upload privately
                            </Button>
                        ) : configured ? (
                            <Button variant="outline" onClick={() => open({ kind: "account" })}>
                                Sign in for private uploads
                            </Button>
                        ) : null}
                        <p className="muted">
                            {account || configured
                                ? "Only you can access your private uploads across devices."
                                : "Private uploads are unavailable in this demo."}
                        </p>
                    </>
                )}
                <p className="muted">
                    Find shared mixes in your{" "}
                    <Link href="/projects" className="text-primary-light hover:underline">
                        private review workspaces
                    </Link>.
                </p>
            </div>
            {items.length > 0 ? (
                <TrackGrid items={items} />
            ) : (
                <p className="muted">
                    {filter === "liked"
                        ? "Tap the heart on a track to save it here."
                        : filter === "local"
                          ? "No local previews in this tab."
                          : "No private uploads yet."}
                </p>
            )}
        </>
    );
}
