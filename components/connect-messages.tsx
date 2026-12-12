"use client";

import Link from "next/link";
import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type FormEvent,
    type MouseEvent,
} from "react";
import {
    ArrowLeft,
    ArrowUpRight,
    BellOff,
    Check,
    CheckCheck,
    FileText,
    Flag,
    Inbox,
    LoaderCircle,
    LockKeyhole,
    MessageSquare,
    RefreshCw,
    Send,
    ShieldBan,
    Users,
} from "lucide-react";
import type {
    ConnectDirectory,
    ConnectInbox,
    ConnectListing,
    ConnectThread,
    Introduction,
} from "@/lib/connect";
import { ConnectError, connectRequest } from "@/lib/connect-client";
import { useAccount } from "./account";
import { useHub } from "./hub-context";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";
import "./connect-inbox.css";

const isUuid = (value: string | null): value is string =>
    !!value &&
    value.length === 36 &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
        value,
    );
const denied = (cause: unknown) =>
    cause instanceof ConnectError && [401, 403, 404].includes(cause.status);
const messageFor = (cause: unknown) =>
    cause instanceof Error
        ? cause.message
        : "Connect is unavailable. Please try again.";
const dateLabel = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? "Date unavailable"
        : date.toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
              year: "numeric",
          });
};
const timeLabel = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? ""
        : date.toLocaleTimeString(undefined, {
              hour: "numeric",
              minute: "2-digit",
          });
};
const requestStatus = (request: Introduction) =>
    request.status === "pending" &&
    new Date(request.expires_at).getTime() <= Date.now()
        ? "expired"
        : request.status;
const changed = () => window.dispatchEvent(new Event("connect-changed"));

type WriteResult<T> =
    | { ok: true; value: T }
    | { ok: false; message: string; denied: boolean }
    | null;
type Mutate = <T = Record<string, never>>(
    action: string,
    values: object,
    signal?: AbortSignal,
) => Promise<WriteResult<T>>;

// Read receipts and user actions share one write lock; an account change aborts both.
function useMessageWriter(accountId: string) {
    const alive = useRef(false);
    const write = useRef<AbortController | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        alive.current = true;
        return () => {
            alive.current = false;
            write.current?.abort();
        };
    }, []);
    const mutate: Mutate = useCallback(
        async <T,>(
            action: string,
            values: object,
            signal?: AbortSignal,
        ): Promise<WriteResult<T>> => {
            if (!alive.current || write.current || signal?.aborted) return null;
            const task = new AbortController();
            const abort = () => task.abort();
            signal?.addEventListener("abort", abort, { once: true });
            write.current = task;
            setBusy(true);
            try {
                const value = await connectRequest<T>(
                    accountId,
                    action,
                    values,
                    task.signal,
                );
                if (!alive.current || task.signal.aborted) return null;
                changed();
                return { ok: true, value };
            } catch (cause) {
                if (!alive.current || task.signal.aborted) return null;
                return {
                    ok: false,
                    message: messageFor(cause),
                    denied: denied(cause),
                };
            } finally {
                signal?.removeEventListener("abort", abort);
                if (write.current === task) {
                    write.current = null;
                    if (alive.current) setBusy(false);
                }
            }
        },
        [accountId],
    );
    const isAlive = useCallback(() => alive.current, []);
    return { mutate, busy, isAlive };
}

export function MessagesPage() {
    const { account, loading, sessionError, reload } = useAccount();
    const { open } = useHub();
    return (
        <div className="ci-root">
            <header className="ci-page-heading">
                <div>
                    <p className="ci-eyebrow">
                        <MessageSquare size={15} /> Connect / Messages
                    </p>
                    <h1>Good work starts with a conversation.</h1>
                    <p className="ci-muted">
                        Thoughtful introductions. Direct conversations. Your
                        next collaboration.
                    </p>
                </div>
                <Button asChild variant="outline">
                    <Link href="/connect">
                        <Users size={16} /> Discover collaborators{" "}
                        <ArrowUpRight size={15} />
                    </Link>
                </Button>
            </header>
            {loading ? (
                <div className="ci-empty" role="status">
                    <LoaderCircle className="ci-spin" size={24} />
                    <p>Loading your account…</p>
                </div>
            ) : sessionError ? (
                <div className="ci-notice" role="alert">
                    <p>{sessionError}</p>
                    <Button variant="outline" onClick={() => void reload()}>
                        Retry account
                    </Button>
                </div>
            ) : !account ? (
                <div className="ci-empty ci-gate">
                    <span className="ci-icon-tile">
                        <LockKeyhole size={26} />
                    </span>
                    <h2>Your inbox, just for you.</h2>
                    <p>
                        Sign in to send introductions and message people who
                        have accepted. No conversations are shown while you’re
                        signed out.
                    </p>
                    <Button onClick={() => open({ kind: "account" })}>
                        Sign in to open messages
                    </Button>
                    <Link className="ci-text-link" href="/connect">
                        Explore Connect <ArrowUpRight size={14} />
                    </Link>
                </div>
            ) : (
                <MessagesInbox key={account.id} accountId={account.id} />
            )}
        </div>
    );
}

function MessagesInbox({ accountId }: { accountId: string }) {
    const { mutate, busy, isAlive } = useMessageWriter(accountId);
    const [inbox, setInbox] = useState<ConnectInbox | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [selected, setSelected] = useState<string | null>(null);
    const [highlight, setHighlight] = useState<string | null>(null);
    const [view, setView] = useState<"threads" | "requests">("threads");
    const [direction, setDirection] = useState<"all" | "incoming" | "outgoing">(
        "all",
    );
    const read = useRef<AbortController | null>(null);
    const lastSearch = useRef<string | null>(null);
    const highlighted = useRef<HTMLDivElement | null>(null);
    const scrolled = useRef<string | null>(null);

    const refresh = useCallback(async () => {
        read.current?.abort();
        const task = new AbortController();
        read.current = task;
        try {
            const result = await connectRequest<ConnectInbox>(
                accountId,
                "inbox",
                {},
                task.signal,
            );
            if (isAlive() && !task.signal.aborted) {
                setInbox(result);
                setError("");
            }
        } catch (cause) {
            if (isAlive() && !task.signal.aborted) {
                setInbox(null);
                setError(messageFor(cause));
            }
        }
    }, [accountId, isAlive]);

    const syncLocation = useCallback(() => {
        if (lastSearch.current === window.location.search) return;
        lastSearch.current = window.location.search;
        const params = new URLSearchParams(window.location.search);
        const threadId = params.get("thread")?.toLowerCase() ?? null;
        const requestId = params.get("request")?.toLowerCase() ?? null;
        if (
            (threadId !== null && !isUuid(threadId)) ||
            (requestId !== null && !isUuid(requestId))
        ) {
            setSelected(null);
            setHighlight(null);
            setNotice(
                "This inbox link is invalid. Choose a conversation or introduction below.",
            );
            return;
        }
        setSelected(threadId);
        setHighlight(threadId ? null : requestId);
        setView(!threadId && requestId ? "requests" : "threads");
        setDirection("all");
        setNotice("");
    }, []);

    // Also observe same-page Next navigations, without useSearchParams or a Suspense boundary.
    useEffect(() => {
        const timer = window.setTimeout(syncLocation, 0);
        return () => clearTimeout(timer);
    });
    useEffect(() => {
        const poll = () => {
            if (!document.hidden) {
                syncLocation();
                void refresh();
            }
        };
        const start = window.setTimeout(poll, 0);
        const timer = window.setInterval(poll, 10000);
        window.addEventListener("focus", poll);
        window.addEventListener("popstate", syncLocation);
        document.addEventListener("visibilitychange", poll);
        return () => {
            read.current?.abort();
            clearTimeout(start);
            clearInterval(timer);
            window.removeEventListener("focus", poll);
            window.removeEventListener("popstate", syncLocation);
            document.removeEventListener("visibilitychange", poll);
        };
    }, [refresh, syncLocation]);
    useEffect(() => {
        if (
            view === "requests" &&
            highlight &&
            highlighted.current &&
            scrolled.current !== highlight
        ) {
            highlighted.current.scrollIntoView({
                block: "nearest",
                behavior: "instant",
            });
            scrolled.current = highlight;
        }
    }, [highlight, inbox, view]);

    function chooseThread(threadId: string | null) {
        if (busy || (threadId !== null && !isUuid(threadId))) return;
        setSelected(threadId);
        setHighlight(null);
        setView("threads");
        setNotice("");
        const href = threadId ? `/messages?thread=${threadId}` : "/messages";
        window.history.pushState(window.history.state, "", href);
        lastSearch.current = window.location.search;
    }
    function openThread(
        event: MouseEvent<HTMLAnchorElement>,
        threadId: string,
    ) {
        if (
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            event.button !== 0
        )
            return;
        event.preventDefault();
        chooseThread(threadId);
    }
    async function respond(
        request: Introduction,
        decision: "accept" | "decline" | "cancel",
    ) {
        if (!isUuid(request.id) || busy) return;
        const result = await mutate<{
            threadId: string | null;
            status: "accepted" | "declined" | "cancelled" | "expired";
        }>("respond", {
            requestId: request.id,
            decision,
        });
        if (!result || !isAlive()) return;
        if (!result.ok) {
            setNotice(result.message);
            if (result.denied) setInbox(null);
            void refresh();
            return;
        }
        if (
            result.value.status === "accepted" &&
            isUuid(result.value.threadId)
        ) {
            // The server reuses the pair’s unique thread; accepting never adds project members.
            setSelected(result.value.threadId);
            setView("threads");
            setHighlight(null);
            window.history.pushState(
                window.history.state,
                "",
                `/messages?thread=${result.value.threadId}`,
            );
            lastSearch.current = window.location.search;
            setNotice(
                "Introduction accepted. Messaging is unlocked; project access still needs a separate invitation.",
            );
        } else
            setNotice(
                result.value.status === "expired"
                    ? "This introduction expired. No conversation was opened."
                    : result.value.status === "cancelled"
                      ? "Introduction cancelled."
                      : result.value.status === "declined"
                        ? "Introduction declined."
                        : "The introduction was updated, but its conversation is unavailable. Refresh your inbox to check its status.",
            );
        void refresh();
    }
    function blocked(userId: string) {
        setSelected(null);
        setHighlight(null);
        setInbox(
            (old) =>
                old && {
                    ...old,
                    threads: old.threads.filter(
                        (thread) => thread.peer_id !== userId,
                    ),
                    requests: old.requests.filter(
                        (request) =>
                            request.sender_id !== userId &&
                            request.recipient_id !== userId,
                    ),
                },
        );
        window.history.replaceState(window.history.state, "", "/messages");
        lastSearch.current = window.location.search;
        setNotice(
            "Member blocked. You won’t see each other in discovery or messages.",
        );
        void refresh();
    }

    const pending =
        inbox?.requests.filter(
            (request) =>
                request.recipient_id === accountId &&
                requestStatus(request) === "pending",
        ).length ?? 0;
    const requests =
        inbox?.requests.filter(
            (request) =>
                direction === "all" ||
                (direction === "incoming"
                    ? request.recipient_id === accountId
                    : request.sender_id === accountId),
        ) ?? [];
    return (
        <>
            <div className="ci-toolbar">
                <div className="ci-tabs" aria-label="Inbox views">
                    <button
                        type="button"
                        aria-pressed={view === "threads"}
                        onClick={() => setView("threads")}
                    >
                        <MessageSquare size={16} /> Conversations{" "}
                        {inbox && inbox.unread > 0 && (
                            <span className="ci-count">
                                {inbox.unread}
                                <span className="sr-only"> unread</span>
                            </span>
                        )}
                    </button>
                    <button
                        type="button"
                        aria-pressed={view === "requests"}
                        onClick={() => setView("requests")}
                    >
                        <Users size={16} /> Introductions{" "}
                        {pending > 0 && (
                            <span className="ci-count">
                                {pending}
                                <span className="sr-only">
                                    {" "}
                                    pending incoming
                                </span>
                            </span>
                        )}
                    </button>
                </div>
                <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Refresh inbox"
                    onClick={() => void refresh()}
                >
                    <RefreshCw size={16} />
                </Button>
            </div>
            {notice && (
                <div className="ci-notice" role="status">
                    {notice}
                </div>
            )}
            {error ? (
                <div className="ci-notice ci-error" role="alert">
                    <p>
                        {error} Private inbox content has been cleared until
                        access is checked again.
                    </p>
                    <Button variant="outline" onClick={() => void refresh()}>
                        Retry inbox
                    </Button>
                </div>
            ) : !inbox ? (
                <div className="ci-empty" role="status">
                    <LoaderCircle size={24} className="ci-spin" />
                    <p>Checking your inbox…</p>
                </div>
            ) : view === "requests" ? (
                <div className="ci-request-feed">
                    <div className="ci-section-heading">
                        <div>
                            <h2>Introductions</h2>
                            <p className="ci-muted">
                                Accept to unlock a direct conversation. You
                                decide who gets through.
                            </p>
                        </div>
                        <div
                            className="ci-filter"
                            aria-label="Introduction direction"
                        >
                            {(["all", "incoming", "outgoing"] as const).map(
                                (value) => (
                                    <button
                                        key={value}
                                        aria-pressed={direction === value}
                                        onClick={() => setDirection(value)}
                                    >
                                        {value === "outgoing"
                                            ? "Sent"
                                            : value === "incoming"
                                              ? "Incoming"
                                              : "All"}
                                    </button>
                                ),
                            )}
                        </div>
                    </div>
                    <p className="ci-help">
                        <LockKeyhole size={14} /> Accepting an introduction does
                        not grant project membership.{" "}
                        <Link href="/projects">
                            Invite collaborators separately from a project.
                        </Link>
                    </p>
                    {highlight &&
                        !inbox.requests.some(
                            (request) => request.id === highlight,
                        ) && (
                            <div className="ci-notice" role="status">
                                This introduction is unavailable or outside the
                                latest 300. It may have been removed or access
                                may have changed.
                            </div>
                        )}
                    {requests.length === 0 ? (
                        <div className="ci-empty">
                            <Inbox size={30} />
                            <h3>No introductions here yet.</h3>
                            <p>
                                Find someone whose work resonates, then send a
                                thoughtful introduction.
                            </p>
                            <Link className="ci-text-link" href="/connect">
                                Find collaborators <ArrowUpRight size={14} />
                            </Link>
                        </div>
                    ) : (
                        <div className="ci-request-grid">
                            {requests.map((request) => {
                                const incoming =
                                    request.recipient_id === accountId;
                                const status = requestStatus(request);
                                return (
                                    <div
                                        key={request.id}
                                        ref={
                                            request.id === highlight
                                                ? highlighted
                                                : undefined
                                        }
                                        className={`ci-request-card${request.id === highlight ? " ci-highlight" : ""}`}
                                        aria-label={`${incoming ? "Incoming" : "Sent"} introduction${request.id === highlight ? ", linked introduction" : ""}`}
                                    >
                                        <div className="ci-row ci-between">
                                            <span className="ci-kicker">
                                                {incoming
                                                    ? "Incoming introduction"
                                                    : "Sent introduction"}
                                            </span>
                                            <span
                                                className={`ci-status ci-status-${status}`}
                                            >
                                                {status}
                                            </span>
                                        </div>
                                        <h3>
                                            {incoming
                                                ? request.sender_name
                                                : request.recipient_name}
                                        </h3>
                                        <p className="ci-muted ci-wrap">
                                            {request.listing_title}
                                        </p>
                                        <dl className="ci-request-details">
                                            <div>
                                                <dt>Role</dt>
                                                <dd>{request.role}</dd>
                                            </div>
                                            <div>
                                                <dt>Target date</dt>
                                                <dd>
                                                    {dateLabel(
                                                        `${request.date}T12:00:00`,
                                                    )}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt>Budget</dt>
                                                <dd>
                                                    {request.budget === null
                                                        ? "To discuss"
                                                        : request.budget.toLocaleString(
                                                              undefined,
                                                              {
                                                                  maximumFractionDigits: 2,
                                                              },
                                                          )}
                                                </dd>
                                            </div>
                                            <div>
                                                <dt>Sent</dt>
                                                <dd>
                                                    {dateLabel(
                                                        request.created_at,
                                                    )}
                                                </dd>
                                            </div>
                                        </dl>
                                        <p className="ci-kicker">Scope</p>
                                        <p className="ci-preserve">
                                            {request.scope}
                                        </p>
                                        {request.excerpt && (
                                            <blockquote className="ci-excerpt">
                                                <span>
                                                    <FileText size={14} />{" "}
                                                    Approved text excerpt
                                                </span>
                                                {request.excerpt}
                                            </blockquote>
                                        )}
                                        <p className="ci-help">
                                            {status === "pending"
                                                ? "Expires"
                                                : status === "expired"
                                                  ? "Expired"
                                                  : "Expiry date"}{" "}
                                            {dateLabel(request.expires_at)}
                                        </p>
                                        <div className="ci-actions">
                                            {status === "pending" &&
                                                (incoming ? (
                                                    <>
                                                        <Button
                                                            disabled={busy}
                                                            onClick={() =>
                                                                void respond(
                                                                    request,
                                                                    "accept",
                                                                )
                                                            }
                                                        >
                                                            <Check size={15} />{" "}
                                                            Accept introduction
                                                        </Button>
                                                        <Button
                                                            variant="ghost"
                                                            disabled={busy}
                                                            onClick={() =>
                                                                void respond(
                                                                    request,
                                                                    "decline",
                                                                )
                                                            }
                                                        >
                                                            Decline
                                                        </Button>
                                                    </>
                                                ) : (
                                                    <Button
                                                        variant="outline"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            void respond(
                                                                request,
                                                                "cancel",
                                                            )
                                                        }
                                                    >
                                                        Cancel introduction
                                                    </Button>
                                                ))}
                                            {status === "accepted" &&
                                                isUuid(request.thread_id) && (
                                                    <Button
                                                        asChild
                                                        variant="outline"
                                                    >
                                                        <Link
                                                            href={`/messages?thread=${request.thread_id}`}
                                                            aria-disabled={busy}
                                                            onClick={(event) =>
                                                                openThread(
                                                                    event,
                                                                    request.thread_id!,
                                                                )
                                                            }
                                                        >
                                                            Open conversation{" "}
                                                            <ArrowUpRight
                                                                size={14}
                                                            />
                                                        </Link>
                                                    </Button>
                                                )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            ) : (
                <div
                    className={`ci-messaging-layout${selected ? " ci-has-selection" : ""}`}
                >
                    <div className="ci-inbox-rail">
                        <div className="ci-rail-heading">
                            <h2>Conversations</h2>
                            <span className="ci-muted">
                                {inbox.threads.length}
                            </span>
                        </div>
                        {inbox.threads.length === 0 ? (
                            <div className="ci-rail-empty">
                                <MessageSquare size={25} />
                                <p>No conversations yet.</p>
                                <p className="ci-help">
                                    An accepted introduction opens a
                                    conversation here.
                                </p>
                                <button
                                    className="ci-text-link"
                                    onClick={() => setView("requests")}
                                >
                                    Review introductions{" "}
                                    <ArrowUpRight size={13} />
                                </button>
                            </div>
                        ) : (
                            <ul className="ci-thread-list">
                                {inbox.threads.map((thread) => (
                                    <li key={thread.id}>
                                        <button
                                            className={`ci-thread-link${selected === thread.id ? " ci-selected" : ""}`}
                                            aria-current={
                                                selected === thread.id
                                                    ? "true"
                                                    : undefined
                                            }
                                            disabled={busy}
                                            onClick={() =>
                                                chooseThread(thread.id)
                                            }
                                        >
                                            <span
                                                className="ci-avatar"
                                                aria-hidden="true"
                                            >
                                                {thread.peer_name
                                                    .slice(0, 1)
                                                    .toUpperCase() || "?"}
                                            </span>
                                            <span className="ci-thread-preview">
                                                <span className="ci-row ci-between">
                                                    <b>{thread.peer_name}</b>
                                                    {thread.muted && (
                                                        <BellOff
                                                            size={13}
                                                            aria-label="Muted"
                                                        />
                                                    )}
                                                </span>
                                                <span className="ci-last-message">
                                                    {thread.last_message ||
                                                        "Introduction accepted. Say hello."}
                                                </span>
                                                <span className="ci-help">
                                                    {dateLabel(
                                                        thread.updated_at,
                                                    )}
                                                </span>
                                            </span>
                                            {thread.unread > 0 && (
                                                <span className="ci-count">
                                                    {thread.unread}
                                                    <span className="sr-only">
                                                        {" "}
                                                        unread messages
                                                    </span>
                                                </span>
                                            )}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    <div className="ci-conversation">
                        {selected ? (
                            <ThreadView
                                key={selected}
                                accountId={accountId}
                                threadId={selected}
                                mutate={mutate}
                                busy={busy}
                                refreshInbox={refresh}
                                onBack={() => chooseThread(null)}
                                onBlocked={blocked}
                            />
                        ) : (
                            <div className="ci-empty ci-conversation-empty">
                                <span className="ci-icon-tile">
                                    <MessageSquare size={30} />
                                </span>
                                <h2>A little hello. A new possibility.</h2>
                                <p>
                                    Choose a conversation, or discover people to
                                    make something great with.
                                </p>
                                <Button asChild variant="outline">
                                    <Link href="/connect">
                                        Explore Connect{" "}
                                        <ArrowUpRight size={15} />
                                    </Link>
                                </Button>
                                <p className="ci-help">
                                    <LockKeyhole size={13} /> Messages open only
                                    after an introduction is accepted.
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            )}
            <p className="ci-footnote">
                Showing the latest 300 introductions and conversations. Open
                threads show the latest 300 messages. Updates every 10 seconds
                while visible; access is rechecked on each poll.
            </p>
        </>
    );
}

type Outgoing = {
    key: string;
    body: string;
    attachment: string | null;
    createdAt: string;
    state: "sending" | "failed" | "delivered";
    error?: string;
};
type ThreadProps = {
    accountId: string;
    threadId: string;
    mutate: Mutate;
    busy: boolean;
    refreshInbox: () => Promise<void>;
    onBack: () => void;
    onBlocked: (userId: string) => void;
};

function ThreadView({
    accountId,
    threadId,
    mutate,
    busy,
    refreshInbox,
    onBack,
    onBlocked,
}: ThreadProps) {
    const [data, setData] = useState<ConnectThread | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [body, setBody] = useState("");
    const [attachmentId, setAttachmentId] = useState("");
    const [attachments, setAttachments] = useState<ConnectListing[]>([]);
    const [attachmentError, setAttachmentError] = useState("");
    const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
    const [modal, setModal] = useState<"block" | "report" | null>(null);
    const [reason, setReason] = useState("");
    const [modalError, setModalError] = useState("");
    const alive = useRef(false);
    const read = useRef<AbortController | null>(null);
    const directory = useRef<AbortController | null>(null);
    const scope = useRef<AbortController | null>(null);
    const changing = useRef(false);
    const draft = useRef<HTMLTextAreaElement | null>(null);
    const log = useRef<HTMLDivElement | null>(null);
    const stickToBottom = useRef(true);
    const latestMessageId = data?.messages.at(-1)?.id;

    useEffect(() => {
        if (log.current && stickToBottom.current) {
            log.current.scrollTop = log.current.scrollHeight;
        }
    }, [latestMessageId, outgoing.length]);

    const write: Mutate = useCallback(
        async <T,>(action: string, values: object): Promise<WriteResult<T>> => {
            if (!alive.current || changing.current) return null;
            changing.current = true;
            if (action !== "read") read.current?.abort();
            try {
                return await mutate<T>(action, values, scope.current?.signal);
            } finally {
                changing.current = false;
            }
        },
        [mutate],
    );

    const load = useCallback(async () => {
        if (!isUuid(threadId) || changing.current) return;
        read.current?.abort();
        const task = new AbortController();
        read.current = task;
        try {
            const result = await connectRequest<ConnectThread>(
                accountId,
                "thread",
                { threadId },
                task.signal,
            );
            if (!alive.current || task.signal.aborted) return;
            setData(result);
            setError("");
            const confirmed = new Set(
                result.messages.map((message) => message.request_key),
            );
            setOutgoing((old) =>
                old.filter((message) => !confirmed.has(message.key)),
            );
            const messageIds = [
                ...new Set(
                    result.messages
                        .filter(
                            (message) =>
                                message.sender_id !== accountId &&
                                !message.read_at,
                        )
                        .map((message) => message.id)
                        .filter(isUuid),
                ),
            ].slice(0, 300);
            if (!document.hidden && messageIds.length > 0) {
                const receipt = await write("read", { threadId, messageIds });
                if (!alive.current || task.signal.aborted || !receipt) return;
                if (!receipt.ok) {
                    setData(null);
                    setError(
                        `Couldn’t confirm conversation access or mark messages read. ${receipt.message}`,
                    );
                    return;
                }
                setData(
                    (old) =>
                        old && {
                            ...old,
                            thread: {
                                ...old.thread,
                                unread: Math.max(
                                    0,
                                    old.thread.unread - messageIds.length,
                                ),
                            },
                        },
                );
                void refreshInbox();
            }
        } catch (cause) {
            if (alive.current && !task.signal.aborted) {
                setData(null);
                setError(messageFor(cause));
                setModal(null);
            }
        }
    }, [accountId, threadId, write, refreshInbox]);

    const loadAttachments = useCallback(async () => {
        directory.current?.abort();
        const task = new AbortController();
        directory.current = task;
        try {
            const result = await connectRequest<ConnectDirectory>(
                accountId,
                "directory",
                {},
                task.signal,
            );
            if (alive.current && !task.signal.aborted) {
                const approved = result.own.filter(
                    (listing) =>
                        listing.owner_id === accountId &&
                        listing.approved &&
                        !listing.hidden &&
                        listing.cleared &&
                        !!listing.excerpt?.trim(),
                );
                setAttachments(approved);
                setAttachmentId((current) =>
                    approved.some((listing) => listing.id === current)
                        ? current
                        : "",
                );
                setAttachmentError("");
            }
        } catch (cause) {
            if (alive.current && !task.signal.aborted) {
                setAttachments([]);
                setAttachmentId("");
                setAttachmentError(messageFor(cause));
            }
        }
    }, [accountId]);

    useEffect(() => {
        alive.current = true;
        scope.current = new AbortController();
        const poll = () => {
            if (!document.hidden) void load();
        };
        const focus = () => {
            if (!document.hidden) {
                void load();
                void loadAttachments();
            }
        };
        const start = window.setTimeout(focus, 0);
        const timer = window.setInterval(poll, 10000);
        window.addEventListener("focus", focus);
        document.addEventListener("visibilitychange", focus);
        return () => {
            alive.current = false;
            read.current?.abort();
            directory.current?.abort();
            scope.current?.abort();
            clearTimeout(start);
            clearInterval(timer);
            window.removeEventListener("focus", focus);
            document.removeEventListener("visibilitychange", focus);
        };
    }, [load, loadAttachments]);

    function handleFailure(result: { message: string; denied: boolean }) {
        if (result.denied) {
            read.current?.abort();
            setData(null);
            setError(result.message);
            setModal(null);
        } else setNotice(result.message);
    }
    async function deliver(message: Outgoing) {
        if (!data || busy) return;
        setOutgoing((old) =>
            old.map((item) =>
                item.key === message.key
                    ? { ...item, state: "sending", error: undefined }
                    : item,
            ),
        );
        const result = await write<{ messageId: string }>("send", {
            threadId,
            body: message.body,
            attachment: message.attachment,
            requestKey: message.key,
        });
        if (!alive.current) return;
        if (!result) {
            setOutgoing((old) =>
                old.map((item) =>
                    item.key === message.key
                        ? {
                              ...item,
                              state: "failed",
                              error: "Another update was in progress. Retry this message unchanged.",
                          }
                        : item,
                ),
            );
            return;
        }
        if (!result.ok) {
            setOutgoing((old) =>
                old.map((item) =>
                    item.key === message.key
                        ? { ...item, state: "failed", error: result.message }
                        : item,
                ),
            );
            if (result.denied) handleFailure(result);
            return;
        }
        setOutgoing((old) =>
            old.map((item) =>
                item.key === message.key
                    ? { ...item, state: "delivered", error: undefined }
                    : item,
            ),
        );
        void load();
        void refreshInbox();
    }
    function send(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!data || busy || !body.trim()) return;
        const attachment = attachments.find(
            (listing) => listing.id === attachmentId,
        );
        if (attachmentId && !attachment) {
            setNotice(
                "This text excerpt is no longer approved or available. Choose another, or remove the attachment.",
            );
            return;
        }
        const message: Outgoing = {
            key: crypto.randomUUID(),
            body: body.trim(),
            attachment: attachment?.excerpt ?? null,
            createdAt: new Date().toISOString(),
            state: "sending",
        };
        setOutgoing((old) => [...old, message]);
        setBody("");
        setAttachmentId("");
        setNotice("");
        void deliver(message);
    }
    function editFailed(message: Outgoing) {
        if (busy) return;
        if (
            body.trim() &&
            !window.confirm(
                "Replace the current draft with this failed message?",
            )
        )
            return;
        setBody(message.body);
        setAttachmentId(
            attachments.find(
                (listing) => listing.excerpt === message.attachment,
            )?.id ?? "",
        );
        setOutgoing((old) => old.filter((item) => item.key !== message.key));
        setNotice(
            "Editing creates a new send request. The original may already have reached the server if its response was lost. Retry unchanged to avoid duplicates.",
        );
        draft.current?.focus();
    }
    async function mute() {
        if (!data || busy) return;
        const muted = !data.thread.muted;
        const result = await write("mute", { threadId, muted });
        if (!alive.current || !result) return;
        if (!result.ok) {
            handleFailure(result);
            return;
        }
        setData((old) => old && { ...old, thread: { ...old.thread, muted } });
        setNotice(
            muted
                ? "Conversation muted. You can still open and reply here."
                : "Conversation unmuted.",
        );
        void refreshInbox();
    }
    async function confirmBlock() {
        if (!data || busy || !isUuid(data.thread.peer_id)) return;
        const userId = data.thread.peer_id;
        const result = await write("block", { userId, blocked: true });
        if (!alive.current || !result) return;
        if (!result.ok) {
            setModalError(result.message);
            if (result.denied) handleFailure(result);
            return;
        }
        read.current?.abort();
        directory.current?.abort();
        setData(null);
        setOutgoing([]);
        setBody("");
        setModal(null);
        onBlocked(userId);
    }
    async function report(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!data || busy || !reason.trim() || !isUuid(data.thread.peer_id))
            return;
        const result = await write("report", {
            userId: data.thread.peer_id,
            threadId,
            reason: reason.trim(),
        });
        if (!alive.current || !result) return;
        if (!result.ok) {
            setModalError(result.message);
            if (result.denied) handleFailure(result);
            return;
        }
        setModal(null);
        setReason("");
        setNotice(
            "Report saved for review. Reporting does not automatically block this member.",
        );
    }
    function showModal(value: "block" | "report") {
        setModalError("");
        setModal(value);
    }

    if (!data)
        return (
            <div className="ci-thread-unavailable">
                <Button variant="ghost" disabled={busy} onClick={onBack}>
                    <ArrowLeft size={16} /> All conversations
                </Button>
                {error ? (
                    <div className="ci-empty" role="alert">
                        <LockKeyhole size={30} />
                        <h2>Conversation unavailable</h2>
                        <p>{error}</p>
                        <p className="ci-help">
                            Messages have been cleared. Retry to recheck access.
                        </p>
                        <Button variant="outline" onClick={() => void load()}>
                            <RefreshCw size={15} /> Retry conversation
                        </Button>
                    </div>
                ) : (
                    <div className="ci-empty" role="status">
                        <LoaderCircle size={26} className="ci-spin" />
                        <p>Checking conversation access…</p>
                    </div>
                )}
            </div>
        );

    const confirmed = new Set(
        data.messages.map((message) => message.request_key),
    );
    return (
        <>
            <div className="ci-thread-heading">
                <div className="ci-row">
                    <Button
                        variant="ghost"
                        size="icon"
                        disabled={busy}
                        onClick={onBack}
                        aria-label="Back to conversations"
                    >
                        <ArrowLeft size={17} />
                    </Button>
                    <span className="ci-avatar" aria-hidden="true">
                        {data.thread.peer_name.slice(0, 1).toUpperCase()}
                    </span>
                    <div>
                        <h2>{data.thread.peer_name}</h2>
                        <p className="ci-help">
                            Accepted connection
                            {data.thread.muted ? " · Muted" : ""}
                        </p>
                    </div>
                </div>
                <div className="ci-row ci-thread-tools">
                    <Button
                        size="icon"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void mute()}
                        aria-label={
                            data.thread.muted
                                ? "Unmute conversation"
                                : "Mute conversation"
                        }
                        title={
                            data.thread.muted
                                ? "Unmute conversation"
                                : "Mute conversation"
                        }
                    >
                        <BellOff size={17} />
                    </Button>
                    <Button
                        size="icon"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => showModal("report")}
                        aria-label="Report member"
                        title="Report member"
                    >
                        <Flag size={17} />
                    </Button>
                    <Button
                        size="icon"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => showModal("block")}
                        aria-label="Block member"
                        title="Block member"
                    >
                        <ShieldBan size={17} />
                    </Button>
                </div>
            </div>
            <div className="ci-project-boundary">
                <LockKeyhole size={14} />
                <span>
                    Messaging does not grant project access.{" "}
                    <Link href="/projects">
                        Send a separate project invitation.
                    </Link>
                </span>
            </div>
            {notice && (
                <div className="ci-notice" role="status">
                    {notice}
                </div>
            )}
            <div
                ref={log}
                className="ci-message-log"
                onScroll={() => {
                    const element = log.current;
                    if (element)
                        stickToBottom.current =
                            element.scrollHeight -
                                element.scrollTop -
                                element.clientHeight <
                            96;
                }}
                role="log"
                aria-label={`Conversation with ${data.thread.peer_name}`}
                aria-live="polite"
                aria-relevant="additions text"
            >
                <p className="ci-log-start">
                    Latest 300 messages · Only conversation participants can
                    open this thread.
                </p>
                {data.messages.length === 0 && outgoing.length === 0 && (
                    <div className="ci-empty">
                        <MessageSquare size={28} />
                        <h3>You’re connected.</h3>
                        <p>
                            Introduce yourself and talk through the work you’d
                            like to make together.
                        </p>
                    </div>
                )}
                {data.messages.map((message) => (
                    <div
                        key={message.id}
                        className={`ci-message${message.sender_id === accountId ? " ci-mine" : ""}`}
                    >
                        <div className="ci-bubble">
                            <p className="ci-preserve">{message.body}</p>
                            {message.attachment && (
                                <blockquote className="ci-excerpt">
                                    <span>
                                        <FileText size={13} /> Approved text
                                        excerpt
                                    </span>
                                    {message.attachment}
                                </blockquote>
                            )}
                        </div>
                        <div className="ci-message-meta">
                            <time
                                dateTime={message.created_at}
                                title={dateLabel(message.created_at)}
                            >
                                {timeLabel(message.created_at)}
                            </time>
                            {message.sender_id === accountId && (
                                <span>
                                    {message.read_at ? (
                                        <CheckCheck size={13} />
                                    ) : (
                                        <Check size={13} />
                                    )}
                                    {message.read_at ? "Read" : "Delivered"}
                                </span>
                            )}
                        </div>
                    </div>
                ))}
                {outgoing
                    .filter((message) => !confirmed.has(message.key))
                    .map((message) => (
                        <div
                            key={message.key}
                            className={`ci-message ci-mine${message.state === "failed" ? " ci-message-failed" : ""}`}
                        >
                            <div className="ci-bubble">
                                <p className="ci-preserve">{message.body}</p>
                                {message.attachment && (
                                    <blockquote className="ci-excerpt">
                                        <span>
                                            <FileText size={13} /> Approved text
                                            excerpt
                                        </span>
                                        {message.attachment}
                                    </blockquote>
                                )}
                            </div>
                            <div className="ci-message-meta">
                                <time dateTime={message.createdAt}>
                                    {timeLabel(message.createdAt)}
                                </time>
                                <span>
                                    {message.state === "sending" ? (
                                        <LoaderCircle
                                            size={13}
                                            className="ci-spin"
                                        />
                                    ) : message.state === "delivered" ? (
                                        <Check size={13} />
                                    ) : null}
                                    {message.state === "sending"
                                        ? "Sending…"
                                        : message.state === "failed"
                                          ? "Failed"
                                          : "Delivered"}
                                </span>
                            </div>
                            {message.state === "failed" && (
                                <div className="ci-send-error" role="alert">
                                    <p>{message.error}</p>
                                    <div className="ci-row">
                                        <Button
                                            variant="outline"
                                            disabled={busy}
                                            onClick={() =>
                                                void deliver(message)
                                            }
                                        >
                                            Retry unchanged
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            disabled={busy}
                                            onClick={() => editFailed(message)}
                                        >
                                            Edit as new
                                        </Button>
                                    </div>
                                    <p className="ci-help">
                                        Retry reuses the same request key, so a
                                        lost response won’t send twice.
                                    </p>
                                </div>
                            )}
                        </div>
                    ))}
            </div>
            <form className="ci-composer" onSubmit={send}>
                <label className="sr-only" htmlFor="ci-message-draft">
                    Your message
                </label>
                <textarea
                    id="ci-message-draft"
                    ref={draft}
                    value={body}
                    onChange={(event) => setBody(event.target.value)}
                    disabled={busy}
                    maxLength={4000}
                    rows={3}
                    required
                    placeholder="Say hello. Share the idea, not private project material."
                />
                <div className="ci-composer-bottom">
                    <label className="ci-attachment-label">
                        <FileText size={15} />
                        <span className="sr-only">
                            Attach approved text only
                        </span>
                        <select
                            aria-label="Attach approved text only"
                            value={attachmentId}
                            disabled={busy || attachments.length === 0}
                            onChange={(event) =>
                                setAttachmentId(event.target.value)
                            }
                        >
                            <option value="">
                                Approved text only · no attachment
                            </option>
                            {attachments.map((listing) => (
                                <option key={listing.id} value={listing.id}>
                                    {listing.title} — approved text
                                </option>
                            ))}
                        </select>
                    </label>
                    <Button type="submit" disabled={busy || !body.trim()}>
                        <Send size={15} /> Send
                    </Button>
                </div>
                {attachmentId &&
                    attachments.find((listing) => listing.id === attachmentId)
                        ?.excerpt && (
                        <blockquote className="ci-excerpt">
                            <span>Selected approved text</span>
                            {
                                attachments.find(
                                    (listing) => listing.id === attachmentId,
                                )?.excerpt
                            }
                        </blockquote>
                    )}
                <div className="ci-row ci-between">
                    <p className="ci-help">
                        Plain text only. No files, uploads, URLs, or private
                        project references.
                    </p>
                    <span className="ci-help">{body.length}/4000</span>
                </div>
                {attachmentError && (
                    <div className="ci-help" role="status">
                        Approved excerpts unavailable: {attachmentError}{" "}
                        <button
                            type="button"
                            className="ci-text-link"
                            onClick={() => void loadAttachments()}
                        >
                            Retry excerpts
                        </button>
                    </div>
                )}
                {!attachmentError && attachments.length === 0 && (
                    <p className="ci-help">
                        Only your approved, visible, rights-cleared listings
                        with a text excerpt can be attached.
                    </p>
                )}
            </form>
            {modal === "block" && (
                <Modal
                    title="Block this member?"
                    close={() => {
                        if (!busy) setModal(null);
                    }}
                >
                    <div className="ci-root ci-modal-content">
                        <p>
                            Blocking removes both of you from each other’s
                            discovery results and prevents messages in either
                            direction. This conversation will be cleared from
                            your inbox.
                        </p>
                        <p className="ci-help">
                            Blocking is separate from reporting. It does not
                            change project membership.
                        </p>
                        {modalError && (
                            <p className="ci-error" role="alert">
                                {modalError}
                            </p>
                        )}
                        <div className="ci-actions">
                            <Button
                                className="ci-danger-button"
                                disabled={busy}
                                onClick={() => void confirmBlock()}
                            >
                                <ShieldBan size={16} />{" "}
                                {busy ? "Blocking…" : "Block member"}
                            </Button>
                            <Button
                                variant="ghost"
                                disabled={busy}
                                onClick={() => setModal(null)}
                            >
                                Keep connection
                            </Button>
                        </div>
                    </div>
                </Modal>
            )}
            {modal === "report" && (
                <Modal
                    title="Report this member"
                    close={() => {
                        if (!busy) setModal(null);
                    }}
                >
                    <form
                        className="ci-root ci-modal-content"
                        onSubmit={report}
                    >
                        <p>
                            Tell us what happened. Your reason is saved with the
                            report for review.
                        </p>
                        <label className="ci-label" htmlFor="ci-report-reason">
                            Reason
                            <textarea
                                id="ci-report-reason"
                                value={reason}
                                onChange={(event) =>
                                    setReason(event.target.value)
                                }
                                rows={5}
                                maxLength={2000}
                                required
                                disabled={busy}
                                placeholder="Describe the concern in plain text. Don’t include private files or links."
                            />
                        </label>
                        {modalError && (
                            <p className="ci-error" role="alert">
                                {modalError}
                            </p>
                        )}
                        <div className="ci-actions">
                            <Button
                                type="submit"
                                disabled={busy || !reason.trim()}
                            >
                                <Flag size={15} />{" "}
                                {busy ? "Saving…" : "Submit report"}
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => setModal(null)}
                            >
                                Cancel
                            </Button>
                        </div>
                    </form>
                </Modal>
            )}
        </>
    );
}
