"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type FormEvent,
} from "react";
import { FolderLock, Plus } from "lucide-react";
import type { ReviewProjectSummary } from "@/lib/review";
import { ReviewError, reviewRequest } from "../lib/review-client";
import { useAccount } from "./account";
import { useHub } from "./hub-context";
import { Button } from "./ui/button";
import "./review.css";

export function ReviewProjects() {
    const { account, configured } = useAccount();
    const { open } = useHub();
    if (!account)
        return (
            <section
                className="review-root review-panel"
                aria-labelledby="review-projects-title"
            >
                <div className="review-eyebrow">
                    <FolderLock size={16} /> Private collaboration
                </div>
                <h2 id="review-projects-title">Your review projects</h2>
                <p className="review-muted">
                    Versioned mixes, exact-time feedback and contributor split
                    sign-offs. Only project members have access.
                </p>
                <Button
                    type="button"
                    variant="outline"
                    onClick={() => open({ kind: "account" })}
                >
                    {configured
                        ? "Connect your account"
                        : "Account setup & sign-in"}
                </Button>
                {!configured && (
                    <p className="review-help">
                        Private reviews need a configured music account service.
                    </p>
                )}
            </section>
        );
    return <ProjectList key={account.id} accountId={account.id} />;
}

function ProjectList({ accountId }: { accountId: string }) {
    const router = useRouter();
    const [projects, setProjects] = useState<ReviewProjectSummary[] | null>(
        null,
    );
    const [error, setError] = useState("");
    const [title, setTitle] = useState("");
    const [creating, setCreating] = useState(false);
    const alive = useRef(false);
    const read = useRef<AbortController | null>(null);
    const write = useRef<AbortController | null>(null);

    const reload = useCallback(async () => {
        read.current?.abort();
        const task = new AbortController();
        read.current = task;
        try {
            const result = await reviewRequest<{
                projects: ReviewProjectSummary[];
            }>(accountId, "list", {}, task.signal);
            if (!task.signal.aborted && alive.current) {
                setProjects(result.projects);
                setError("");
            }
        } catch (cause) {
            if (task.signal.aborted || !alive.current) return;
            if (
                cause instanceof ReviewError &&
                [401, 403, 404].includes(cause.status)
            )
                setProjects(null);
            setError(
                cause instanceof Error
                    ? cause.message
                    : "Could not load review projects.",
            );
        }
    }, [accountId]);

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

    async function create(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!title.trim() || write.current) return;
        const task = new AbortController();
        write.current = task;
        setCreating(true);
        setError("");
        try {
            const result = await reviewRequest<{ projectId: string }>(
                accountId,
                "create",
                { title: title.trim() },
                task.signal,
            );
            if (alive.current && !task.signal.aborted)
                router.push(`/projects/${result.projectId}`);
        } catch (cause) {
            if (alive.current && !task.signal.aborted) {
                if (
                    cause instanceof ReviewError &&
                    [401, 403, 404].includes(cause.status)
                ) {
                    setProjects(null);
                    void reload();
                }
                setError(
                    cause instanceof Error
                        ? cause.message
                        : "Could not create the project.",
                );
            }
        } finally {
            if (write.current === task) write.current = null;
            if (alive.current && !task.signal.aborted) setCreating(false);
        }
    }

    const owned =
        projects?.filter((project) => project.owner_id === accountId) ?? [];
    const shared =
        projects?.filter((project) => project.owner_id !== accountId) ?? [];
    return (
        <section
            className="review-root review-projects"
            aria-labelledby="review-projects-title"
        >
            <div className="review-row review-between">
                <div>
                    <div className="review-eyebrow">
                        <FolderLock size={16} /> Private collaboration
                    </div>
                    <h2 id="review-projects-title">Your review projects</h2>
                </div>
                <span className="review-badge">Live · members only</span>
            </div>
            <form onSubmit={create} className="review-create-form">
                <label className="review-label" htmlFor="review-project-title">
                    New project title
                    <input
                        id="review-project-title"
                        className="field"
                        value={title}
                        maxLength={120}
                        required
                        placeholder="e.g. Night Drive — mix review"
                        onChange={(event) => setTitle(event.target.value)}
                        disabled={creating}
                    />
                </label>
                <Button type="submit" disabled={creating || !title.trim()}>
                    <Plus size={16} />
                    {creating ? "Creating…" : "Create private project"}
                </Button>
            </form>
            {error && (
                <div className="review-notice" role="alert">
                    {error}{" "}
                    <button
                        type="button"
                        className="review-text-button"
                        onClick={() => void reload()}
                    >
                        Retry
                    </button>
                </div>
            )}
            {projects === null && !error && (
                <p role="status" className="review-muted">
                    Loading your authorized projects…
                </p>
            )}
            {projects?.length === 0 && (
                <div className="review-empty">
                    No review projects yet. Create one above, or ask a project
                    owner to grant your verified account access.
                </div>
            )}
            {[
                ["Owned by you", owned],
                ["Shared with you", shared],
            ].map(([heading, items]) => {
                const list = items as ReviewProjectSummary[];
                return (
                    list.length > 0 && (
                        <div
                            key={heading as string}
                            className="review-project-group"
                        >
                            <h3>{heading as string}</h3>
                            <div className="review-project-grid">
                                {list.map((project) => (
                                    <Link
                                        key={project.id}
                                        href={`/projects/${project.id}`}
                                        className="review-project-card"
                                    >
                                        <div className="review-row review-between">
                                            <FolderLock size={20} />
                                            <span className="review-badge">
                                                {project.role}
                                            </span>
                                        </div>
                                        <h3>{project.title}</h3>
                                        <p className="review-muted">
                                            {project.latest_version_id
                                                ? "Versioned mix review"
                                                : "Ready for the first delivery"}
                                        </p>
                                        <div className="review-row">
                                            <span
                                                className={
                                                    project.approved_version_id
                                                        ? "review-badge review-success"
                                                        : "review-badge"
                                                }
                                            >
                                                {project.approved_version_id
                                                    ? "Mix approval recorded"
                                                    : "No approved mix"}
                                            </span>
                                        </div>
                                        <p className="review-help">
                                            Created{" "}
                                            {new Date(
                                                project.created_at,
                                            ).toLocaleDateString()}
                                        </p>
                                    </Link>
                                ))}
                            </div>
                        </div>
                    )
                );
            })}
        </section>
    );
}
