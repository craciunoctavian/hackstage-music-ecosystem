"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import {
    ArrowUpRight,
    Bell,
    Check,
    CheckCheck,
    Inbox,
    LoaderCircle,
    LockKeyhole,
    Mail,
    MessageSquare,
    RefreshCw,
    ShieldCheck,
    Users,
} from "lucide-react";
import type { ConnectAlert, ConnectAlerts } from "@/lib/connect";
import { ConnectError, connectRequest } from "@/lib/connect-client";
import { useAccount } from "./account";
import { useHub } from "./hub-context";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";
import "./connect-inbox.css";

const uuidPattern =
    "[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}";
const validId = (value: string) =>
    value.length === 36 && new RegExp(`^${uuidPattern}$`).test(value);
const destinationPattern = new RegExp(
    `^(?:/messages\\?(?:request|thread)=${uuidPattern}|/projects/${uuidPattern})$`,
);
const validDestination = (value: unknown): value is string =>
    typeof value === "string" && destinationPattern.exec(value)?.[0] === value;
const messageFor = (cause: unknown) =>
    cause instanceof Error
        ? cause.message
        : "Alerts are unavailable. Try again shortly.";
const dateLabel = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
        ? "Date unavailable"
        : date.toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
          });
};

// Private message, project and comment content never appears in notification previews.
function alertCopy(kind: string) {
    switch (kind) {
        case "message":
            return {
                title: "New message",
                body: "You received a message. Open the conversation to read it.",
                icon: MessageSquare,
            };
        case "introduction":
            return {
                title: "New introduction",
                body: "You received a professional introduction.",
                icon: Users,
            };
        case "introduction_response":
            return {
                title: "Introduction response",
                body: "An introduction has a response. Open it to see what’s next.",
                icon: Users,
            };
        case "review_mention":
            return {
                title: "Review mention",
                body: "You were mentioned in a review comment.",
                icon: Bell,
            };
        case "review_reply":
            return {
                title: "Review response",
                body: "A review comment received a response.",
                icon: MessageSquare,
            };
        case "review_delivery":
            return {
                title: "Review delivery",
                body: "A new review version was delivered.",
                icon: Inbox,
            };
        case "review_decision":
            return {
                title: "Review decision",
                body: "A review decision was recorded.",
                icon: ShieldCheck,
            };
        default:
            return {
                title: "Collaboration update",
                body: "Open this update to view details if you still have access.",
                icon: Bell,
            };
    }
}

export function AlertsPage() {
    return (
        <div className="ci-root ci-alerts-page">
            <header className="ci-page-heading">
                <div>
                    <p className="ci-eyebrow">
                        <Bell size={15} /> Connect / Alerts
                    </p>
                    <h1>The important things, in one place.</h1>
                    <p className="ci-muted">
                        Introductions, messages, and updates from your private
                        collaborations.
                    </p>
                </div>
                <Button asChild variant="outline">
                    <Link href="/messages">
                        <MessageSquare size={16} /> Open messages{" "}
                        <ArrowUpRight size={15} />
                    </Link>
                </Button>
            </header>
            <AccountAlerts />
        </div>
    );
}

/** A complete modal, for the notifications branch in Panels. Do not wrap in another Modal. */
export function AlertsPanel({ close }: { close: () => void }) {
    return (
        <Modal title="Alerts" close={close}>
            <div className="ci-root ci-alert-panel">
                <AccountAlerts compact onNavigate={close} />
                <div className="ci-panel-footer">
                    <Link
                        className="ci-text-link"
                        href="/alerts"
                        onClick={close}
                    >
                        View all alerts <ArrowUpRight size={14} />
                    </Link>
                </div>
            </div>
        </Modal>
    );
}

function AccountAlerts({
    compact = false,
    onNavigate,
}: {
    compact?: boolean;
    onNavigate?: () => void;
}) {
    const { account, loading, sessionError, reload } = useAccount();
    const { open } = useHub();
    if (loading)
        return (
            <div className="ci-empty" role="status">
                <LoaderCircle size={24} className="ci-spin" />
                <p>Loading your account…</p>
            </div>
        );
    if (sessionError)
        return (
            <div className="ci-notice ci-error" role="alert">
                <p>{sessionError}</p>
                <Button variant="outline" onClick={() => void reload()}>
                    Retry account
                </Button>
            </div>
        );
    if (!account)
        return (
            <div className="ci-empty ci-gate">
                <span className="ci-icon-tile">
                    <LockKeyhole size={26} />
                </span>
                <h2>Your updates stay private.</h2>
                <p>
                    Sign in to see real alerts for your introductions, messages,
                    and projects. Nothing is shown while you’re signed out.
                </p>
                <Button onClick={() => open({ kind: "account" })}>
                    Sign in to view alerts
                </Button>
                <Link
                    className="ci-text-link"
                    href="/connect"
                    onClick={onNavigate}
                >
                    Explore Connect <ArrowUpRight size={14} />
                </Link>
            </div>
        );
    return (
        <AlertsList
            key={account.id}
            accountId={account.id}
            compact={compact}
            onNavigate={onNavigate}
        />
    );
}

function AlertsList({
    accountId,
    compact,
    onNavigate,
}: {
    accountId: string;
    compact: boolean;
    onNavigate?: () => void;
}) {
    const router = useRouter();
    const [data, setData] = useState<ConnectAlerts | null>(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [preferenceNotice, setPreferenceNotice] = useState("");
    const [busy, setBusy] = useState("");
    const [unavailable, setUnavailable] = useState<string[]>([]);
    const alive = useRef(false);
    const read = useRef<AbortController | null>(null);
    const write = useRef<AbortController | null>(null);

    const refresh = useCallback(async () => {
        if (write.current) return;
        read.current?.abort();
        const task = new AbortController();
        read.current = task;
        try {
            const result = await connectRequest<ConnectAlerts>(
                accountId,
                "alerts",
                {},
                task.signal,
            );
            if (alive.current && !task.signal.aborted) {
                setData(result);
                setError("");
            }
        } catch (cause) {
            if (alive.current && !task.signal.aborted) {
                setData(null);
                setError(messageFor(cause));
            }
        }
    }, [accountId]);

    useEffect(() => {
        alive.current = true;
        const poll = () => {
            if (!document.hidden) void refresh();
        };
        const start = window.setTimeout(poll, 0);
        const timer = window.setInterval(poll, 10000);
        window.addEventListener("focus", poll);
        window.addEventListener("connect-changed", poll);
        document.addEventListener("visibilitychange", poll);
        return () => {
            alive.current = false;
            read.current?.abort();
            write.current?.abort();
            clearTimeout(start);
            clearInterval(timer);
            window.removeEventListener("focus", poll);
            window.removeEventListener("connect-changed", poll);
            document.removeEventListener("visibilitychange", poll);
        };
    }, [refresh]);

    async function act(
        action: "alertRead" | "emailPreference" | "openAlert",
        values: { alertId: string | null } | { enabled: boolean },
        token: string,
    ) {
        if (write.current || !alive.current) return;
        if (
            "alertId" in values &&
            values.alertId !== null &&
            !validId(values.alertId)
        ) {
            setNotice("This alert is unavailable.");
            return;
        }
        read.current?.abort();
        const task = new AbortController();
        write.current = task;
        setBusy(token);
        setNotice("");
        if (action === "emailPreference") setPreferenceNotice("");
        try {
            const result = await connectRequest<{ href?: unknown }>(
                accountId,
                action,
                values,
                task.signal,
            );
            if (!alive.current || task.signal.aborted) return;
            if (action === "emailPreference" && "enabled" in values) {
                setData((old) => old && { ...old, emailOptIn: values.enabled });
                setPreferenceNotice(
                    values.enabled
                        ? "Email opt-in saved. Email sending is not configured; no email will be sent."
                        : "Email opt-in turned off and saved.",
                );
            } else if ("alertId" in values) {
                const alertId = values.alertId;
                setData((old) => {
                    if (!old) return old;
                    const readAt = new Date().toISOString();
                    const count =
                        alertId === null
                            ? old.unread
                            : old.alerts.some(
                                    (alert) =>
                                        alert.id === alertId && !alert.read_at,
                                )
                              ? 1
                              : 0;
                    return {
                        ...old,
                        unread: Math.max(0, old.unread - count),
                        alerts: old.alerts.map((alert) =>
                            (alertId === null || alert.id === alertId) &&
                            !alert.read_at
                                ? { ...alert, read_at: readAt }
                                : alert,
                        ),
                    };
                });
                if (action === "openAlert") {
                    // The RPC rechecks SQL access. Never route from notification data or a raw URL.
                    if (!validDestination(result.href)) {
                        if (alertId)
                            setUnavailable((old) => [
                                ...new Set([...old, alertId]),
                            ]);
                        setNotice(
                            "This alert’s destination is unavailable. No page was opened.",
                        );
                    } else {
                        router.push(result.href);
                        onNavigate?.();
                    }
                } else
                    setNotice(
                        alertId === null
                            ? "All alerts marked as read."
                            : "Alert marked as read.",
                    );
            }
            window.dispatchEvent(new Event("connect-changed"));
        } catch (cause) {
            if (!alive.current || task.signal.aborted) return;
            if (
                action === "openAlert" &&
                cause instanceof ConnectError &&
                [403, 404].includes(cause.status)
            ) {
                if ("alertId" in values && values.alertId) {
                    const alertId = values.alertId;
                    setUnavailable((old) => [...new Set([...old, alertId])]);
                }
                setNotice(
                    "This alert is no longer available. It may have been removed, blocked, or your access may have changed.",
                );
            } else {
                setNotice(messageFor(cause));
                if (
                    cause instanceof ConnectError &&
                    [401, 403, 404].includes(cause.status)
                )
                    setData(null);
            }
        } finally {
            if (write.current === task) write.current = null;
            if (alive.current && !task.signal.aborted) {
                setBusy("");
                void refresh();
            }
        }
    }

    if (!data)
        return error ? (
            <div className="ci-notice ci-error" role="alert">
                <p>{error}</p>
                <Button variant="outline" onClick={() => void refresh()}>
                    <RefreshCw size={15} /> Retry alerts
                </Button>
            </div>
        ) : (
            <div className="ci-empty" role="status">
                <LoaderCircle size={24} className="ci-spin" />
                <p>Checking your alerts…</p>
                {notice && <p role="alert">{notice}</p>}
            </div>
        );

    function alertItem(alert: ConnectAlert) {
        const copy = alertCopy(alert.kind);
        const Icon = copy.icon;
        const isUnavailable = unavailable.includes(alert.id);
        return (
            <li
                key={alert.id}
                className={`ci-alert-item${!alert.read_at ? " ci-alert-unread" : ""}`}
            >
                <span className="ci-alert-icon" aria-hidden="true">
                    <Icon size={19} />
                </span>
                <div className="ci-alert-content">
                    <div className="ci-row ci-between">
                        <h3>{copy.title}</h3>
                        {!alert.read_at && (
                            <span
                                className="ci-unread-dot"
                                aria-label="Unread"
                            />
                        )}
                    </div>
                    <p className="ci-muted">{copy.body}</p>
                    <time className="ci-help" dateTime={alert.created_at}>
                        {dateLabel(alert.created_at)}
                    </time>
                    <div className="ci-alert-actions">
                        <Button
                            variant="ghost"
                            disabled={!!busy || isUnavailable}
                            onClick={() =>
                                void act(
                                    "openAlert",
                                    { alertId: alert.id },
                                    `open:${alert.id}`,
                                )
                            }
                        >
                            {busy === `open:${alert.id}` ? (
                                <LoaderCircle className="ci-spin" size={14} />
                            ) : (
                                <ArrowUpRight size={14} />
                            )}
                            {isUnavailable ? "Unavailable" : "Open update"}
                        </Button>
                        {!alert.read_at && (
                            <Button
                                variant="ghost"
                                disabled={!!busy}
                                onClick={() =>
                                    void act(
                                        "alertRead",
                                        { alertId: alert.id },
                                        `read:${alert.id}`,
                                    )
                                }
                            >
                                <Check size={14} /> Mark read
                            </Button>
                        )}
                    </div>
                    {isUnavailable && (
                        <p className="ci-help">
                            Access is required to open this update.
                        </p>
                    )}
                </div>
            </li>
        );
    }

    return (
        <div
            className={
                compact
                    ? "ci-alerts-content ci-alerts-compact"
                    : "ci-alerts-content"
            }
        >
            <div className="ci-section-heading">
                <div className="ci-row">
                    <h2>Activity</h2>
                    <span className="ci-count">
                        {data.unread}
                        <span className="sr-only"> unread alerts</span>
                    </span>
                    <span className="ci-help">unread</span>
                </div>
                <div className="ci-row">
                    <Button
                        variant="ghost"
                        disabled={!!busy || data.unread === 0}
                        onClick={() =>
                            void act("alertRead", { alertId: null }, "read:all")
                        }
                    >
                        <CheckCheck size={15} /> Mark all read
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Refresh alerts"
                        disabled={!!busy}
                        onClick={() => void refresh()}
                    >
                        <RefreshCw size={15} />
                    </Button>
                </div>
            </div>
            {notice && (
                <div className="ci-notice" role="status">
                    {notice}
                </div>
            )}
            <div className="ci-alerts-layout">
                <div className="ci-alert-stream">
                    {data.alerts.length > 0 ? (
                        <ul className="ci-alert-list">
                            {data.alerts.map(alertItem)}
                        </ul>
                    ) : (
                        <div className="ci-empty">
                            <span className="ci-icon-tile">
                                <Bell size={27} />
                            </span>
                            <h2>You’re all caught up.</h2>
                            <p>
                                Introductions, messages, and project activity
                                will appear here when there’s something new.
                            </p>
                            <Link
                                className="ci-text-link"
                                href="/connect"
                                onClick={onNavigate}
                            >
                                Explore Connect <ArrowUpRight size={14} />
                            </Link>
                        </div>
                    )}
                    <p className="ci-footnote">
                        Latest 300 alerts · Updates every 10 seconds while
                        visible.
                    </p>
                </div>
                <div className="ci-preferences-card">
                    <span className="ci-icon-tile ci-icon-small">
                        <Mail size={20} />
                    </span>
                    <h3>On your terms.</h3>
                    <p className="ci-muted">
                        Choose whether you’d like email updates when email
                        delivery becomes available.
                    </p>
                    <label className="ci-email-option">
                        <input
                            type="checkbox"
                            checked={data.emailOptIn}
                            disabled={!!busy}
                            onChange={(event) =>
                                void act(
                                    "emailPreference",
                                    { enabled: event.target.checked },
                                    "email",
                                )
                            }
                        />
                        <span>
                            Email updates
                            <span className="ci-help">
                                {data.emailOptIn ? "Opted in" : "Not opted in"}
                            </span>
                        </span>
                        {busy === "email" && (
                            <LoaderCircle size={15} className="ci-spin" />
                        )}
                    </label>
                    <p className="ci-help">
                        Your opt-in is saved to your account. Email sending is
                        not configured, so enabling this will not send email.
                    </p>
                    {preferenceNotice && (
                        <p className="ci-preference-saved" role="status">
                            {preferenceNotice}
                        </p>
                    )}
                    <div className="ci-privacy-note">
                        <ShieldCheck size={16} />
                        <p>
                            Previews stay generic. Private messages and project
                            content are only available after an access check.
                        </p>
                    </div>
                </div>
            </div>
        </div>
    );
}
