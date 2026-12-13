"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import {
    Bell,
    ChevronDown,
    Compass,
    Dna,
    Folder,
    House,
    Library,
    ListMusic,
    LogOut,
    Menu as MenuIcon,
    MessageSquare,
    Plug,
    Plus,
    Radio,
    Search,
    Settings,
    Upload,
    UserRound,
    Users,
} from "lucide-react";
import { homeRole } from "@/lib/roles";
import { useAccount } from "./account";
import { useConnectCounts } from "./connect-counts";
import { useHubActions, useLibrary, usePlaylists } from "./hub-context";
import { Cover } from "./tracks";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";

const links = [
    { href: "/", name: "Home", icon: House },
    { href: "/explore", name: "Explore Catalog", icon: Compass },
    { href: "/discover", name: "Fan Discovery", icon: Radio },
    { href: "/library", name: "My Library", icon: Library },
    { href: "/projects", name: "Projects", icon: Folder },
    { href: "/messages", name: "Messages", icon: MessageSquare },
    { href: "/alerts", name: "Alerts", icon: Bell },
];

function Brand() {
    return (
        <Link href="/" className="brand">
            <svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true">
                <g
                    stroke="currentColor"
                    strokeWidth="5.6"
                    strokeLinecap="round"
                    transform="translate(4 0) skewX(-11)"
                >
                    <path d="M4 17v9M12 9v23M20 5v30M28 10v19M36 15v7" />
                </g>
            </svg>
            Hackstage
        </Link>
    );
}

export function Navigation() {
    const { open } = useHubActions();
    const playlists = usePlaylists();
    const library = useLibrary();
    const { account, signOut } = useAccount();
    const name =
        account?.profile?.display_name ||
        account?.email.split("@")[0] ||
        "Your account";
    const role = homeRole(account?.profile);
    const path = usePathname();
    const counts = useConnectCounts(account?.id);
    const [mobile, setMobile] = useState(false);
    useEffect(() => {
        function shortcuts(e: KeyboardEvent) {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
                e.preventDefault();
                setMobile(false);
                open({ kind: "search" });
            }
        }
        window.addEventListener("keydown", shortcuts);
        return () => window.removeEventListener("keydown", shortcuts);
    }, [open]);

    const nav = (
        <nav onClick={() => setMobile(false)} aria-label="Main navigation">
            <div>
                {links.map(({ href, name, icon: Icon }) => (
                    <Link
                        key={href}
                        href={href}
                        className="nav-item"
                        aria-current={
                            path === href ||
                            (href === "/projects" &&
                                path.startsWith("/projects/"))
                                ? "page"
                                : undefined
                        }
                    >
                        <Icon />
                        {name}
                        {href === "/messages" && counts.messages > 0 && (
                            <small
                                aria-label={`${counts.messages} unread messages`}
                            >
                                {counts.messages > 99 ? "99+" : counts.messages}
                            </small>
                        )}
                        {href === "/alerts" && counts.alerts > 0 && (
                            <small
                                aria-label={`${counts.alerts} unread alerts`}
                            >
                                {counts.alerts > 99 ? "99+" : counts.alerts}
                            </small>
                        )}
                    </Link>
                ))}
            </div>
            <div className="nav-group">
                <h2>Creator tools</h2>
                <Link
                    href="/music-dna"
                    className="nav-item"
                    aria-current={path === "/music-dna" ? "page" : undefined}
                >
                    <Dna />
                    Music DNA
                </Link>
                <Link
                    href="/connect"
                    className="nav-item"
                    aria-current={path === "/connect" ? "page" : undefined}
                >
                    <Users />
                    Connect
                </Link>
                <Link
                    href="/plugin"
                    className="nav-item"
                    aria-current={path === "/plugin" ? "page" : undefined}
                >
                    <Plug />
                    Plugin &amp; Devices
                </Link>
            </div>
            <div className="nav-group">
                <h2>
                    Playlists
                    <button
                        aria-label="Create playlist"
                        onClick={() => open({ kind: "new" })}
                    >
                        <Plus size={17} />
                    </button>
                </h2>
                {playlists.map(({ name, ids }, id) => {
                    const first = library.find((track) => track.id === ids[0]);
                    return (
                        <button
                            key={id}
                            className="nav-item playlist"
                            onClick={() => open({ kind: "playlist", id })}
                        >
                            {first ? <Cover track={first} /> : <ListMusic />}
                            <span className="truncate">{name}</span>
                        </button>
                    );
                })}
            </div>
            <button
                className="nav-item settings"
                onClick={() => open({ kind: "settings" })}
            >
                <Settings />
                Settings
            </button>
        </nav>
    );

    return (
        <>
            <aside>
                <Brand />
                {nav}
            </aside>
            <header>
                <button
                    aria-label="Menu"
                    className="mobile-menu"
                    onClick={() => setMobile(true)}
                >
                    <MenuIcon />
                </button>
                <Brand />
                <button
                    aria-label="Search tracks, artists, sample projects"
                    className="search"
                    onClick={() => open({ kind: "search" })}
                >
                    <Search size={18} />
                    <span className="truncate">Search tracks, artists, sample projects…</span>
                    <kbd>⌘ K</kbd>
                </button>
                <Button
                    className="upload"
                    aria-label={account ? "Upload audio" : "Add audio"}
                    onClick={() => open({ kind: "upload" })}
                >
                    <Upload size={17} />
                    <span>{account ? "Upload" : "Add audio"}</span>
                </Button>
                <button
                    aria-label={
                        counts.alerts
                            ? `Alerts: ${counts.alerts} unread`
                            : "Alerts"
                    }
                    className="bell"
                    onClick={() => open({ kind: "notifications" })}
                >
                    <Bell size={21} />
                    {counts.alerts > 0 && <i />}
                </button>
                {!account ? (
                    <button
                        className="sign-in"
                        onClick={() => open({ kind: "account" })}
                    >
                        Sign in
                    </button>
                ) : (
                    <Menu.Root>
                        <Menu.Trigger
                            aria-label={`Account: ${name}${role ? ", " + role + " home view" : ""}`}
                            className="account"
                        >
                            <b className="initial" aria-hidden="true">
                                {name[0].toUpperCase()}
                            </b>
                            <span className="max-w-32 text-left">
                                <span className="block truncate">{name}</span>
                                {role && (
                                    <span className="mt-1 block w-fit rounded-full bg-primary/15 px-2 py-0.5 text-xs text-primary-light">
                                        {role}
                                    </span>
                                )}
                            </span>
                            <ChevronDown size={16} />
                        </Menu.Trigger>
                        <Menu.Portal>
                            <Menu.Content
                                align="end"
                                sideOffset={10}
                                className="popup"
                            >
                                <Menu.Label className="max-w-64 space-y-2 px-3 py-2">
                                    <p className="truncate text-sm font-semibold">
                                        {name}
                                    </p>
                                    <p className="truncate text-xs text-muted-foreground">
                                        {account.email}
                                    </p>
                                    {role && (
                                        <p className="text-xs text-primary-light">
                                            Home view · {role}
                                        </p>
                                    )}
                                </Menu.Label>
                                <Menu.Separator className="my-1 h-px bg-white/10" />
                                <Menu.Item
                                    onSelect={() => open({ kind: "account" })}
                                >
                                    <UserRound />
                                    Edit profile & roles
                                </Menu.Item>
                                {role && (
                                    <Menu.Item asChild>
                                        <Link href="/">
                                            <House />
                                            Change home view
                                        </Link>
                                    </Menu.Item>
                                )}
                                <Menu.Item
                                    onSelect={() => open({ kind: "settings" })}
                                >
                                    <Settings />
                                    Settings
                                </Menu.Item>
                                <Menu.Item onSelect={() => void signOut()}>
                                    <LogOut />
                                    Sign out
                                </Menu.Item>
                            </Menu.Content>
                        </Menu.Portal>
                    </Menu.Root>
                )}
            </header>
            {mobile && (
                <Modal title="Menu" close={() => setMobile(false)}>
                    {nav}
                </Modal>
            )}
        </>
    );
}
