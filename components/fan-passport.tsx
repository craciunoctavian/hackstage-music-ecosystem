"use client";

import { useId, useState, type FormEvent } from "react";
import {
    CalendarDays,
    Check,
    Download,
    Heart,
    Music2,
    Play,
    Stamp,
    Trash2,
    Users,
} from "lucide-react";
import {
    discoveryCatalog,
    parseDiscoveryState,
    type DiscoveryAction,
    type DiscoverySong,
    type DiscoveryState,
} from "@/lib/discovery";
import { artists } from "@/lib/music";
import { Avatar, Cover } from "./tracks";
import { Button } from "./ui/button";

function localDate(date: Date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
    ].join("-");
}

function receiptTime(value: string) {
    return (
        new Intl.DateTimeFormat("en-GB", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "UTC",
        }).format(new Date(value)) + " UTC"
    );
}

const inputClass =
    "min-h-11 w-full rounded-xl border border-white/15 bg-black/20 px-3 py-2 text-sm text-white placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-light";

export function FanPassport({
    state,
    onAction,
    onListen,
}: {
    state: DiscoveryState;
    onAction: (action: DiscoveryAction) => void;
    onListen: (song: DiscoverySong) => void;
}) {
    const id = useId();
    const local = parseDiscoveryState(state);
    const [artist, setArtist] = useState("");
    const [title, setTitle] = useState("");
    const [date, setDate] = useState("");
    const [today] = useState(() => localDate(new Date()));
    const [formError, setFormError] = useState("");
    const [notice, setNotice] = useState("");
    const [exportError, setExportError] = useState("");
    const receipts = local.discoveries
        .flatMap((receipt) => {
            const song = discoveryCatalog.find(
                (item) => item.track.id === receipt.trackId,
            );
            return song ? [{ ...receipt, song }] : [];
        })
        .sort(
            (a, b) => Date.parse(b.discoveredAt) - Date.parse(a.discoveredAt),
        );

    function exportPassport() {
        setExportError("");
        try {
            const payload = {
                version: 1,
                exportedAt: new Date().toISOString(),
                scope: "Browser-local public demo records and self-reported notes. Unverified; not proof of discovery, attendance, purchase, or support transactions.",
                discoveries: receipts.map(
                    ({ trackId, discoveredAt, song }) => ({
                        trackId,
                        title: song.track.title,
                        primaryArtist: artists[song.track.credits[0]].name,
                        discoveredAt,
                    }),
                ),
                followedArtists: local.followedArtistIds.map((artistId) => ({
                    artistId,
                    name: artists[artistId].name,
                })),
                concerts: local.concerts.map((concert) => ({
                    ...concert,
                    selfReported: true,
                })),
                supportedReleases: discoveryCatalog
                    .filter((song) =>
                        local.supportedReleaseIds.includes(
                            Number(song.track.id),
                        ),
                    )
                    .map((song) => ({
                        trackId: song.track.id,
                        title: song.track.title,
                        primaryArtist: artists[song.track.credits[0]].name,
                        selfReported: true,
                    })),
            };
            const url = URL.createObjectURL(
                new Blob([JSON.stringify(payload, null, 2)], {
                    type: "application/json",
                }),
            );
            const link = document.createElement("a");
            link.href = url;
            link.download = "hackstage-fan-passport.json";
            document.body.appendChild(link);
            try {
                link.click();
            } finally {
                link.remove();
                window.setTimeout(() => URL.revokeObjectURL(url), 1000);
            }
        } catch {
            setExportError(
                "Could not download your passport. Please try again in this browser.",
            );
        }
    }

    function addConcert(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setNotice("");
        const cleanArtist = artist.trim();
        const cleanTitle = title.trim();
        if (
            !cleanArtist ||
            !cleanTitle ||
            artist.length > 120 ||
            title.length > 160 ||
            /\p{Cc}/u.test(artist + title)
        ) {
            setFormError(
                "Enter an artist (up to 120 characters) and a concert or venue (up to 160), without control characters.",
            );
            return;
        }
        const attended = new Date(date + "T00:00:00Z");
        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !Number.isFinite(attended.getTime()) ||
            attended.toISOString().slice(0, 10) !== date ||
            date < "0001-01-01" ||
            date > localDate(new Date())
        ) {
            setFormError("Choose a valid attendance date on or before today.");
            return;
        }
        if (local.concerts.length >= 50) {
            setFormError(
                "Your passport holds 50 concert notes. Remove one before adding another.",
            );
            return;
        }
        onAction({
            type: "concert",
            concert: {
                id: crypto.randomUUID(),
                artist: cleanArtist,
                title: cleanTitle,
                date,
            },
        });
        setArtist("");
        setTitle("");
        setDate("");
        setFormError("");
        setNotice("Self-reported concert added to your local passport.");
    }

    return (
        <section
            aria-labelledby={`${id}-heading`}
            className="min-w-0 space-y-6 rounded-2xl border border-white/10 bg-gradient-to-br from-primary/10 to-white/[0.02] p-4 sm:p-6"
        >
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 space-y-2">
                    <h2
                        id={`${id}-heading`}
                        className="flex items-center gap-2 text-xl font-semibold tracking-tight"
                    >
                        <Stamp
                            aria-hidden="true"
                            className="size-5 text-primary-light"
                        />
                        Fan passport
                    </h2>
                    <p className="max-w-xl text-sm text-muted-foreground">
                        Your local listening receipts, follows, and
                        self-reported memories. Not verified discovery proof or
                        an early-listener ranking.
                    </p>
                </div>
                <Button
                    type="button"
                    variant="outline"
                    onClick={exportPassport}
                    aria-describedby={`${id}-export-note`}
                >
                    <Download aria-hidden="true" size={16} />
                    Export passport
                </Button>
            </div>
            <p
                id={`${id}-export-note`}
                className="text-xs text-muted-foreground"
            >
                JSON includes your entered concert notes. Records stay in this
                browser unless you export and share them.
            </p>
            {exportError && (
                <p role="alert" className="text-sm text-rose-300">
                    {exportError}
                </p>
            )}

            <dl className="grid grid-cols-3 gap-2 rounded-xl border border-white/10 bg-black/15 p-3 text-center">
                {[
                    ["Track receipts", receipts.length],
                    ["Artists followed", local.followedArtistIds.length],
                    ["Concert notes", local.concerts.length],
                ].map(([label, count]) => (
                    <div key={label} className="min-w-0">
                        <dt className="text-xs text-muted-foreground">
                            {label}
                        </dt>
                        <dd className="mt-1 text-xl font-semibold tabular-nums text-primary-light">
                            {count}
                        </dd>
                    </div>
                ))}
            </dl>

            <div className="space-y-3">
                <h3 className="flex items-center gap-2 font-semibold">
                    <Music2
                        aria-hidden="true"
                        size={17}
                        className="text-primary-light"
                    />
                    Discovered tracks
                </h3>
                <p className="text-xs text-muted-foreground">
                    First discovery timestamp recorded here, not the artist’s
                    release date or proof of a completed listen.
                </p>
                {receipts.length ? (
                    <ul className="max-h-96 space-y-2 overflow-y-auto p-1">
                        {receipts.map(({ song, trackId, discoveredAt }) => (
                            <li
                                key={trackId}
                                className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-black/15 p-3"
                            >
                                <span className="block size-11 shrink-0">
                                    <Cover track={song.track} />
                                </span>
                                <div className="min-w-0 flex-1 basis-28">
                                    <p className="break-words text-sm font-semibold">
                                        {song.track.title}
                                    </p>
                                    <p className="text-xs text-muted-foreground">
                                        Primary artist ·{" "}
                                        {artists[song.track.credits[0]].name}
                                    </p>
                                    <time
                                        dateTime={discoveredAt}
                                        className="mt-1 block text-xs text-muted-foreground"
                                    >
                                        {receiptTime(discoveredAt)}
                                    </time>
                                </div>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    className="size-11"
                                    aria-label={`Listen to ${song.track.title}`}
                                    onClick={() => onListen(song)}
                                >
                                    <Play aria-hidden="true" size={17} />
                                </Button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="rounded-xl border border-dashed border-white/15 p-4 text-sm text-muted-foreground">
                        No discoveries recorded yet. Explore a public demo in
                        the feed to start your passport.
                    </p>
                )}
            </div>

            <div className="space-y-3">
                <h3 className="flex items-center gap-2 font-semibold">
                    <Users
                        aria-hidden="true"
                        size={17}
                        className="text-primary-light"
                    />
                    Followed artists
                </h3>
                {local.followedArtistIds.length ? (
                    <ul className="flex flex-wrap gap-2">
                        {local.followedArtistIds.map((artistId) => (
                            <li
                                key={artistId}
                                className="flex items-center gap-2 rounded-full border border-white/10 bg-white/5 py-2 pl-2 pr-3"
                            >
                                <span className="block size-8 shrink-0">
                                    <Avatar id={artistId} />
                                </span>
                                <span className="text-sm">
                                    {artists[artistId].name}
                                </span>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    className="min-h-11 px-3 text-xs"
                                    aria-label={`Unfollow ${artists[artistId].name}`}
                                    onClick={() =>
                                        onAction({ type: "unfollow", artistId })
                                    }
                                >
                                    Unfollow
                                </Button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-sm text-muted-foreground">
                        No artists followed yet. Follow a catalog artist from
                        the discovery feed.
                    </p>
                )}
            </div>

            <div className="space-y-3 border-t border-white/10 pt-5">
                <h3 className="flex items-center gap-2 font-semibold">
                    <CalendarDays
                        aria-hidden="true"
                        size={17}
                        className="text-primary-light"
                    />
                    Concerts attended
                </h3>
                <p
                    id={`${id}-concert-help`}
                    className="text-xs text-muted-foreground"
                >
                    Self-reported notes only, not verified attendance. Up to 50
                    notes.
                </p>
                <form
                    onSubmit={addConcert}
                    aria-describedby={`${id}-concert-help`}
                    className="grid gap-3 sm:grid-cols-2"
                >
                    <label className="space-y-1.5 text-sm">
                        <span>Artist</span>
                        <input
                            name="artist"
                            value={artist}
                            onChange={(event) => setArtist(event.target.value)}
                            required
                            maxLength={120}
                            autoComplete="off"
                            className={inputClass}
                        />
                    </label>
                    <label className="space-y-1.5 text-sm">
                        <span>Concert or venue</span>
                        <input
                            name="concert"
                            value={title}
                            onChange={(event) => setTitle(event.target.value)}
                            required
                            maxLength={160}
                            autoComplete="off"
                            className={inputClass}
                        />
                    </label>
                    <label className="min-w-0 space-y-1.5 text-sm">
                        <span>Date attended</span>
                        <input
                            type="date"
                            name="date"
                            value={date}
                            onChange={(event) => setDate(event.target.value)}
                            required
                            min="0001-01-01"
                            max={today}
                            className={inputClass}
                        />
                    </label>
                    <div className="flex items-end">
                        <Button
                            type="submit"
                            variant="outline"
                            className="min-h-11 w-full"
                            disabled={local.concerts.length >= 50}
                        >
                            Add concert note
                        </Button>
                    </div>
                    {formError && (
                        <p
                            role="alert"
                            className="text-sm text-rose-300 sm:col-span-2"
                        >
                            {formError}
                        </p>
                    )}
                </form>
                <p role="status" className="text-xs text-primary-light">
                    {notice}
                </p>
                {local.concerts.length ? (
                    <ul className="max-h-72 space-y-2 overflow-y-auto p-1">
                        {[...local.concerts]
                            .sort((a, b) => b.date.localeCompare(a.date))
                            .map((concert) => (
                                <li
                                    key={concert.id}
                                    className="flex items-start gap-3 rounded-xl border border-white/10 bg-black/15 p-3"
                                >
                                    <div className="min-w-0 flex-1 space-y-1">
                                        <p className="break-words text-sm font-medium">
                                            {concert.title}
                                        </p>
                                        <p className="break-words text-xs text-muted-foreground">
                                            {concert.artist} ·{" "}
                                            <time dateTime={concert.date}>
                                                {concert.date.slice(0, 10)}
                                            </time>{" "}
                                            · Self-reported
                                        </p>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="size-11"
                                        aria-label={`Remove ${concert.title} on ${concert.date.slice(0, 10)}`}
                                        onClick={() => {
                                            onAction({
                                                type: "remove-concert",
                                                id: concert.id,
                                            });
                                            setNotice("Concert note removed.");
                                        }}
                                    >
                                        <Trash2 aria-hidden="true" size={16} />
                                    </Button>
                                </li>
                            ))}
                    </ul>
                ) : (
                    <p className="text-sm text-muted-foreground">
                        No concert notes yet. Add a show you attended.
                    </p>
                )}
            </div>

            <div className="space-y-3 border-t border-white/10 pt-5">
                <h3 className="flex items-center gap-2 font-semibold">
                    <Heart
                        aria-hidden="true"
                        size={17}
                        className="text-primary-light"
                    />
                    Supported releases
                </h3>
                <p
                    id={`${id}-support-help`}
                    className="text-xs text-muted-foreground"
                >
                    Mark or remove self-reported support for public catalog
                    demos. No purchase is recorded.
                </p>
                {!local.supportedReleaseIds.length && (
                    <p className="text-sm text-muted-foreground">
                        No releases marked supported yet.
                    </p>
                )}
                <ul
                    className="grid gap-2 sm:grid-cols-2"
                    aria-describedby={`${id}-support-help`}
                >
                    {discoveryCatalog.map((song) => {
                        const supported = local.supportedReleaseIds.includes(
                            Number(song.track.id),
                        );
                        return (
                            <li key={song.track.id}>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    aria-pressed={supported}
                                    className="h-auto min-h-14 w-full justify-start rounded-xl border border-white/10 px-3 py-3 text-left whitespace-normal"
                                    aria-label={`${supported ? "Remove support mark" : "Mark supported"}: ${song.track.title} by ${artists[song.track.credits[0]].name}, self-reported`}
                                    onClick={() =>
                                        onAction({
                                            type: supported
                                                ? "remove-support"
                                                : "support",
                                            trackId: Number(song.track.id),
                                        })
                                    }
                                >
                                    {supported ? (
                                        <Check
                                            aria-hidden="true"
                                            size={17}
                                            className="text-primary-light"
                                        />
                                    ) : (
                                        <Heart aria-hidden="true" size={17} />
                                    )}
                                    <span className="min-w-0">
                                        <span className="block break-words text-sm">
                                            {song.track.title}
                                        </span>
                                        <span className="block text-xs font-normal text-muted-foreground">
                                            {
                                                artists[song.track.credits[0]]
                                                    .name
                                            }{" "}
                                            ·{" "}
                                            {supported
                                                ? "Supported · self-reported · remove"
                                                : "Mark supported"}
                                        </span>
                                    </span>
                                </Button>
                            </li>
                        );
                    })}
                </ul>
                <p className="text-xs text-muted-foreground">
                    No tickets, merch, or payment integration. These notes and
                    marks do not verify attendance, purchases, or transactions.
                </p>
            </div>
        </section>
    );
}
