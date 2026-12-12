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
import { artists, byline, projects, tracks } from "@/lib/music";
import { useHub } from "./hub-context";
import { useAccount } from "./account";
import { Avatar, Cover, PlayIcon, TrackGrid } from "./tracks";
import { Button } from "./ui/button";
import { ReviewProjects } from "./review-projects";
import { RoleHome } from "./role-home";

function FeaturedProject() {
    const [index, setIndex] = useState(0);
    const { current, playing, play, open } = useHub();
    const { track } = projects[index];
    const active = playing && current === track;
    const change = (step: number) =>
        setIndex((index + step + projects.length) % projects.length);
    return (
        <section
            className={"hero slide-" + index}
            aria-label="Featured projects"
        >
            <div className="hero-text" aria-live="polite">
                <p className="eyebrow">
                    <AudioLines size={18} strokeWidth={2.5} />
                    Featured project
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
                        Open project <ArrowUpRight size={17} />
                    </Button>
                </div>
            </div>
            <div className="slide-controls">
                <button
                    aria-label="Previous project"
                    onClick={() => change(-1)}
                >
                    <ChevronLeft />
                </button>
                <button aria-label="Next project" onClick={() => change(1)}>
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
    const { open } = useHub();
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
    const { open } = useHub();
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
    const { recent, open } = useHub();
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
                <Heading title="Artists to discover" href="/explore" />
                <ArtistGrid preview />
            </section>
            <section>
                <Heading title="Sample projects" href="/projects" />
                <ProjectGrid />
            </section>
        </>
    );
}

export function Explore() {
    return (
        <>
            <h1>Explore</h1>
            <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary/20 bg-primary/5 p-5">
                <div>
                    <h2 className="text-lg font-semibold">
                        Find a sound that feels like you.
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Short hooks, mood discovery, and a passport for your
                        next favorite artists.
                    </p>
                </div>
                <Button asChild>
                    <Link href="/discover">
                        Try Fan Discovery <ArrowUpRight size={16} />
                    </Link>
                </Button>
            </section>
            <section>
                <Heading title="Artists to discover" />
                <ArtistGrid />
            </section>
            <section>
                <Heading title="Browse tracks" />
                <TrackGrid items={tracks} />
            </section>
        </>
    );
}

export function Projects() {
    return (
        <>
            <h1>Your projects</h1>
            <ReviewProjects />
            <section>
                <Heading title="Sample projects" />
                <p className="muted mb-4">
                    Demo catalog projects. These are separate from your private
                    review workspaces.
                </p>
                <ProjectGrid />
            </section>
        </>
    );
}

export function Recent() {
    const { recent } = useHub();
    return (
        <>
            <h1>Recently played</h1>
            <TrackGrid items={recent} />
        </>
    );
}

export function Library() {
    const { library, likes, open } = useHub();
    const { account, configured } = useAccount();
    const [filter, setFilter] = useState("All tracks");
    const items = library.filter(
        (t) =>
            filter === "All tracks" ||
            (filter === "Liked"
                ? likes.includes(t.id)
                : typeof t.id === "string"),
    );
    return (
        <>
            <h1>My library</h1>
            <div className="mb-6 flex flex-wrap gap-2">
                {["All tracks", "Liked", "Uploads"].map((f) => (
                    <Button
                        key={f}
                        onClick={() => setFilter(f)}
                        aria-pressed={filter === f}
                        variant={filter === f ? "default" : "ghost"}
                    >
                        {f}
                    </Button>
                ))}
            </div>
            {filter === "Uploads" && (
                <div className="mb-6 flex flex-wrap items-center gap-4">
                    <Button
                        variant="outline"
                        onClick={() => open({ kind: "upload" })}
                    >
                        <Upload size={16} />
                        Add audio
                    </Button>
                    <p className="muted">
                        {account
                            ? "Your uploads are private. Local previews stay in this tab."
                            : "Local previews last until you reload or close this tab."}
                    </p>
                    {configured && !account && (
                        <button
                            className="text-primary-light"
                            onClick={() => open({ kind: "account" })}
                        >
                            Sign in for private uploads
                        </button>
                    )}
                </div>
            )}
            {items.length > 0 ? (
                <TrackGrid items={items} />
            ) : (
                <p className="muted">
                    {filter === "Liked"
                        ? "Tap the heart on a track to save it here."
                        : "No audio added yet."}
                </p>
            )}
        </>
    );
}
