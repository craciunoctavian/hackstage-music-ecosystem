"use client";

import Link from "next/link";
import {
    useCallback,
    useEffect,
    useId,
    useRef,
    useState,
    type FormEvent,
} from "react";
import {
    ArrowLeft,
    Check,
    Download,
    FolderLock,
    GitCompareArrows,
    Play,
    Plus,
    Send,
    ShieldCheck,
    Upload,
    X,
} from "lucide-react";
import { addAudio } from "@/lib/hub-client";
import { validFile } from "@/lib/cloud";
import type { Track } from "@/lib/music";
import { ReviewError, reviewRequest, reviewTrack } from "@/lib/review-client";
import {
    canDeliver,
    canResolve,
    canReview,
    latestSplit,
    splitAccepted,
    validMarker,
    validSplit,
    type ReviewComment,
    type ReviewMember,
    type ReviewRole,
    type ReviewVersion,
    type ReviewWorkspace,
    type SplitEntry,
    type SplitKind,
    type SplitRevision,
} from "@/lib/review";
import { useAccount } from "./account";
import { useHub } from "./hub-context";
import { ReviewWaveform, reviewTime } from "./review-waveform";
import { PluginCard, RecommendationsPanel, VersionAssets } from "./studio-panels";
import type { StudioPreset } from "@/lib/studio";
import { Button } from "./ui/button";
import "./review.css";

type Mutate = (action: string, values: object) => Promise<void>;
const ignore = () => {};
const date = (value: string) => new Date(value).toLocaleString();
const message = (error: unknown) =>
    error instanceof Error
        ? error.message
        : "The request could not be completed.";
const roleOptions = ["editor", "reviewer", "listener"] as const;

export function ReviewWorkspaceView({ projectId }: { projectId: string }) {
    const { account, configured } = useAccount();
    const { open } = useHub();
    if (!account)
        return (
            <section className="review-root review-panel">
                <Link href="/projects" className="review-back">
                    <ArrowLeft size={16} /> Projects
                </Link>
                <h1>Private review workspace</h1>
                <p className="review-muted">
                    Sign in with a member account to hear shared mixes and read
                    feedback in this workspace.
                </p>
                <Button onClick={() => open({ kind: "account" })}>
                    {configured
                        ? "Sign in"
                        : "Account setup & sign-in"}
                </Button>
            </section>
        );
    return (
        <Workspace
            key={`${account.id}:${projectId}`}
            accountId={account.id}
            projectId={projectId}
        />
    );
}

function Workspace({
    projectId,
    accountId,
}: {
    projectId: string;
    accountId: string;
}) {
    const { stopReview, reviewPlay, current } = useHub();
    const [workspace, setWorkspace] = useState<ReviewWorkspace | null>(null);
    const [error, setError] = useState("");
    const [denied, setDenied] = useState(false);
    const [busy, setBusy] = useState("");
    const [selectedId, setSelectedId] = useState("");
    const [synced, setSynced] = useState("");
    const [presetSeed, setPresetSeed] = useState<{ preset: StudioPreset; name: string; at: number } | null>(null);
    const alive = useRef(false);
    const read = useRef<AbortController | null>(null);
    const write = useRef<AbortController | null>(null);
    const stop = useRef(stopReview);
    useEffect(() => {
        stop.current = stopReview;
    }, [stopReview]);

    const clearAccess = useCallback(() => {
        read.current?.abort();
        setWorkspace(null);
        setDenied(true);
        stop.current(projectId);
    }, [projectId]);

    const reload = useCallback(async () => {
        if (!alive.current || write.current) return;
        read.current?.abort();
        const task = new AbortController();
        read.current = task;
        try {
            const next = await reviewRequest<ReviewWorkspace>(
                accountId,
                "workspace",
                { projectId },
                task.signal,
            );
            if (task.signal.aborted || !alive.current) return;
            setWorkspace(next);
            setSelectedId(
                (previous) =>
                    previous ||
                    next.project.latest_version_id ||
                    next.versions.at(-1)?.id ||
                    "",
            );
            setDenied(false);
            setSynced(new Date().toLocaleTimeString());
        } catch (cause) {
            if (task.signal.aborted || !alive.current) return;
            if (
                cause instanceof ReviewError &&
                [401, 403, 404].includes(cause.status)
            )
                clearAccess();
            setError(message(cause));
        }
    }, [accountId, projectId, clearAccess]);

    useEffect(() => {
        alive.current = true;
        const initial = window.setTimeout(() => void reload(), 0);
        const timer = window.setInterval(() => {
            if (!document.hidden) void reload();
        }, 10000);
        const focus = () => {
            void reload();
        };
        window.addEventListener("focus", focus);
        return () => {
            alive.current = false;
            read.current?.abort();
            write.current?.abort();
            clearTimeout(initial);
            clearInterval(timer);
            window.removeEventListener("focus", focus);
        };
    }, [reload]);

    const mutate: Mutate = async (action, values) => {
        if (write.current || !alive.current)
            throw new Error("Another change is in progress.");
        read.current?.abort();
        const task = new AbortController();
        write.current = task;
        setBusy(action);
        setError("");
        try {
            await reviewRequest(accountId, action, values, task.signal);
            task.signal.throwIfAborted();
        } catch (cause) {
            if (!task.signal.aborted && alive.current) {
                const status = cause instanceof ReviewError ? cause.status : 0;
                if (status === 401 || status === 404) clearAccess();
                setError(
                    status === 409
                        ? `${message(cause)} The workspace has been refreshed. Review the current state before submitting again.`
                        : message(cause),
                );
                write.current = null;
                if (status === 403 || status === 409) await reload();
            }
            throw cause;
        } finally {
            if (write.current === task) write.current = null;
            if (alive.current && !task.signal.aborted) setBusy("");
        }
        await reload();
    };

    const selected =
        workspace?.versions.find((version) => version.id === selectedId) ??
        workspace?.versions.find(
            (version) => version.id === workspace.project.latest_version_id,
        ) ??
        workspace?.versions.at(-1);
    const memberName = (id: string) =>
        workspace?.members.find((member) => member.user_id === id)
            ?.display_name || "Former contributor";
    function jump(version: ReviewVersion, atMs: number) {
        if (!workspace) return;
        setSelectedId(version.id);
        reviewPlay(reviewTrack(workspace.project, version), {
            at: atMs / 1000,
            autoplay: true,
        });
    }

    return (
        <section
            className="review-root review-workspace"
            aria-label="Private review workspace"
        >
            <Link href="/projects" className="review-back">
                <ArrowLeft size={16} /> Projects
            </Link>
            {error && (
                <div className="review-notice" role="alert">
                    {error}{" "}
                    <button
                        type="button"
                        className="review-text-button"
                        disabled={!!busy}
                        onClick={() => {
                            setError("");
                            void reload();
                        }}
                    >
                        Refresh access
                    </button>
                </div>
            )}
            {!workspace && (
                <div className="review-panel">
                    <FolderLock size={28} />
                    <h1>
                        {denied
                            ? "Workspace unavailable"
                            : "Opening private workspace…"}
                    </h1>
                    <p className="review-muted" role="status">
                        {denied
                            ? "This workspace does not exist, your session expired, or membership is no longer available. Review playback has stopped."
                            : error
                              ? "Use Refresh access to try again."
                              : "Checking your workspace membership…"}
                    </p>
                </div>
            )}
            {workspace && (
                <>
                    <header className="review-workspace-header">
                        <div>
                            <div className="review-eyebrow">
                                <FolderLock size={15} /> Private review workspace ·{" "}
                                {workspace.role}
                            </div>
                            <h1>{workspace.project.title}</h1>
                            <p className="review-muted">
                                Only workspace members can hear shared mixes
                                and read the feedback on each version.
                            </p>
                        </div>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => exportAudit(workspace)}
                        >
                            <Download size={16} /> Export agreement JSON
                        </Button>
                    </header>
                    <div className="review-status-grid">
                        <div className="review-status-card">
                            <span className="review-eyebrow">
                                Latest shared mix
                            </span>
                            <strong>
                                {versionLabel(
                                    workspace,
                                    workspace.project.latest_version_id,
                                )}
                            </strong>
                            <small>Newest is not automatically approved</small>
                        </div>
                        <div className="review-status-card">
                            <span className="review-eyebrow">Approved mix</span>
                            <strong>
                                {versionLabel(
                                    workspace,
                                    workspace.project.approved_version_id,
                                )}
                            </strong>
                            <small>Approval stays with the selected version</small>
                        </div>
                        <div className="review-status-card">
                            <span className="review-eyebrow">
                                Version notes
                            </span>
                            <strong>
                                {
                                    workspace.comments.filter(
                                        (comment) => !comment.parent_id,
                                    ).length
                                }{" "}
                                threads · {workspace.comments.length} notes
                            </strong>
                            <small>Saved on their exact version</small>
                        </div>
                    </div>
                    <div className="review-workspace-grid">
                        <div className="review-main-column">
                            <section
                                className="review-panel"
                                aria-labelledby="review-listen-title"
                            >
                                <div className="review-row review-between">
                                    <h2 id="review-listen-title">
                                        Listen & annotate
                                    </h2>
                                    <span className="review-badge">
                                        Members only
                                    </span>
                                </div>
                                {selected ? (
                                    <>
                                        <label className="review-label">
                                            Version to review
                                            <select
                                                className="field"
                                                value={selected.id}
                                                onChange={(event) =>
                                                    setSelectedId(
                                                        event.target.value,
                                                    )
                                                }
                                            >
                                                {workspace.versions.map(
                                                    (version) => (
                                                        <option
                                                            key={version.id}
                                                            value={version.id}
                                                        >
                                                            v
                                                            {version.version_no}{" "}
                                                            ·{" "}
                                                            {version.summary ||
                                                                "No version notes"}
                                                            {version.id ===
                                                            workspace.project
                                                                .latest_version_id
                                                                ? " · Latest"
                                                                : ""}
                                                            {version.id ===
                                                            workspace.project
                                                                .approved_version_id
                                                                ? " · Approved"
                                                                : ""}{" "}
                                                            ·{" "}
                                                            {
                                                                workspace.comments.filter(
                                                                    (comment) =>
                                                                        comment.version_id ===
                                                                        version.id,
                                                                ).length
                                                            }{" "}
                                                            notes
                                                        </option>
                                                    ),
                                                )}
                                            </select>
                                        </label>
                                        <div className="review-row review-between review-version-caption">
                                            <p className="review-muted">
                                                v{selected.version_no} ·{" "}
                                                {memberName(
                                                    selected.created_by,
                                                )}{" "}
                                                · {date(selected.created_at)}
                                            </p>
                                            <Button
                                                type="button"
                                                onClick={() =>
                                                    jump(selected, 0)
                                                }
                                            >
                                                <Play size={15} /> Play v
                                                {selected.version_no}
                                            </Button>
                                        </div>
                                        {selected.summary && (
                                            <p className="review-summary">
                                                {selected.summary}
                                            </p>
                                        )}
                                        <p className="review-help">
                                            Selecting a version never starts
                                            playback. The persistent player
                                            below controls pause, position and
                                            volume.
                                        </p>
                                        <VersionNotes
                                            key={selected.id}
                                            workspace={workspace}
                                            version={selected}
                                            accountId={accountId}
                                            busy={!!busy}
                                            mutate={mutate}
                                            onJump={(at) => jump(selected, at)}
                                            onAccessDenied={clearAccess}
                                        />
                                        {workspace.versions.length >= 2 ? (
                                            <Comparison
                                                workspace={workspace}
                                                selectedId={selected.id}
                                                onSwitch={(version) => {
                                                    setSelectedId(version.id);
                                                    reviewPlay(
                                                        reviewTrack(
                                                            workspace.project,
                                                            version,
                                                        ),
                                                        {
                                                            preservePosition: true,
                                                        },
                                                    );
                                                }}
                                                activeVersionId={
                                                    typeof current.id ===
                                                        "string" &&
                                                    current.id.startsWith(
                                                        "review:",
                                                    )
                                                        ? current.id.slice(7)
                                                        : ""
                                                }
                                            />
                                        ) : (
                                            <p className="review-help">
                                                A/B comparison becomes available
                                                after a second version is shared.
                                            </p>
                                        )}
                                        <VersionAssets
                                            key={"assets:" + selected.id}
                                            workspace={workspace}
                                            version={selected}
                                            accountId={accountId}
                                            onUsePreset={(preset, name) =>
                                                setPresetSeed({ preset, name, at: Date.now() })
                                            }
                                        />
                                    </>
                                ) : (
                                    <div className="review-empty">
                                        No shared mixes yet.{" "}
                                        {canDeliver(workspace.role)
                                            ? "Choose a private upload or a new file to share the first mix."
                                            : "An owner or editor can share the first mix."}
                                    </div>
                                )}
                            </section>
                            <RecommendationsPanel
                                workspace={workspace}
                                version={selected}
                                accountId={accountId}
                                seed={presetSeed}
                            />
                            <section
                                className="review-panel"
                                aria-labelledby="review-history-title"
                            >
                                <h2 id="review-history-title">
                                    Version history & all notes
                                </h2>
                                <p className="review-help">
                                    Earlier notes stay on their original audio,
                                    even when a newer version is shorter.
                                </p>
                                {!workspace.versions.length && (
                                    <p className="review-muted">
                                        No versions yet.
                                    </p>
                                )}
                                <ol className="review-version-list">
                                    {[...workspace.versions]
                                        .reverse()
                                        .map((version) => {
                                            const notes =
                                                workspace.comments.filter(
                                                    (comment) =>
                                                        comment.version_id ===
                                                        version.id,
                                                );
                                            return (
                                                <li key={version.id}>
                                                    <div className="review-row review-between">
                                                        <button
                                                            type="button"
                                                            className="review-text-button"
                                                            aria-pressed={
                                                                version.id ===
                                                                selected?.id
                                                            }
                                                            onClick={() =>
                                                                setSelectedId(
                                                                    version.id,
                                                                )
                                                            }
                                                        >
                                                            Version{" "}
                                                            {version.version_no}
                                                        </button>
                                                        <div className="review-row">
                                                            {version.id ===
                                                                workspace
                                                                    .project
                                                                    .latest_version_id && (
                                                                <span className="review-badge">
                                                                    Latest
                                                                </span>
                                                            )}
                                                            {version.id ===
                                                                workspace
                                                                    .project
                                                                    .approved_version_id && (
                                                                <span className="review-badge review-success">
                                                                    Approved mix
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <p className="review-summary">
                                                        {version.summary ||
                                                            "No version notes"}
                                                    </p>
                                                    <p className="review-help">
                                                        {memberName(
                                                            version.created_by,
                                                        )}{" "}
                                                        ·{" "}
                                                        {date(
                                                            version.created_at,
                                                        )}{" "}
                                                        ·{" "}
                                                        {reviewTime(
                                                            version.duration_ms,
                                                        )}{" "}
                                                        · {notes.length} notes
                                                    </p>
                                                    {notes.length > 0 && (
                                                        <details className="review-details">
                                                            <summary>
                                                                {notes.length}{" "}
                                                                notes on v
                                                                {
                                                                    version.version_no
                                                                }
                                                            </summary>
                                                            {notes
                                                                .filter(
                                                                    (note) =>
                                                                        !note.parent_id,
                                                                )
                                                                .map((note) => (
                                                                    <div
                                                                        className="review-history-note"
                                                                        key={
                                                                            note.id
                                                                        }
                                                                    >
                                                                        <button
                                                                            className="review-marker-button"
                                                                            type="button"
                                                                            onClick={() =>
                                                                                jump(
                                                                                    version,
                                                                                    note.at_ms,
                                                                                )
                                                                            }
                                                                            aria-label={`Play version ${version.version_no} at ${reviewTime(note.at_ms)}`}
                                                                        >
                                                                            v
                                                                            {
                                                                                version.version_no
                                                                            }{" "}
                                                                            ·{" "}
                                                                            {reviewTime(
                                                                                note.at_ms,
                                                                            )}
                                                                            {note.end_ms !==
                                                                            null
                                                                                ? `–${reviewTime(note.end_ms)}`
                                                                                : ""}
                                                                        </button>
                                                                        <p className="review-note-body">
                                                                            {
                                                                                note.body
                                                                            }
                                                                        </p>
                                                                        <small className="review-muted">
                                                                            {
                                                                                note.author_name
                                                                            }
                                                                            {note.resolved
                                                                                ? " · Resolved"
                                                                                : ""}
                                                                        </small>
                                                                        {notes
                                                                            .filter(
                                                                                (
                                                                                    reply,
                                                                                ) =>
                                                                                    reply.parent_id ===
                                                                                    note.id,
                                                                            )
                                                                            .map(
                                                                                (
                                                                                    reply,
                                                                                ) => (
                                                                                    <p
                                                                                        className="review-history-reply"
                                                                                        key={
                                                                                            reply.id
                                                                                        }
                                                                                    >
                                                                                        <strong>
                                                                                            {
                                                                                                reply.author_name
                                                                                            }

                                                                                            :
                                                                                        </strong>{" "}
                                                                                        {
                                                                                            reply.body
                                                                                        }
                                                                                    </p>
                                                                                ),
                                                                            )}
                                                                    </div>
                                                                ))}
                                                        </details>
                                                    )}
                                                </li>
                                            );
                                        })}
                                </ol>
                            </section>
                            <section
                                className="review-panel"
                                aria-labelledby="review-splits-title"
                            >
                                <h2 id="review-splits-title">
                                    Contributor agreements
                                </h2>
                                <p className="review-muted">
                                    Master and composition are separate. New
                                    revisions need new sign-offs from every
                                    named contributor. Sign-offs apply only to
                                    the people and revision shown.
                                </p>
                                <div className="review-split-stack">
                                    {(["master", "composition"] as const).map(
                                        (kind) => (
                                            <SplitPanel
                                                key={kind}
                                                kind={kind}
                                                workspace={workspace}
                                                accountId={accountId}
                                                mutate={mutate}
                                                busy={!!busy}
                                            />
                                        ),
                                    )}
                                </div>
                            </section>
                        </div>
                        <aside className="review-side-column">
                            <PluginCard role={workspace.role} />
                            {canDeliver(workspace.role) && (
                                <Delivery
                                    workspace={workspace}
                                    accountId={accountId}
                                    mutate={mutate}
                                    busy={!!busy}
                                />
                            )}
                            <Decisions
                                workspace={workspace}
                                version={selected}
                                mutate={mutate}
                                busy={!!busy}
                            />
                            <Members
                                workspace={workspace}
                                accountId={accountId}
                                mutate={mutate}
                                busy={!!busy}
                            />
                            <div className="review-panel review-legal">
                                <ShieldCheck size={20} />
                                <p>
                                    Mix approval is not publication, a license,
                                    or permission to download or distribute
                                    audio. Contributor sign-offs are not a
                                    substitute for legal advice.
                                </p>
                                <p>
                                    Attachments and @mention notifications are
                                    not included in this review workspace.
                                </p>
                            </div>
                        </aside>
                    </div>
                    <p className="review-help">
                        Last checked {synced || "just now"} · Refreshes every 10
                        seconds and when this window regains focus.
                    </p>
                </>
            )}
        </section>
    );
}

function versionLabel(workspace: ReviewWorkspace, id: string | null) {
    const version = workspace.versions.find((item) => item.id === id);
    return version ? `Version ${version.version_no}` : "None yet";
}

function Comparison({
    workspace,
    selectedId,
    activeVersionId,
    onSwitch,
}: {
    workspace: ReviewWorkspace;
    selectedId: string;
    activeVersionId: string;
    onSwitch: (version: ReviewVersion) => void;
}) {
    const [a, setA] = useState(workspace.versions[0]?.id || "");
    const [b, setB] = useState(() =>
        selectedId !== workspace.versions[0]?.id
            ? selectedId
            : workspace.versions.at(-1)?.id || "",
    );
    if (workspace.versions.length < 2)
        return (
            <p className="review-help">
                A/B comparison becomes available after a second version is shared.
            </p>
        );
    const versionA =
        workspace.versions.find((version) => version.id === a) ??
        workspace.versions[0];
    const versionB =
        workspace.versions.find((version) => version.id === b) ??
        workspace.versions.at(-1)!;
    return (
        <div className="review-comparison">
            <h3 className="review-row">
                <GitCompareArrows size={17} /> A/B comparison
            </h3>
            <div className="review-comparison-grid">
                {(
                    [
                        ["A", versionA, setA],
                        ["B", versionB, setB],
                    ] as const
                ).map(([label, version, set]) => (
                    <div key={label}>
                        <label className="review-label">
                            Version {label}
                            <select
                                className="field"
                                value={version.id}
                                onChange={(event) => set(event.target.value)}
                            >
                                {workspace.versions.map((item) => (
                                    <option key={item.id} value={item.id}>
                                        v{item.version_no} ·{" "}
                                        {item.summary || "No summary"}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <Button
                            type="button"
                            variant="outline"
                            aria-pressed={activeVersionId === version.id}
                            onClick={() => onSwitch(version)}
                        >
                            Switch to {label} · v{version.version_no}
                        </Button>
                    </div>
                ))}
            </div>
            <p className="review-help">
                Switching preserves volume, play/pause state and playback time,
                clamped to the chosen version’s duration. Choosing A or B in a
                menu does not play it.
            </p>
        </div>
    );
}

function VersionNotes({
    workspace,
    version,
    accountId,
    busy,
    mutate,
    onJump,
    onAccessDenied,
}: {
    workspace: ReviewWorkspace;
    version: ReviewVersion;
    accountId: string;
    busy: boolean;
    mutate: Mutate;
    onJump: (at: number) => void;
    onAccessDenied: () => void;
}) {
    const [start, setStart] = useState("0");
    const [end, setEnd] = useState("");
    const [body, setBody] = useState("");
    const [validation, setValidation] = useState("");
    const id = useId();
    const notes = workspace.comments.filter(
        (comment) => comment.version_id === version.id,
    );
    const roots = notes.filter((note) => note.parent_id === null);
    const atMs = secondsToMs(start);
    const endMs = end.trim() === "" ? null : secondsToMs(end);
    const valid = validMarker(atMs, endMs, version.duration_ms);
    const waveformKey = JSON.stringify([
        accountId,
        workspace.role,
        workspace.members
            .map((member) => `${member.user_id}:${member.role}`)
            .sort(),
    ]);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!canReview(workspace.role) || busy) return;
        if (!valid || !body.trim()) {
            setValidation(
                "Enter a note and a valid start/end time within this version. End must be after start.",
            );
            return;
        }
        try {
            await mutate("comment", {
                versionId: version.id,
                body: body.trim(),
                atMs,
                endMs,
                parentId: null,
            });
            setBody("");
            setValidation("");
        } catch {}
    }
    return (
        <>
            <ReviewWaveform
                key={waveformKey}
                src={reviewTrack(workspace.project, version).src}
                versionId={version.id}
                durationMs={version.duration_ms}
                atMs={Number.isFinite(atMs) ? atMs : 0}
                endMs={Number.isFinite(endMs) ? endMs : null}
                comments={roots}
                onMarker={(ms) => {
                    setStart(String(ms / 1000));
                    if (endMs !== null && endMs <= ms) setEnd("");
                }}
                onJump={onJump}
                onAccessDenied={onAccessDenied}
            />
            <form className="review-note-form" onSubmit={submit}>
                <div className="review-input-grid">
                    <label className="review-label" htmlFor={`${id}-start`}>
                        Start · seconds
                        <input
                            className="field"
                            id={`${id}-start`}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            max={version.duration_ms / 1000}
                            step="0.001"
                            value={start}
                            required
                            onChange={(event) => setStart(event.target.value)}
                            aria-invalid={!valid}
                            aria-describedby={`${id}-time-help`}
                        />
                    </label>
                    <label className="review-label" htmlFor={`${id}-end`}>
                        End · seconds (optional)
                        <input
                            className="field"
                            id={`${id}-end`}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            max={version.duration_ms / 1000}
                            step="0.001"
                            value={end}
                            onChange={(event) => setEnd(event.target.value)}
                            aria-invalid={!valid}
                            aria-describedby={`${id}-time-help`}
                        />
                    </label>
                </div>
                <p className="review-help" id={`${id}-time-help`} role="status">
                    {valid
                        ? `Marker on v${version.version_no} · ${reviewTime(atMs)}${endMs !== null ? `–${reviewTime(endMs)}` : ""}`
                        : `Use 0–${version.duration_ms / 1000} seconds, up to 3 decimal places. End must be after start.`}
                </p>
                {canReview(workspace.role) ? (
                    <>
                        <label className="review-label" htmlFor={`${id}-body`}>
                            Note on v{version.version_no}
                            <textarea
                                className="field"
                                id={`${id}-body`}
                                value={body}
                                required
                                maxLength={4000}
                                rows={3}
                                disabled={busy}
                                onChange={(event) =>
                                    setBody(event.target.value)
                                }
                                placeholder="What should the team hear at this moment?"
                            />
                        </label>
                        {validation && (
                            <p role="alert" className="review-error">
                                {validation}
                            </p>
                        )}
                        <Button
                            type="submit"
                            disabled={busy || !valid || !body.trim()}
                        >
                            <Send size={15} /> Add version note
                        </Button>
                    </>
                ) : (
                    <p className="review-help">
                        Listener access is read-only. An owner can grant
                        reviewer access for notes.
                    </p>
                )}
            </form>
            <div className="review-threads">
                <h3>
                    {roots.length} threads on v{version.version_no}
                </h3>
                {roots.length === 0 && (
                    <p className="review-muted">
                        No notes on this version yet.
                    </p>
                )}
                {roots.map((root) => (
                    <CommentThread
                        key={root.id}
                        root={root}
                        replies={notes.filter(
                            (note) => note.parent_id === root.id,
                        )}
                        workspace={workspace}
                        accountId={accountId}
                        busy={busy}
                        mutate={mutate}
                        onJump={onJump}
                    />
                ))}
            </div>
        </>
    );
}

function secondsToMs(value: string) {
    if (!/^\d+(?:\.\d{1,3})?$/.test(value.trim())) return NaN;
    const [whole, fraction = ""] = value.trim().split(".");
    const ms = Number(whole) * 1000 + Number(fraction.padEnd(3, "0"));
    return Number.isSafeInteger(ms) ? ms : NaN;
}

function CommentThread({
    root,
    replies,
    workspace,
    accountId,
    busy,
    mutate,
    onJump,
}: {
    root: ReviewComment;
    replies: ReviewComment[];
    workspace: ReviewWorkspace;
    accountId: string;
    busy: boolean;
    mutate: Mutate;
    onJump: (ms: number) => void;
}) {
    const [reply, setReply] = useState("");
    const [replying, setReplying] = useState(false);
    const id = useId();
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!canReview(workspace.role) || busy || !reply.trim()) return;
        try {
            await mutate("comment", {
                versionId: root.version_id,
                body: reply.trim(),
                atMs: root.at_ms,
                endMs: root.end_ms,
                parentId: root.id,
            });
            setReply("");
            setReplying(false);
        } catch {}
    }
    function renderNote(note: ReviewComment, isRoot: boolean) {
        return (
            <article
                className={isRoot ? "review-note" : "review-note review-reply"}
                key={note.id}
            >
                <div className="review-row review-between">
                    <strong>{note.author_name}</strong>
                    <time className="review-help" dateTime={note.created_at}>
                        {date(note.created_at)}
                    </time>
                </div>
                {isRoot && (
                    <button
                        type="button"
                        className="review-marker-button"
                        onClick={() => onJump(root.at_ms)}
                    >
                        <Play size={12} /> {reviewTime(root.at_ms)}
                        {root.end_ms !== null
                            ? `–${reviewTime(root.end_ms)}`
                            : ""}
                    </button>
                )}
                <p className="review-note-body">{note.body}</p>
                <div className="review-row">
                    {note.resolved && (
                        <span className="review-badge review-success">
                            <Check size={12} /> Resolved
                        </span>
                    )}
                    {canResolve(workspace.role, accountId, note.author_id) && (
                        <button
                            type="button"
                            className="review-text-button"
                            disabled={busy}
                            onClick={() =>
                                void mutate("resolve", {
                                    commentId: note.id,
                                    resolved: !note.resolved,
                                }).catch(ignore)
                            }
                        >
                            {note.resolved ? "Reopen" : "Mark resolved"}
                        </button>
                    )}
                    {isRoot && canReview(workspace.role) && (
                        <button
                            type="button"
                            className="review-text-button"
                            onClick={() => setReplying(!replying)}
                            aria-expanded={replying}
                        >
                            Reply
                        </button>
                    )}
                </div>
            </article>
        );
    }
    return (
        <div
            className={
                root.resolved
                    ? "review-thread review-thread-resolved"
                    : "review-thread"
            }
        >
            {renderNote(root, true)}
            {replies.map((note) => renderNote(note, false))}
            {replying && canReview(workspace.role) && (
                <form className="review-reply-form" onSubmit={submit}>
                    <label className="review-label" htmlFor={id}>
                        Reply · inherits {reviewTime(root.at_ms)}
                        {root.end_ms !== null
                            ? `–${reviewTime(root.end_ms)}`
                            : ""}
                        <textarea
                            className="field"
                            id={id}
                            maxLength={4000}
                            required
                            rows={2}
                            value={reply}
                            disabled={busy}
                            onChange={(event) => setReply(event.target.value)}
                        />
                    </label>
                    <Button
                        type="submit"
                        variant="outline"
                        disabled={busy || !reply.trim()}
                    >
                        Post reply
                    </Button>
                </form>
            )}
        </div>
    );
}

type DeliveryPayload = {
    projectId: string;
    file: string;
    parentVersionId: string | null;
    summary: string;
    requestKey: string;
};
function Delivery({
    workspace,
    accountId,
    mutate,
    busy,
}: {
    workspace: ReviewWorkspace;
    accountId: string;
    mutate: Mutate;
    busy: boolean;
}) {
    const { library } = useHub();
    const [source, setSource] = useState("import");
    const [importId, setImportId] = useState("");
    const [file, setFile] = useState<File | null>(null);
    const [summary, setSummary] = useState("");
    const [uploading, setUploading] = useState(false);
    const [pending, setPending] = useState<DeliveryPayload | null>(null);
    const [error, setError] = useState("");
    const [uploaded, setUploaded] = useState<Track | null>(null);
    const request = useRef<DeliveryPayload | null>(null);
    const task = useRef<AbortController | null>(null);
    const formId = useId();
    const available = library.filter((track) => validFile(track.id));
    const locked = uploading || busy || pending !== null;
    const parentId = pending ? pending.parentVersionId : workspace.project.latest_version_id;
    useEffect(
        () => () => {
            task.current?.abort();
        },
        [],
    );

    function changeSource(next: string) {
        if (task.current || pending || busy || next === source) return;
        setSource(next);
        setFile(null);
        setUploaded(null);
        setImportId("");
        setError("");
    }

    async function deliver(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (task.current || busy) return;
        const controller = new AbortController();
        task.current = controller;
        setUploading(true);
        setError("");
        try {
            if (!request.current) {
                // Capture the parent before upload, so a concurrent delivery cannot silently rebase this one.
                const parentVersionId = workspace.project.latest_version_id;
                let trackId = importId;
                if (source === "upload") {
                    if (!file) throw new Error("Choose an audio file first.");
                    const track =
                        uploaded ??
                        (await addAudio(file, accountId, controller.signal));
                    controller.signal.throwIfAborted();
                    setUploaded(track);
                    trackId = String(track.id);
                }
                if (!validFile(trackId))
                    throw new Error(
                        "Select one of your privately uploaded tracks.",
                    );
                request.current = {
                    projectId: workspace.project.id,
                    file: trackId,
                    parentVersionId,
                    summary: summary.trim(),
                    requestKey: crypto.randomUUID(),
                };
                setPending(request.current);
            }
            await mutate("version", request.current);
            controller.signal.throwIfAborted();
            request.current = null;
            setPending(null);
            setSummary("");
            setFile(null);
            setUploaded(null);
            setImportId("");
            const input = document.getElementById(
                `${formId}-file`,
            ) as HTMLInputElement | null;
            if (input) input.value = "";
        } catch (cause) {
            if (!controller.signal.aborted) {
                if (cause instanceof ReviewError && cause.status === 409) {
                    request.current = null;
                    setPending(null);
                    setError(
                        "Someone shared a newer version. Review it before sharing your mix again. Your file and notes are still here.",
                    );
                } else
                    setError(
                        `${message(cause)}${request.current ? " Use Retry sharing to check the same request without creating a duplicate version." : ""}`,
                    );
            }
        } finally {
            if (task.current === controller) task.current = null;
            if (!controller.signal.aborted) setUploading(false);
        }
    }
    return (
        <section
            className="review-panel"
            aria-labelledby="review-deliver-title"
        >
            <h2 id="review-deliver-title">
                <Upload size={18} /> Share a mix
            </h2>
            <p className="review-help">
                Only workspace members can play the shared mix. Each new
                version keeps the approved mix intact.
            </p>
            <form className="review-form" onSubmit={deliver}>
                <fieldset disabled={locked} className="review-fieldset">
                    <legend className="review-label">Audio source</legend>
                    <div className="review-row">
                        <label className="review-radio">
                            <input
                                type="radio"
                                name={`${formId}-source`}
                                value="import"
                                checked={source === "import"}
                                onChange={() => changeSource("import")}
                            />{" "}
                            Private upload
                        </label>
                        <label className="review-radio">
                            <input
                                type="radio"
                                name={`${formId}-source`}
                                value="upload"
                                checked={source === "upload"}
                                onChange={() => changeSource("upload")}
                            />{" "}
                            New file
                        </label>
                    </div>
                    {source === "import" ? (
                        <label className="review-label">
                            Private uploads in My Library
                            <select
                                className="field"
                                value={importId}
                                required
                                onChange={(event) =>
                                    setImportId(event.target.value)
                                }
                            >
                                <option value="">Choose a private upload</option>
                                {available.map((track) => (
                                    <option
                                        key={track.id}
                                        value={String(track.id)}
                                    >
                                        {track.title} ·{" "}
                                        {reviewTime(track.duration * 1000)}
                                    </option>
                                ))}
                            </select>
                            {available.length === 0 && (
                                <span className="review-help">
                                    No private uploads yet. To share a local preview,
                                    choose New file and select it again.
                                </span>
                            )}
                        </label>
                    ) : (
                        <label
                            className="review-label"
                            htmlFor={`${formId}-file`}
                        >
                            Audio file · up to 50 MiB
                            <input
                                className="field review-file-input"
                                id={`${formId}-file`}
                                type="file"
                                accept=".mp3,.wav,.flac,.m4a,.ogg,.webm,.aac"
                                required={!uploaded}
                                onChange={(event) => {
                                    setFile(event.target.files?.[0] ?? null);
                                    setUploaded(null);
                                }}
                            />
                            <span className="review-help">
                                This file uploads privately first, then becomes a shared mix in this workspace.
                            </span>
                            {uploaded && (
                                <span className="review-help">
                                    Private upload ready: {uploaded.title}.
                                    Reused on retry.
                                </span>
                            )}
                        </label>
                    )}
                    <label
                        className="review-label"
                        htmlFor={`${formId}-summary`}
                    >
                        What changed?
                        <textarea
                            id={`${formId}-summary`}
                            className="field"
                            rows={3}
                            maxLength={1000}
                            value={summary}
                            onChange={(event) => setSummary(event.target.value)}
                            placeholder="e.g. Softer vocal sibilance and a tighter low end"
                        />
                    </label>
                </fieldset>
                <p className="review-help">
                    {parentId
                        ? `Based on ${versionLabel(workspace, parentId)}`
                        : "First version in this workspace"}
                    {pending && " · File and notes locked for retry"}
                </p>
                {error && (
                    <p className="review-error" role="alert">
                        {error}
                    </p>
                )}
                <Button
                    type="submit"
                    disabled={
                        uploading ||
                        busy ||
                        (!pending && (source === "import" ? !importId : !file))
                    }
                >
                    <Upload size={15} />
                    {uploading
                        ? "Sharing…"
                        : pending
                          ? "Retry sharing"
                          : "Share with members"}
                </Button>
            </form>
        </section>
    );
}

function Decisions({
    workspace,
    version,
    busy,
    mutate,
}: {
    workspace: ReviewWorkspace;
    version?: ReviewVersion;
    busy: boolean;
    mutate: Mutate;
}) {
    return (
        <section
            className="review-panel"
            aria-labelledby="review-decision-title"
        >
            <h2 id="review-decision-title">
                <ShieldCheck size={18} /> Mix decision
            </h2>
            <p className="review-muted">
                Approved:{" "}
                <strong>
                    {versionLabel(
                        workspace,
                        workspace.project.approved_version_id,
                    )}
                </strong>
            </p>
            {workspace.role === "owner" && version ? (
                <div className="review-form">
                    <p className="review-help">
                        Decide on selected v{version.version_no}. Each action
                        appends history; concurrent changes require a refresh.
                    </p>
                    <Button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                            if (
                                window.confirm(
                                    `Record mix approval for version ${version.version_no}? This does not publish or license the audio.`,
                                )
                            )
                                void mutate("decide", {
                                    versionId: version.id,
                                    decision: "approved",
                                    revision:
                                        workspace.project.decision_revision,
                                }).catch(ignore);
                        }}
                    >
                        <Check size={15} /> Approve v{version.version_no}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                            void mutate("decide", {
                                versionId: version.id,
                                decision: "changes_requested",
                                revision: workspace.project.decision_revision,
                            }).catch(ignore)
                        }
                    >
                        Request changes on v{version.version_no}
                    </Button>
                </div>
            ) : (
                <p className="review-help">
                    Only the workspace owner records mix decisions.
                </p>
            )}
            <h3>Decision history</h3>
            {!workspace.decisions.length && (
                <p className="review-help">No decisions recorded.</p>
            )}
            <ol className="review-audit-list">
                {[...workspace.decisions].reverse().map((decision) => (
                    <li key={decision.id}>
                        <span
                            className={
                                decision.decision === "approved"
                                    ? "review-badge review-success"
                                    : "review-badge"
                            }
                        >
                            {decision.decision === "approved"
                                ? "Approved"
                                : "Changes requested"}
                        </span>
                        <p>
                            {versionLabel(workspace, decision.version_id)} ·{" "}
                            {decision.actor_name}
                        </p>
                        <time
                            className="review-help"
                            dateTime={decision.created_at}
                        >
                            {date(decision.created_at)}
                        </time>
                    </li>
                ))}
            </ol>
        </section>
    );
}

function Members({
    workspace,
    accountId,
    busy,
    mutate,
}: {
    workspace: ReviewWorkspace;
    accountId: string;
    busy: boolean;
    mutate: Mutate;
}) {
    const [email, setEmail] = useState("");
    const [role, setRole] = useState<Exclude<ReviewRole, "owner">>("reviewer");
    const owner = workspace.role === "owner";
    const id = useId();
    async function grant(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        try {
            await mutate("member", {
                projectId: workspace.project.id,
                email: email.trim(),
                role,
                remove: false,
            });
            setEmail("");
        } catch {}
    }
    return (
        <section
            className="review-panel"
            aria-labelledby="review-members-title"
        >
            <h2 id="review-members-title">Workspace members</h2>
            <p className="review-help">
                Editors share mixes and review them. Reviewers comment. Listeners listen
                and read. Only the owner changes membership, mix decisions and
                split revisions.
            </p>
            <ul className="review-members">
                {workspace.members.map((member) => (
                    <li key={member.user_id}>
                        <div className="review-row review-between">
                            <strong>
                                {member.display_name}
                                {member.user_id === accountId ? " (you)" : ""}
                            </strong>
                            {member.role === "owner" && (
                                <span className="review-badge">
                                    Owner · fixed
                                </span>
                            )}
                        </div>
                        {owner && member.role !== "owner" ? (
                            <div className="review-row">
                                <label className="review-label review-grow">
                                    <span className="review-sr-only">
                                        Role for {member.display_name}
                                    </span>
                                    <select
                                        className="field"
                                        aria-label={`Role for ${member.display_name}`}
                                        value={member.role}
                                        disabled={busy}
                                        onChange={(event) =>
                                            void mutate("member", {
                                                projectId: workspace.project.id,
                                                userId: member.user_id,
                                                role: event.target.value,
                                                remove: false,
                                            }).catch(ignore)
                                        }
                                    >
                                        {roleOptions.map((option) => (
                                            <option key={option} value={option}>
                                                {option}
                                            </option>
                                        ))}
                                    </select>
                                </label>
                                <Button
                                    type="button"
                                    variant="ghost"
                                    disabled={busy}
                                    aria-label={`Revoke access for ${member.display_name}`}
                                    onClick={() => {
                                        if (
                                            window.confirm(
                                                `Revoke ${member.display_name}’s direct access to this workspace? Existing contributions stay in the audit history.`,
                                            )
                                        )
                                            void mutate("member", {
                                                projectId: workspace.project.id,
                                                userId: member.user_id,
                                                remove: true,
                                            }).catch(ignore);
                                    }}
                                >
                                    <X size={15} /> Revoke
                                </Button>
                            </div>
                        ) : (
                            member.role !== "owner" && (
                                <span className="review-help">
                                    {member.role}
                                </span>
                            )
                        )}
                    </li>
                ))}
            </ul>
            {owner && (
                <form className="review-form" onSubmit={grant}>
                    <h3>Grant direct membership</h3>
                    <p className="review-help">
                        Enter the verified email of an existing account. This
                        immediately grants access; it is not an invitation link
                        or email invitation.
                    </p>
                    <label className="review-label" htmlFor={`${id}-email`}>
                        Existing account’s verified email
                        <input
                            id={`${id}-email`}
                            type="email"
                            className="field"
                            maxLength={254}
                            required
                            value={email}
                            disabled={busy}
                            onChange={(event) => setEmail(event.target.value)}
                            autoComplete="off"
                        />
                    </label>
                    <label className="review-label">
                        Access role
                        <select
                            className="field"
                            value={role}
                            disabled={busy}
                            onChange={(event) =>
                                setRole(
                                    event.target.value as Exclude<
                                        ReviewRole,
                                        "owner"
                                    >,
                                )
                            }
                        >
                            {roleOptions.map((option) => (
                                <option key={option} value={option}>
                                    {option}
                                </option>
                            ))}
                        </select>
                    </label>
                    <Button
                        type="submit"
                        variant="outline"
                        disabled={busy || !email.trim()}
                    >
                        <Plus size={15} /> Grant member access
                    </Button>
                </form>
            )}
        </section>
    );
}

type SplitDraft = {
    key: string;
    userId: string;
    role: string;
    percent: string;
};
function basisPoints(value: string) {
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value.trim())) return NaN;
    const [whole, fraction = ""] = value.trim().split(".");
    return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
function percentString(points: number) {
    return `${Math.floor(points / 100)}.${String(points % 100).padStart(2, "0")}`;
}

function SplitPanel({
    kind,
    workspace,
    accountId,
    busy,
    mutate,
}: {
    kind: SplitKind;
    workspace: ReviewWorkspace;
    accountId: string;
    busy: boolean;
    mutate: Mutate;
}) {
    const [editing, setEditing] = useState(false);
    const revision = latestSplit(workspace.splits, kind);
    const old = workspace.splits
        .filter((split) => split.kind === kind && split.id !== revision?.id)
        .sort((a, b) => b.revision_no - a.revision_no);
    const [base, setBase] = useState<SplitRevision | undefined>(undefined);
    const owner = workspace.role === "owner";
    return (
        <section className="review-split-panel" aria-label={`${kind} splits`}>
            <div className="review-row review-between">
                <h3>
                    {kind === "master" ? "Master recording" : "Composition"}
                </h3>
                {owner && !editing && (
                    <Button
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => {
                            setBase(revision);
                            setEditing(true);
                        }}
                    >
                        <Plus size={14} />
                        {revision ? "New revision" : "Propose splits"}
                    </Button>
                )}
            </div>
            {revision ? (
                <SplitReadout
                    revision={revision}
                    accountId={accountId}
                    current
                    busy={busy}
                    mutate={mutate}
                />
            ) : (
                <p className="review-muted">No {kind} split proposed yet.</p>
            )}
            {editing && owner && (
                <SplitEditor
                    key={base?.id ?? "first"}
                    kind={kind}
                    base={base}
                    projectId={workspace.project.id}
                    members={workspace.members}
                    busy={busy}
                    mutate={mutate}
                    onClose={() => setEditing(false)}
                    changed={(revision?.id ?? null) !== (base?.id ?? null)}
                />
            )}
            {old.length > 0 && (
                <details className="review-details">
                    <summary>
                        {old.length} historical {kind} revision
                        {old.length === 1 ? "" : "s"} · immutable
                    </summary>
                    {old.map((item) => (
                        <SplitReadout
                            key={item.id}
                            revision={item}
                            accountId={accountId}
                            current={false}
                            busy={busy}
                            mutate={mutate}
                        />
                    ))}
                </details>
            )}
        </section>
    );
}

function SplitReadout({
    revision,
    accountId,
    current,
    busy,
    mutate,
}: {
    revision: SplitRevision;
    accountId: string;
    current: boolean;
    busy: boolean;
    mutate: Mutate;
}) {
    const signed = revision.signoffs.some(
        (signoff) => signoff.user_id === accountId,
    );
    const named = revision.entries.some((entry) => entry.user_id === accountId);
    return (
        <div className="review-split-readout">
            <div className="review-row review-between">
                <strong>
                    Revision {revision.revision_no}
                    {!current ? " · Historical" : ""}
                </strong>
                <span
                    className={
                        splitAccepted(revision)
                            ? "review-badge review-success"
                            : "review-badge"
                    }
                >
                    {splitAccepted(revision)
                        ? "All accepted"
                        : "Pending sign-offs"}
                </span>
            </div>
            <p className="review-help">
                Proposed {date(revision.created_at)} ·{" "}
                {revision.signoffs.length}/{revision.entries.length} sign-offs
            </p>
            <div className="review-table-scroll">
                <table className="review-table">
                    <caption className="review-sr-only">
                        {revision.kind} revision {revision.revision_no}
                    </caption>
                    <thead>
                        <tr>
                            <th scope="col">Contributor</th>
                            <th scope="col">Role</th>
                            <th scope="col">Share</th>
                            <th scope="col">Sign-off</th>
                        </tr>
                    </thead>
                    <tbody>
                        {revision.entries.map((entry) => {
                            const signoff = revision.signoffs.find(
                                (item) => item.user_id === entry.user_id,
                            );
                            return (
                                <tr key={entry.user_id}>
                                    <th scope="row">
                                        {entry.name}
                                        {entry.user_id === accountId
                                            ? " (you)"
                                            : ""}
                                    </th>
                                    <td>{entry.role}</td>
                                    <td>
                                        {percentString(entry.basis_points)}%
                                    </td>
                                    <td>
                                        {signoff ? (
                                            <span className="review-signoff">
                                                Accepted{" "}
                                                <time
                                                    dateTime={
                                                        signoff.created_at
                                                    }
                                                >
                                                    {date(signoff.created_at)}
                                                </time>
                                            </span>
                                        ) : (
                                            "Pending"
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            {current && named && !signed && (
                <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                        if (
                            window.confirm(
                                `Accept your named share in ${revision.kind} revision ${revision.revision_no}? This signs only this exact revision, not future revisions or any publication/license.`,
                            )
                        )
                            void mutate("sign", {
                                revisionId: revision.id,
                            }).catch(ignore);
                    }}
                >
                    <Check size={15} /> Accept my share · revision{" "}
                    {revision.revision_no}
                </Button>
            )}
            {current && signed && (
                <p className="review-help review-success-text">
                    You accepted this exact revision.
                </p>
            )}
            {current && !named && (
                <p className="review-help">
                    Only the named contributors can sign this revision.
                </p>
            )}
        </div>
    );
}

function SplitEditor({
    kind,
    base,
    projectId,
    members,
    busy,
    mutate,
    onClose,
    changed,
}: {
    kind: SplitKind;
    base?: SplitRevision;
    projectId: string;
    members: ReviewMember[];
    busy: boolean;
    mutate: Mutate;
    onClose: () => void;
    changed: boolean;
}) {
    const [rows, setRows] = useState<SplitDraft[]>(
        () =>
            base?.entries.map((entry) => ({
                key: crypto.randomUUID(),
                userId: entry.user_id,
                role: entry.role,
                percent: percentString(entry.basis_points),
            })) ?? [
                { key: crypto.randomUUID(), userId: "", role: "", percent: "" },
            ],
    );
    const [error, setError] = useState("");
    const entries: SplitEntry[] = rows.map((row) => ({
        user_id: row.userId,
        name:
            members.find((member) => member.user_id === row.userId)
                ?.display_name ??
            base?.entries.find((entry) => entry.user_id === row.userId)?.name ??
            "",
        role: row.role.trim(),
        basis_points: basisPoints(row.percent),
    }));
    const total = entries.reduce(
        (sum, entry) =>
            sum +
            (Number.isFinite(entry.basis_points) ? entry.basis_points : 0),
        0,
    );
    const valid = validSplit(entries);
    function update(key: string, values: Partial<SplitDraft>) {
        setRows((old) =>
            old.map((row) => (row.key === key ? { ...row, ...values } : row)),
        );
    }
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!valid || changed) {
            setError(
                changed
                    ? "A new revision arrived while you were editing. Cancel, review it, and start a new revision explicitly."
                    : "Choose each contributor once, enter a role, and allocate exactly 100.00%. Use up to two decimal places.",
            );
            return;
        }
        try {
            await mutate("split", {
                projectId,
                kind,
                entries,
                previousRevisionId: base?.id ?? null,
            });
            onClose();
        } catch (cause) {
            setError(message(cause));
        }
    }
    return (
        <form className="review-split-editor review-form" onSubmit={submit}>
            <h4>
                {base
                    ? `New revision based on ${base.revision_no}`
                    : "First split proposal"}
            </h4>
            <p className="review-help">
                Percentages are exact to 0.01%. Saving creates a new pending
                revision; previous entries and sign-offs are never edited.
            </p>
            {rows.map((row, index) => (
                <div className="review-split-entry" key={row.key}>
                    <label className="review-label">
                        Contributor {index + 1}
                        <select
                            className="field"
                            value={row.userId}
                            required
                            disabled={busy}
                            onChange={(event) =>
                                update(row.key, { userId: event.target.value })
                            }
                        >
                            <option value="">Choose a member</option>
                            {row.userId &&
                                !members.some(
                                    (member) => member.user_id === row.userId,
                                ) && (
                                    <option value={row.userId}>
                                        {entries[index].name} · former member
                                    </option>
                                )}
                            {members.map((member) => (
                                <option
                                    key={member.user_id}
                                    value={member.user_id}
                                >
                                    {member.display_name}
                                </option>
                            ))}
                        </select>
                    </label>
                    <label className="review-label">
                        Contribution role
                        <input
                            className="field"
                            required
                            maxLength={80}
                            value={row.role}
                            disabled={busy}
                            onChange={(event) =>
                                update(row.key, { role: event.target.value })
                            }
                            placeholder={
                                kind === "master"
                                    ? "e.g. Producer"
                                    : "e.g. Songwriter"
                            }
                        />
                    </label>
                    <label className="review-label">
                        Share %
                        <input
                            className="field"
                            type="text"
                            inputMode="decimal"
                            pattern="[0-9]{1,3}(\.[0-9]{1,2})?"
                            required
                            value={row.percent}
                            disabled={busy}
                            onChange={(event) =>
                                update(row.key, { percent: event.target.value })
                            }
                            placeholder="50.00"
                        />
                    </label>
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove contributor ${index + 1}`}
                        disabled={busy || rows.length === 1}
                        onClick={() =>
                            setRows((old) =>
                                old.filter((item) => item.key !== row.key),
                            )
                        }
                    >
                        <X size={16} />
                    </Button>
                </div>
            ))}
            <div className="review-row review-between">
                <button
                    type="button"
                    className="review-text-button"
                    disabled={busy || rows.length >= 100}
                    onClick={() =>
                        setRows((old) => [
                            ...old,
                            {
                                key: crypto.randomUUID(),
                                userId: "",
                                role: "",
                                percent: "",
                            },
                        ])
                    }
                >
                    + Add contributor
                </button>
                <strong
                    className={valid ? "review-success-text" : "review-error"}
                >
                    Total {percentString(total)}% / 100.00%
                </strong>
            </div>
            {(error || changed) && (
                <p className="review-error" role="alert">
                    {changed
                        ? "A newer revision arrived. Cancel and review it before creating another proposal."
                        : error}
                </p>
            )}
            <div className="review-row">
                <Button type="submit" disabled={busy || !valid || changed}>
                    Save new pending revision
                </Button>
                <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={onClose}
                >
                    Cancel
                </Button>
            </div>
        </form>
    );
}

function exportAudit(workspace: ReviewWorkspace) {
    if (
        !window.confirm(
            "Export the agreement audit as JSON? It includes member names/IDs, version summaries, decisions and all split revisions/sign-offs. It excludes raw audio, private storage paths and listening URLs. Share it only with the intended recipients. This is not a license or publication agreement.",
        )
    )
        return;
    // Explicit allowlists keep future media/storage fields out of the portable agreement audit.
    const audit = {
        schema: "hackstage-review-agreement-v1",
        exported_at: new Date().toISOString(),
        notice: "Mix approval is not publication, a license, or download/distribution permission. Sign-offs apply only to named contributors and the exact split revision.",
        project: {
            id: workspace.project.id,
            title: workspace.project.title,
            owner_id: workspace.project.owner_id,
            created_at: workspace.project.created_at,
            latest_version_id: workspace.project.latest_version_id,
            approved_version_id: workspace.project.approved_version_id,
            decision_revision: workspace.project.decision_revision,
        },
        members: workspace.members.map(({ user_id, display_name, role }) => ({
            user_id,
            display_name,
            role,
        })),
        versions: workspace.versions.map(
            ({
                id,
                project_id,
                version_no,
                parent_id,
                duration_ms,
                summary,
                created_by,
                created_at,
            }) => ({
                id,
                project_id,
                version_no,
                parent_id,
                duration_ms,
                summary,
                created_by,
                created_at,
            }),
        ),
        decisions: workspace.decisions.map(
            ({
                id,
                version_id,
                decision,
                actor_id,
                actor_name,
                created_at,
            }) => ({
                id,
                version_id,
                decision,
                actor_id,
                actor_name,
                created_at,
            }),
        ),
        splits: workspace.splits.map((split) => ({
            id: split.id,
            project_id: split.project_id,
            kind: split.kind,
            revision_no: split.revision_no,
            current: latestSplit(workspace.splits, split.kind)?.id === split.id,
            accepted: splitAccepted(split),
            created_by: split.created_by,
            created_at: split.created_at,
            entries: split.entries.map(
                ({ user_id, name, role, basis_points }) => ({
                    user_id,
                    name,
                    role,
                    basis_points,
                }),
            ),
            signoffs: split.signoffs.map(({ user_id, created_at }) => ({
                user_id,
                created_at,
            })),
        })),
    };
    const url = URL.createObjectURL(
        new Blob([JSON.stringify(audit, null, 2)], {
            type: "application/json",
        }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `review-agreement-${workspace.project.id}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
