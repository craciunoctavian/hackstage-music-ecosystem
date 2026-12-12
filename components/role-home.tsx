"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import { ArrowUpRight, LockKeyhole } from "lucide-react";
import type { Role } from "@/lib/cloud";
import { homeRole, roleConfig, type RoleAction } from "@/lib/roles";
import { useAccount } from "./account";
import { useHubActions } from "./hub-context";
import { Button } from "./ui/button";

function HomeAction({
    action,
    primary = false,
}: {
    action: RoleAction;
    primary?: boolean;
}) {
    const { open } = useHubActions();
    const variant = primary ? "default" : "outline";
    if (action.kind === "link")
        return (
            <Button asChild variant={variant}>
                <Link href={action.href}>
                    {action.label}
                    <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
            </Button>
        );
    return (
        <Button
            type="button"
            variant={variant}
            onClick={() => open({ kind: action.panel })}
        >
            {action.label}
        </Button>
    );
}

export function RoleHome() {
    const { account, chooseRole: saveHomeRole } = useAccount();
    const { open } = useHubActions();
    const id = useId();
    const pending = useRef(false);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState("");
    const [error, setError] = useState("");
    const profile = account?.profile;
    const role = homeRole(profile);

    if (!profile || !role) return null;
    const config = roleConfig[role];

    async function chooseRole(chosen: Role) {
        if (
            !profile ||
            pending.current ||
            chosen === role ||
            !profile.roles.includes(chosen)
        )
            return;
        pending.current = true;
        setBusy(true);
        setStatus("Saving home view…");
        setError("");
        try {
            await saveHomeRole(chosen);
            setStatus(`${chosen} home view saved.`);
        } catch (cause) {
            setStatus("");
            setError(
                cause instanceof Error
                    ? cause.message
                    : "Couldn’t save your home view. Try again.",
            );
        } finally {
            pending.current = false;
            setBusy(false);
        }
    }

    return (
        <section
            aria-labelledby={id + "-heading"}
            className="rounded-2xl border border-white/10 bg-white/5 p-5 sm:p-7"
        >
            <div className="flex flex-wrap items-start justify-between gap-5">
                <div className="max-w-xl space-y-3">
                    <p className="text-sm font-semibold text-primary-light">
                        Your home · {role}
                    </p>
                    <h2
                        id={id + "-heading"}
                        className="text-2xl font-bold tracking-tight sm:text-3xl"
                    >
                        {config.heading}
                    </h2>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                        {config.description}
                    </p>
                </div>
                <div className="w-full space-y-2 sm:w-56">
                    <label
                        htmlFor={id + "-role"}
                        className="block text-sm font-semibold"
                    >
                        Home view
                    </label>
                    <select
                        id={id + "-role"}
                        className="field text-sm"
                        value={role}
                        disabled={busy}
                        aria-busy={busy}
                        aria-describedby={
                            id + "-status" + (error ? " " + id + "-error" : "")
                        }
                        onChange={(event) =>
                            void chooseRole(event.target.value as Role)
                        }
                    >
                        {profile.roles.map((selected) => (
                            <option key={selected} value={selected}>
                                {selected}
                            </option>
                        ))}
                    </select>
                    <button
                        type="button"
                        className="text-sm text-primary-light underline-offset-4 hover:underline"
                        disabled={busy}
                        onClick={() => open({ kind: "account" })}
                    >
                        Edit profile & roles
                    </button>
                </div>
            </div>
            <div
                className="mt-5 flex flex-wrap gap-3"
                aria-label={role + " shortcuts"}
            >
                <HomeAction action={config.primary} primary />
                {config.shortcuts.map((action) => (
                    <HomeAction key={action.label} action={action} />
                ))}
            </div>
            <p
                id={id + "-status"}
                role="status"
                className="mt-3 text-sm text-muted-foreground"
            >
                {status}
            </p>
            {error && (
                <p
                    id={id + "-error"}
                    role="alert"
                    className="mt-2 text-sm text-rose-300"
                >
                    {error}
                </p>
            )}
            <p className="mt-4 flex items-start gap-2 border-t border-white/10 pt-4 text-xs leading-relaxed text-muted-foreground">
                <LockKeyhole
                    size={15}
                    className="mt-0.5 shrink-0"
                    aria-hidden="true"
                />
                <span>
                    Roles personalize your home, not your permissions. Private
                    project access requires membership; Manager, Label and Sound
                    engineer labels never grant access. The demo catalog below
                    stays separate.
                </span>
            </p>
        </section>
    );
}
