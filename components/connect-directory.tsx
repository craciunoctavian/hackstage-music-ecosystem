"use client";

import Link from "next/link";
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type FormEvent,
    type ReactNode,
} from "react";
import {
    ArrowRight,
    ArrowUpRight,
    AudioLines,
    Bookmark,
    Check,
    ChevronDown,
    CircleHelp,
    FileText,
    Globe2,
    MapPin,
    MessageSquare,
    Plus,
    Search,
    ShieldCheck,
    SlidersHorizontal,
    Sparkles,
    Users,
    Wrench,
    X,
} from "lucide-react";
import {
    emptyConnectFilters,
    sampleConnectListings,
    searchConnect,
    type ConnectDirectory,
    type ConnectFilters,
    type ConnectListing,
    type ConnectPublication,
    type ConnectResult,
} from "@/lib/connect";
import { ConnectError, connectRequest } from "@/lib/connect-client";
import { connectChanged } from "@/lib/connect-poll";
import { useAccount } from "./account";
import { useHubActions } from "./hub-context";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";
import "./connect.css";

const kinds = [
    { value: "all", label: "All connections", icon: Sparkles },
    { value: "person", label: "People", icon: Users },
    { value: "beat", label: "Beats", icon: AudioLines },
    { value: "brief", label: "Briefs", icon: FileText },
    { value: "service", label: "Services", icon: Wrench },
] as const;
const kindLabel = {
    person: "Professional",
    beat: "Cleared beat",
    brief: "Open brief",
    service: "Service",
};
const labelFor = {
    query: "Search",
    kind: "Type",
    role: "Role",
    genre: "Genre",
    language: "Language",
    location: "Location",
    budget: "Max budget",
    availability: "Availability",
    serviceType: "Service",
    savedOnly: "Saved",
};
const message = (cause: unknown) =>
    cause instanceof Error
        ? cause.message
        : "Couldn’t complete this action. Please try again.";
const demoDirectory: ConnectDirectory = {
    listings: sampleConnectListings,
    own: [],
    saved: [],
    dismissed: [],
    blocked: [],
    recommendations: [],
};
const eligibleExcerpts = (own: ConnectListing[]) =>
    own.filter(
        (listing) =>
            listing.approved &&
            !listing.hidden &&
            listing.cleared &&
            !!listing.excerpt,
    );

export function ConnectPage() {
    const { account, loading, sessionError, reload } = useAccount();
    if (loading)
        return (
            <div className="co-root co-empty" role="status">
                Loading Connect…
            </div>
        );
    if (sessionError)
        return (
            <div className="co-root co-notice" role="alert">
                <p>{sessionError}</p>
                <Button variant="outline" onClick={() => void reload()}>
                    Retry account
                </Button>
            </div>
        );
    return <Directory key={account?.id || "guest"} accountId={account?.id} />;
}

function Directory({ accountId }: { accountId?: string }) {
    const { open } = useHubActions();
    const [data, setData] = useState<ConnectDirectory | null>(
        accountId ? null : demoDirectory,
    );
    const [filters, setFilters] = useState<ConnectFilters>({
        ...emptyConnectFilters,
    });
    const [moreFilters, setMoreFilters] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [busy, setBusy] = useState(false);
    const [modal, setModal] = useState<"publish" | "manage" | null>(null);
    const [editing, setEditing] = useState<ConnectListing | null>(null);
    const [target, setTarget] = useState<ConnectListing | null>(null);
    const [blockTarget, setBlockTarget] = useState<ConnectListing | null>(null);
    const alive = useRef(false);
    const read = useRef<AbortController | null>(null);
    const write = useRef<AbortController | null>(null);
    const demo = !accountId;

    const reload = useCallback(async () => {
        if (!accountId) return;
        read.current?.abort();
        const task = new AbortController();
        read.current = task;
        try {
            const next = await connectRequest<ConnectDirectory>(
                accountId,
                "directory",
                {},
                task.signal,
            );
            if (alive.current && !task.signal.aborted) {
                setData(next);
                setError("");
            }
        } catch (cause) {
            if (alive.current && !task.signal.aborted) {
                setData(null);
                setTarget(null);
                setError(message(cause));
            }
        }
    }, [accountId]);

    useEffect(() => {
        alive.current = true;
        const start = window.setTimeout(() => void reload(), 0);
        const timer = window.setInterval(() => {
            if (!document.hidden) void reload();
        }, 10000);
        const focus = () => void reload();
        window.addEventListener("focus", focus);
        return () => {
            alive.current = false;
            read.current?.abort();
            write.current?.abort();
            clearTimeout(start);
            clearInterval(timer);
            window.removeEventListener("focus", focus);
        };
    }, [reload]);

    async function mutate<T = object>(
        action: string,
        values: object,
    ): Promise<T> {
        if (!accountId || write.current)
            throw new Error("Wait for the current action to finish.");
        const task = new AbortController();
        write.current = task;
        setBusy(true);
        try {
            const result = await connectRequest<T>(
                accountId,
                action,
                values,
                task.signal,
            );
            if (!alive.current || task.signal.aborted)
                throw new DOMException("Aborted", "AbortError");
            connectChanged(accountId);
            return result;
        } catch (cause) {
            if (
                cause instanceof ConnectError &&
                [401, 403, 404].includes(cause.status) &&
                alive.current
            ) {
                setTarget(null);
                void reload();
            }
            throw cause;
        } finally {
            if (write.current === task) write.current = null;
            if (alive.current) setBusy(false);
        }
    }

    async function preference(
        listingId: string,
        kind: "save" | "unsave" | "dismiss" | "restore",
    ) {
        if (busy || !data) return;
        setError("");
        try {
            if (!demo) await mutate("preference", { listingId, kind });
            if (!alive.current) return;
            setData(
                (old) =>
                    old && {
                        ...old,
                        saved:
                            kind === "save"
                                ? [
                                      ...old.saved.filter(
                                          (id) => id !== listingId,
                                      ),
                                      listingId,
                                  ]
                                : old.saved.filter((id) => id !== listingId),
                        dismissed:
                            kind === "dismiss"
                                ? [
                                      ...old.dismissed.filter(
                                          (id) => id !== listingId,
                                      ),
                                      listingId,
                                  ]
                                : old.dismissed.filter(
                                      (id) => id !== listingId,
                                  ),
                    },
            );
            setNotice(
                kind === "save"
                    ? "Saved for later."
                    : kind === "dismiss"
                      ? "Listing dismissed. You can restore it in your directory controls."
                      : "Directory preference updated.",
            );
            if (!demo) void reload();
        } catch (cause) {
            if (alive.current) setError(message(cause));
        }
    }

    async function block(userId: string, blocked: boolean) {
        try {
            if (!demo) await mutate("block", { userId, blocked });
            if (!alive.current) return;
            setData(
                (old) =>
                    old && {
                        ...old,
                        blocked: blocked
                            ? [...old.blocked, userId]
                            : old.blocked.filter((id) => id !== userId),
                    },
            );
            setBlockTarget(null);
            setNotice(
                blocked
                    ? "Account blocked. Discovery and conversations between you are unavailable."
                    : "Account unblocked.",
            );
            if (!demo) void reload();
        } catch (cause) {
            if (alive.current) setError(message(cause));
        }
    }

    const current = data || {
        ...demoDirectory,
        listings: [],
        saved: [],
        dismissed: [],
        blocked: [],
    };
    const results = searchConnect(
        current.listings,
        filters,
        current.saved,
        current.dismissed,
        current.blocked,
        current.recommendations,
    );
    const active = Object.entries(filters).filter(
        ([key, value]) => key !== "kind" && value !== "" && value !== false,
    );
    const options = (field: keyof ConnectListing) =>
        [
            ...new Set(
                current.listings
                    .map((listing) => listing[field])
                    .filter(
                        (value): value is string =>
                            typeof value === "string" && !!value,
                    ),
            ),
        ].sort();
    const set = <K extends keyof ConnectFilters>(
        key: K,
        value: ConnectFilters[K],
    ) => setFilters((old) => ({ ...old, [key]: value }));
    function showPublisher(listing?: ConnectListing) {
        if (demo) {
            open({ kind: "account" });
            return;
        }
        setEditing(listing || null);
        setModal("publish");
    }

    return (
        <div className="co-root">
            <div className="co-heading">
                <div>
                    <p className="co-eyebrow">
                        <span /> YOUR NEXT CHAPTER STARTS WITH A CONNECTION
                    </p>
                    <h1>
                        Good music starts with <em>good people.</em>
                    </h1>
                    <p className="co-muted">
                        Find your next collaborator. Discover a new possibility.
                        Make something that matters.
                    </p>
                </div>
                <Button variant="outline" asChild>
                    <Link href="/messages">
                        <MessageSquare size={16} /> Messages{" "}
                        <ArrowUpRight size={15} />
                    </Link>
                </Button>
            </div>

            <div className="co-hero">
                <div className="co-hero-copy">
                    <p className="co-eyebrow">
                        <Users size={14} /> THE PROFESSIONAL DIRECTORY
                    </p>
                    <h2>
                        Your sound.
                        <br />
                        Your people.
                        <br />
                        <span>Your next move.</span>
                    </h2>
                    <p>
                        A vocalist for your beat. An engineer for your mix.
                        <br className="co-desktop" /> The right conversation can
                        change everything.
                    </p>
                    <Button onClick={() => showPublisher()}>
                        <Plus size={16} /> Create a listing
                    </Button>
                    <span className="co-hero-foot">
                        <ShieldCheck size={13} /> Share a brief, not your
                        private workspace.
                    </span>
                </div>
                <div className="co-orbit" aria-hidden="true">
                    <div className="co-orbit-ring co-ring-one" />
                    <div className="co-orbit-ring co-ring-two" />
                    <div className="co-orbit-core">
                        <AudioLines size={44} />
                    </div>
                    <div className="co-orbit-note co-note-one">
                        <span>
                            <AudioLines size={19} />
                        </span>
                        <div>
                            Producer<small>The next great beat</small>
                        </div>
                        <i />
                    </div>
                    <div className="co-orbit-note co-note-two">
                        <span>
                            <Users size={19} />
                        </span>
                        <div>
                            Artist<small>A voice with a vision</small>
                        </div>
                        <i />
                    </div>
                    <div className="co-orbit-note co-note-three">
                        <span>
                            <SlidersHorizontal size={19} />
                        </span>
                        <div>
                            Sound engineer
                            <small>Every detail, considered</small>
                        </div>
                        <i />
                    </div>
                    <div className="co-orbit-dot co-dot-one" />
                    <div className="co-orbit-dot co-dot-two" />
                </div>
            </div>

            <div className="co-discovery-note">
                <span className="co-note-icon">
                    <Sparkles size={18} />
                </span>
                <div>
                    <b>Real connections. No made-up match scores.</b>
                    <p>
                        {current.recommendations.length
                            ? "DNA candidate reasons are combined with your factual filters. Visibility and availability still come first."
                            : "Explore by role, sound and availability while Music DNA recommendations are being connected."}
                    </p>
                </div>
                <Link href="/music-dna">
                    Explore Music DNA <ArrowUpRight size={14} />
                </Link>
            </div>

            {demo && (
                <div className="co-demo-banner">
                    <span className="co-pill">DEMO DIRECTORY</span>
                    <p>
                        Fictional listings. Save, dismiss and block are a
                        preview for this visit. Sign in for real listings and
                        introductions.
                    </p>
                    <button onClick={() => open({ kind: "account" })}>
                        Sign in <ArrowRight size={14} />
                    </button>
                </div>
            )}

            <div className="co-tabs-row">
                <div className="co-tabs" aria-label="Listing type">
                    {kinds.map(({ value, label, icon: Icon }) => (
                        <button
                            key={value}
                            aria-pressed={filters.kind === value}
                            onClick={() => set("kind", value)}
                        >
                            <Icon size={16} />
                            {label}
                            {value === filters.kind && (
                                <span>{results.length}</span>
                            )}
                        </button>
                    ))}
                </div>
                <button
                    className={
                        "co-save-tab" +
                        (filters.savedOnly ? " co-selected" : "")
                    }
                    aria-pressed={filters.savedOnly}
                    onClick={() => set("savedOnly", !filters.savedOnly)}
                >
                    <Bookmark size={16} /> Saved{" "}
                    <span>{current.saved.length}</span>
                </button>
            </div>

            <div className="co-search-row">
                <label className="co-search">
                    <Search size={19} />
                    <input
                        placeholder="Search people, skills, sounds or opportunities…"
                        aria-label="Search the professional directory"
                        value={filters.query}
                        onChange={(e) => set("query", e.target.value)}
                    />
                    <kbd>CONNECT</kbd>
                </label>
                <button
                    className="co-filter-toggle"
                    aria-expanded={moreFilters}
                    onClick={() => setMoreFilters(!moreFilters)}
                >
                    <SlidersHorizontal size={17} /> Filters{" "}
                    {active.length > 0 && <span>{active.length}</span>}
                    <ChevronDown size={15} />
                </button>
            </div>
            <div className="co-filters">
                <Facet
                    label="Role"
                    value={filters.role}
                    values={options("role")}
                    onChange={(value) => set("role", value)}
                />
                <Facet
                    label="Genre"
                    value={filters.genre}
                    values={options("genre")}
                    onChange={(value) => set("genre", value)}
                />
                <Facet
                    label="Language"
                    value={filters.language}
                    values={options("language")}
                    onChange={(value) => set("language", value)}
                />
                <Facet
                    label="Availability"
                    value={filters.availability}
                    values={["available", "limited", "unavailable"]}
                    onChange={(value) => set("availability", value)}
                />
                {moreFilters && (
                    <>
                        <Facet
                            label="Location"
                            value={filters.location}
                            values={options("location")}
                            onChange={(value) => set("location", value)}
                        />
                        <Facet
                            label="Service type"
                            value={filters.serviceType}
                            values={options("service_type")}
                            onChange={(value) => set("serviceType", value)}
                        />
                        <label className="co-budget">
                            Max budget · USD
                            <input
                                type="number"
                                min="0"
                                max="1000000000"
                                placeholder="Any"
                                value={filters.budget}
                                onChange={(e) => set("budget", e.target.value)}
                            />
                        </label>
                    </>
                )}
                <button
                    className="co-text-button co-controls"
                    onClick={() => setModal("manage")}
                >
                    Directory controls
                </button>
            </div>
            {active.length > 0 && (
                <div className="co-filter-chips" aria-label="Active filters">
                    {active.map(([key, value]) => (
                        <button
                            key={key}
                            onClick={() =>
                                set(
                                    key as keyof ConnectFilters,
                                    key === "savedOnly" ? false : "",
                                )
                            }
                            aria-label={`Remove ${labelFor[key as keyof ConnectFilters]} filter`}
                        >
                            {labelFor[key as keyof ConnectFilters]}
                            {value !== true && `: ${value}`}
                            <X size={12} />
                        </button>
                    ))}
                    <button
                        onClick={() => setFilters({ ...emptyConnectFilters })}
                    >
                        Clear all
                    </button>
                </div>
            )}

            {error && (
                <div className="co-notice" role="alert">
                    <p>{error}</p>
                    <button
                        className="co-text-button"
                        onClick={() => void reload()}
                    >
                        Retry
                    </button>
                </div>
            )}
            <p className="co-status" role="status">
                {notice}
            </p>
            <div className="co-results-heading">
                <div>
                    <h2>
                        {filters.savedOnly
                            ? "Your saved connections"
                            : filters.kind === "beat"
                              ? "A beat looking for a voice"
                              : filters.kind === "brief"
                                ? "A brief looking for your talent"
                                : "Find your next connection"}
                    </h2>
                    <p className="co-muted">
                        {results.length} {demo ? "demo " : ""}
                        {results.length === 1 ? "listing" : "listings"} ·{" "}
                        {filters.budget
                            ? "Only published rates within budget"
                            : "Factual filters, not similarity percentages"}
                    </p>
                </div>
                <span className="co-sort">
                    {demo ? "Preview" : "Latest approved listings"}
                </span>
            </div>
            {!data && !error ? (
                <div className="co-empty" role="status">
                    Loading approved listings…
                </div>
            ) : results.length ? (
                <div className="co-grid">
                    {results.map((result) => (
                        <DirectoryCard
                            key={result.listing.id}
                            result={result}
                            saved={current.saved.includes(result.listing.id)}
                            disabled={busy}
                            demo={demo}
                            onSave={() =>
                                void preference(
                                    result.listing.id,
                                    current.saved.includes(result.listing.id)
                                        ? "unsave"
                                        : "save",
                                )
                            }
                            onDismiss={() =>
                                void preference(result.listing.id, "dismiss")
                            }
                            onBlock={() => setBlockTarget(result.listing)}
                            onIntroduce={() =>
                                demo
                                    ? open({ kind: "account" })
                                    : setTarget(result.listing)
                            }
                        />
                    ))}
                </div>
            ) : (
                <div className="co-empty">
                    <span className="co-empty-icon">
                        <Search size={28} />
                    </span>
                    <h3>
                        {data && !current.listings.length && !demo
                            ? "Be part of the first connections."
                            : "Let’s open up the possibilities."}
                    </h3>
                    <p>
                        {!demo && !current.listings.length
                            ? "No approved listings are available yet. Create an opt-in listing for review, or check your directory controls."
                            : "No listings match these filters. Remove a filter above or start fresh. Missing rates and languages never count as a match."}
                    </p>
                    <div className="co-inline">
                        <Button
                            variant="outline"
                            onClick={() =>
                                setFilters({ ...emptyConnectFilters })
                            }
                        >
                            Clear filters
                        </Button>
                        <Button
                            variant="ghost"
                            onClick={() => setModal("manage")}
                        >
                            Manage dismissed & blocked
                        </Button>
                    </div>
                </div>
            )}

            <div className="co-bottom-note">
                <ShieldCheck size={18} />
                <p>
                    An introduction is just a conversation starter. Your files
                    and projects stay private.
                    <br />
                    <b>Project access always needs a separate invitation.</b>
                </p>
                <Link href="/alerts">
                    Manage alerts <ArrowUpRight size={14} />
                </Link>
            </div>

            {target && accountId && (
                <IntroductionForm
                    key={target.id}
                    listing={target}
                    own={current.own}
                    busy={busy}
                    submit={async (values) => {
                        const result = await mutate<{ requestId: string }>(
                            "introduce",
                            values,
                        );
                        if (alive.current) {
                            setTarget(null);
                            setNotice(
                                "Introduction sent. You can track or cancel it in Messages. It expires in 7 days.",
                            );
                        }
                        return result;
                    }}
                    close={() => setTarget(null)}
                />
            )}
            {modal === "publish" && accountId && (
                <PublishForm
                    key={editing?.id || "new"}
                    initial={editing}
                    busy={busy}
                    close={() => setModal(null)}
                    submit={async (listing) => {
                        await mutate("publish", { listing });
                        if (alive.current) {
                            setModal(null);
                            setNotice(
                                "Listing submitted for approval. It is not visible to other people yet.",
                            );
                            void reload();
                        }
                    }}
                />
            )}
            {modal === "manage" && (
                <Modal
                    title="Your directory controls"
                    close={() => setModal(null)}
                >
                    <div className="co-root co-modal-content">
                        <h3>Your opt-in listings</h3>
                        <p className="co-muted">
                            One listing of each type. New listings and every
                            edit require moderator approval.
                        </p>
                        {current.own.map((listing) => (
                            <div
                                className="co-management-item"
                                key={listing.id}
                            >
                                <div>
                                    <b>{listing.title}</b>
                                    <small>
                                        {listing.hidden
                                            ? "Hidden"
                                            : listing.approved
                                              ? "Approved"
                                              : "Awaiting approval"}{" "}
                                        · {kindLabel[listing.kind]}
                                    </small>
                                </div>
                                <button
                                    className="co-text-button"
                                    onClick={() => showPublisher(listing)}
                                >
                                    Edit
                                </button>
                            </div>
                        ))}
                        <Button
                            variant="outline"
                            className="mt-3"
                            onClick={() => showPublisher()}
                        >
                            Create a listing
                        </Button>
                        <h3 className="mt-6">
                            Saved listings · {current.saved.length}
                        </h3>
                        <p className="co-help">
                            Unavailable listings keep only their saved reference
                            here so you can remove them.
                        </p>
                        {current.saved.map((id, index) => (
                            <div className="co-management-item" key={id}>
                                <span>
                                    {current.listings.find(
                                        (listing) => listing.id === id,
                                    )?.title ||
                                        `Unavailable saved listing ${index + 1}`}
                                </span>
                                <button
                                    disabled={busy}
                                    className="co-text-button"
                                    onClick={() =>
                                        void preference(id, "unsave")
                                    }
                                >
                                    Unsave
                                </button>
                            </div>
                        ))}
                        <h3 className="mt-6">
                            Dismissed listings · {current.dismissed.length}
                        </h3>
                        {current.dismissed.length ? (
                            current.dismissed.map((id, index) => (
                                <div className="co-management-item" key={id}>
                                    <span>Dismissed listing {index + 1}</span>
                                    <button
                                        disabled={busy}
                                        className="co-text-button"
                                        onClick={() =>
                                            void preference(id, "restore")
                                        }
                                    >
                                        Restore
                                    </button>
                                </div>
                            ))
                        ) : (
                            <p className="co-muted">No dismissed listings.</p>
                        )}
                        <h3 className="mt-6">
                            Blocked accounts · {current.blocked.length}
                        </h3>
                        <p className="co-help">
                            Blocking hides both sides in discovery and prevents
                            requests and thread access. Unblocking does not
                            resend cancelled requests.
                        </p>
                        {current.blocked.map((id, index) => (
                            <div className="co-management-item" key={id}>
                                <span>Blocked account {index + 1}</span>
                                <button
                                    disabled={busy}
                                    className="co-text-button"
                                    onClick={() => void block(id, false)}
                                >
                                    Unblock
                                </button>
                            </div>
                        ))}
                        {error && (
                            <p className="co-error" role="alert">
                                {error}
                            </p>
                        )}
                    </div>
                </Modal>
            )}
            {blockTarget && (
                <Modal
                    title={`Block ${blockTarget.display_name}?`}
                    close={() => setBlockTarget(null)}
                >
                    <div className="co-root co-modal-content">
                        <p className="co-muted">
                            You won’t see each other in discovery or be able to
                            send introductions or access conversations. Pending
                            requests will be cancelled. Project membership is
                            not changed.
                        </p>
                        {error && (
                            <p className="co-error" role="alert">
                                {error}
                            </p>
                        )}
                        <div className="co-inline mt-5">
                            <Button
                                disabled={busy}
                                onClick={() =>
                                    void block(blockTarget.owner_id, true)
                                }
                            >
                                Block account
                            </Button>
                            <Button
                                variant="ghost"
                                onClick={() => setBlockTarget(null)}
                            >
                                Keep connection
                            </Button>
                        </div>
                    </div>
                </Modal>
            )}
        </div>
    );
}

function Facet({
    label,
    value,
    values,
    onChange,
}: {
    label: string;
    value: string;
    values: string[];
    onChange: (value: string) => void;
}) {
    return (
        <label className="co-facet">
            <span className="sr-only">{label}</span>
            <select
                aria-label={label}
                value={value}
                onChange={(e) => onChange(e.target.value)}
            >
                <option value="">{label}</option>
                {value && !values.includes(value) && (
                    <option value={value}>{value}</option>
                )}
                {values.map((item) => (
                    <option key={item} value={item}>
                        {item}
                    </option>
                ))}
            </select>
            <ChevronDown size={13} />
        </label>
    );
}

function DirectoryCard({
    result: { listing, reasons, missing },
    saved,
    disabled,
    demo,
    onSave,
    onDismiss,
    onBlock,
    onIntroduce,
}: {
    result: ConnectResult;
    saved: boolean;
    disabled: boolean;
    demo: boolean;
    onSave: () => void;
    onDismiss: () => void;
    onBlock: () => void;
    onIntroduce: () => void;
}) {
    const Icon =
        listing.kind === "beat"
            ? AudioLines
            : listing.kind === "brief"
              ? FileText
              : listing.kind === "service"
                ? Wrench
                : Users;
    const initials = listing.display_name
        .split(" ")
        .map((part) => part[0])
        .slice(0, 2)
        .join("");
    return (
        <article className={`co-card co-kind-${listing.kind}`}>
            <div className="co-card-top">
                <span className="co-kind-label">
                    <Icon size={13} />
                    {kindLabel[listing.kind]}
                </span>
                <button
                    disabled={disabled}
                    className="co-bookmark"
                    aria-label={`${saved ? "Unsave" : "Save"} ${listing.title}`}
                    aria-pressed={saved}
                    onClick={onSave}
                >
                    <Bookmark
                        size={18}
                        fill={saved ? "currentColor" : "none"}
                    />
                </button>
            </div>
            <div className="co-person-row">
                <span className="co-avatar" aria-hidden="true">
                    {listing.kind === "person" || listing.kind === "service" ? (
                        initials
                    ) : (
                        <Icon size={28} />
                    )}
                </span>
                <div>
                    <h3>{listing.display_name}</h3>
                    <span>{listing.role || "Role not provided"}</span>
                </div>
                <span
                    title={
                        demo
                            ? "Approved demo listing"
                            : "Approved opt-in listing"
                    }
                    className="co-approved"
                >
                    <ShieldCheck size={17} />
                    <span className="sr-only">Approved listing</span>
                </span>
            </div>
            <h4>{listing.title}</h4>
            <p className="co-description">{listing.description}</p>
            <div className="co-card-tags">
                {listing.genre && <span>{listing.genre}</span>}
                {listing.service_type && <span>{listing.service_type}</span>}
                <span className={`co-availability co-${listing.availability}`}>
                    <i />
                    {listing.availability === "available"
                        ? "Available"
                        : listing.availability === "limited"
                          ? "Limited availability"
                          : "Unavailable"}
                </span>
            </div>
            <div className="co-card-facts">
                <span>
                    <MapPin size={13} />
                    {listing.location || "Location not provided"}
                </span>
                <span>
                    <Globe2 size={13} />
                    {listing.language || "Language not provided"}
                </span>
            </div>
            <details className="co-why">
                <summary>
                    <CircleHelp size={13} />
                    Why this connection?
                    <ChevronDown size={12} />
                </summary>
                <div>
                    <p>
                        Returned from an approved, opted-in listing using these
                        published facts:
                    </p>
                    <ul>
                        {reasons.map((reason) => (
                            <li key={reason}>
                                <Check size={12} />
                                {reason}
                            </li>
                        ))}
                    </ul>
                    <p className="co-missing">
                        {missing.length
                            ? `Missing: ${missing.join(" · ")}.`
                            : "All directory filter fields are provided."}{" "}
                        Similarity score not available.
                    </p>
                    {listing.excerpt && (
                        <blockquote>
                            <span>Approved text excerpt</span>
                            {listing.excerpt}
                        </blockquote>
                    )}
                </div>
            </details>
            <div className="co-card-bottom">
                <div className="co-rate">
                    {listing.rate === null ? (
                        <>
                            <b>Let’s discuss</b>
                            <span>Rate not provided</span>
                        </>
                    ) : (
                        <>
                            <b>${listing.rate.toLocaleString("en-US")}</b>
                            <span>
                                {listing.kind === "brief"
                                    ? "Published budget · USD"
                                    : "Listed rate · USD"}
                            </span>
                        </>
                    )}
                </div>
                <Button
                    variant="outline"
                    disabled={
                        disabled || listing.availability === "unavailable"
                    }
                    onClick={onIntroduce}
                >
                    Introduce yourself <ArrowUpRight size={14} />
                </Button>
            </div>
            <div className="co-card-secondary">
                <button disabled={disabled} onClick={onDismiss}>
                    Not for me
                </button>
                <button disabled={disabled} onClick={onBlock}>
                    Block account
                </button>
            </div>
        </article>
    );
}

function FormField({
    label,
    children,
}: {
    label: string;
    children: ReactNode;
}) {
    return (
        <label className="co-form-field">
            <span>{label}</span>
            {children}
        </label>
    );
}

function IntroductionForm({
    listing,
    own,
    busy,
    submit,
    close,
}: {
    listing: ConnectListing;
    own: ConnectListing[];
    busy: boolean;
    submit: (values: object) => Promise<{ requestId: string }>;
    close: () => void;
}) {
    const [error, setError] = useState("");
    const [excerpt, setExcerpt] = useState("");
    const [sending, setSending] = useState(false);
    const key = useRef<{ payload: string; key: string } | null>(null);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const approved = eligibleExcerpts(own);
    async function send(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || sending) return;
        const form = new FormData(event.currentTarget);
        const values = {
            listingId: listing.id,
            role: String(form.get("role")).trim(),
            scope: String(form.get("scope")).trim(),
            date: String(form.get("date")),
            budget: form.get("budget") ? Number(form.get("budget")) : null,
            excerpt:
                approved.find((item) => item.id === excerpt)?.excerpt || null,
        };
        const payload = JSON.stringify(values);
        if (key.current?.payload !== payload)
            key.current = { payload, key: crypto.randomUUID() };
        setSending(true);
        setError("");
        try {
            await submit({ ...values, requestKey: key.current.key });
        } catch (cause) {
            if (mounted.current) setError(message(cause));
        } finally {
            if (mounted.current) setSending(false);
        }
    }
    return (
        <Modal
            title={`Introduce yourself to ${listing.display_name}`}
            close={close}
        >
            <form className="co-root co-form" onSubmit={send}>
                <p className="co-muted">
                    Start with a little context. Only acceptance unlocks a
                    direct conversation. This does not share or invite anyone to
                    a project.
                </p>
                <FormField label="Your role">
                    <input
                        className="field"
                        name="role"
                        required
                        maxLength={80}
                        placeholder="e.g. Producer"
                        disabled={busy}
                    />
                </FormField>
                <FormField label="What would you like to make together?">
                    <textarea
                        className="field"
                        name="scope"
                        required
                        maxLength={2000}
                        rows={4}
                        placeholder="A short scope, deliverables and why you’re reaching out. Plain text only; no private links."
                        disabled={busy}
                    />
                </FormField>
                <div className="co-form-grid">
                    <FormField label="Proposed date">
                        <input
                            className="field"
                            name="date"
                            type="date"
                            required
                            disabled={busy}
                        />
                    </FormField>
                    <FormField label="Budget · USD (optional)">
                        <input
                            className="field"
                            name="budget"
                            type="number"
                            min="0"
                            max="1000000000"
                            step="0.01"
                            placeholder="To discuss"
                            disabled={busy}
                        />
                    </FormField>
                </div>
                <FormField label="Approved text excerpt (optional)">
                    <select
                        className="field"
                        value={excerpt}
                        disabled={busy}
                        onChange={(event) => setExcerpt(event.target.value)}
                    >
                        <option value="">No excerpt</option>
                        {approved.map((item) => (
                            <option key={item.id} value={item.id}>
                                {item.title}
                            </option>
                        ))}
                    </select>
                </FormField>
                {excerpt && (
                    <blockquote className="co-excerpt">
                        {approved.find((item) => item.id === excerpt)?.excerpt}
                    </blockquote>
                )}
                <p className="co-help">
                    Only your approved, rights-cleared directory text can be
                    attached. No audio, files or project links. Requests expire
                    after 7 days; up to 10 per day.
                </p>
                {error && (
                    <p className="co-error" role="alert">
                        {error}
                    </p>
                )}
                <Button disabled={busy || sending} type="submit">
                    <MessageSquare size={15} />
                    {sending ? "Sending…" : "Send introduction"}
                </Button>
            </form>
        </Modal>
    );
}

function PublishForm({
    initial,
    busy,
    submit,
    close,
}: {
    initial: ConnectListing | null;
    busy: boolean;
    submit: (listing: ConnectPublication) => Promise<void>;
    close: () => void;
}) {
    const [kind, setKind] = useState<ConnectListing["kind"]>(
        initial?.kind || "person",
    );
    const [error, setError] = useState("");
    const [sending, setSending] = useState(false);
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    async function publish(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (busy || sending) return;
        const form = new FormData(event.currentTarget);
        const text = (name: string) => String(form.get(name) || "").trim();
        setError("");
        setSending(true);
        try {
            await submit({
                kind,
                title: text("title"),
                description: text("description"),
                role: text("role"),
                genre: text("genre"),
                language: text("language"),
                location: text("location"),
                service_type: text("service_type"),
                rate: text("rate") ? Number(text("rate")) : null,
                availability: text(
                    "availability",
                ) as ConnectListing["availability"],
                hidden: form.get("hidden") === "on",
                cleared: form.get("cleared") === "on",
                excerpt: text("excerpt") || null,
            });
        } catch (cause) {
            if (mounted.current) setError(message(cause));
        } finally {
            if (mounted.current) setSending(false);
        }
    }
    return (
        <Modal
            title={initial ? "Edit your listing" : "Make your next connection"}
            close={close}
        >
            <form className="co-root co-form" onSubmit={publish}>
                <p className="co-muted">
                    Share only what you want people to discover. One listing per
                    type; submitting replaces your existing listing of that type
                    and requires approval again.
                </p>
                <FormField label="Listing type">
                    <select
                        className="field"
                        value={kind}
                        disabled={busy || !!initial}
                        onChange={(e) =>
                            setKind(e.target.value as ConnectListing["kind"])
                        }
                    >
                        {kinds
                            .filter((item) => item.value !== "all")
                            .map((item) => (
                                <option key={item.value} value={item.value}>
                                    {item.label}
                                </option>
                            ))}
                    </select>
                </FormField>
                <FormField
                    label={
                        kind === "person"
                            ? "Professional headline"
                            : kind === "brief"
                              ? "What are you looking for?"
                              : "Listing title"
                    }
                >
                    <input
                        className="field"
                        name="title"
                        defaultValue={initial?.title}
                        required
                        maxLength={120}
                        placeholder={
                            kind === "brief"
                                ? "Looking for an engineer for a soul single"
                                : "A little about what you bring"
                        }
                        disabled={busy}
                    />
                </FormField>
                <FormField label="Public description">
                    <textarea
                        className="field"
                        name="description"
                        defaultValue={initial?.description}
                        rows={3}
                        maxLength={2000}
                        placeholder="Describe your work, service or opportunity. No files or private project links."
                        disabled={busy}
                    />
                </FormField>
                <div className="co-form-grid">
                    {(
                        [
                            [
                                "role",
                                kind === "brief"
                                    ? "Role you’re seeking"
                                    : "Professional role",
                                80,
                            ],
                            ["genre", "Genre", 80],
                            ["language", "Working language", 80],
                            ["location", "Location", 120],
                            ["service_type", "Service type (e.g. Mixing)", 80],
                        ] as const
                    ).map(([name, label, max]) => (
                        <FormField key={name} label={label}>
                            <input
                                className="field"
                                name={name}
                                defaultValue={initial?.[name]}
                                maxLength={max}
                                disabled={busy}
                            />
                        </FormField>
                    ))}
                    <FormField
                        label={
                            kind === "brief"
                                ? "Budget · USD (optional)"
                                : "Rate · USD (optional)"
                        }
                    >
                        <input
                            className="field"
                            type="number"
                            name="rate"
                            defaultValue={initial?.rate ?? ""}
                            min="0"
                            max="1000000000"
                            step="0.01"
                            disabled={busy}
                        />
                    </FormField>
                </div>
                <FormField label="Availability">
                    <select
                        className="field"
                        name="availability"
                        defaultValue={initial?.availability || "available"}
                        disabled={busy}
                    >
                        <option value="available">Available</option>
                        <option value="limited">Limited availability</option>
                        <option value="unavailable">Unavailable</option>
                    </select>
                </FormField>
                <FormField label="Text excerpt for approval (optional)">
                    <textarea
                        className="field"
                        name="excerpt"
                        defaultValue={initial?.excerpt || ""}
                        maxLength={500}
                        rows={2}
                        placeholder="Short public text only. No links, filenames, identifiers or private material."
                        disabled={busy}
                    />
                </FormField>
                <label className="co-checkbox">
                    <input
                        name="cleared"
                        type="checkbox"
                        defaultChecked={initial?.cleared}
                        required={kind === "beat"}
                        disabled={busy}
                    />
                    <span>
                        I have the rights to share this{" "}
                        {kind === "beat"
                            ? "beat and its description"
                            : "text excerpt"}
                        . Required for beats and excerpts.
                    </span>
                </label>
                <label className="co-checkbox">
                    <input
                        name="hidden"
                        type="checkbox"
                        defaultChecked={initial?.hidden}
                        disabled={busy}
                    />
                    <span>Keep this listing hidden from discovery.</span>
                </label>
                <p className="co-help">
                    Submitting opts this listing into professional discovery
                    after approval, unless hidden. Your private projects are
                    never included. These are text listings, not audio
                    publishing or licensing permissions.
                </p>
                {error && (
                    <p className="co-error" role="alert">
                        {error}
                    </p>
                )}
                <Button disabled={busy || sending} type="submit">
                    <ShieldCheck size={16} />
                    {sending ? "Submitting…" : "Submit for approval"}
                </Button>
            </form>
        </Modal>
    );
}
