"use client";

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useId,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { Check, LockKeyhole } from "lucide-react";
import {
    roles,
    type Account,
    type Profile,
    type Role,
    type Session,
} from "@/lib/cloud";
import { accountRequest } from "@/lib/hub-client";
import { Button } from "./ui/button";
import { Modal } from "./ui/dialog";

type AccountContextValue = Session & {
    loading: boolean;
    sessionError: string;
    reload: () => Promise<void>;
    signOut: () => Promise<void>;
    update: (profile: Profile) => Promise<void>;
    chooseRole: (role: Role) => Promise<void>;
};
const AccountContext = createContext<AccountContextValue | null>(null);
const guest: Session = { configured: false, google: false, account: null };

export function useAccount() {
    const account = useContext(AccountContext);
    if (!account) throw new Error("Missing account provider");
    return account;
}

export function AccountProvider({ children }: { children: ReactNode }) {
    const [session, setSession] = useState<Session>(guest);
    const [loading, setLoading] = useState(true);
    const [sessionError, setSessionError] = useState("");
    const [notice, setNotice] = useState("");
    const latest = useRef(0);
    const channel = useRef<BroadcastChannel | null>(null);

    const load = useCallback(async () => {
        const id = ++latest.current;
        setLoading(true);
        try {
            const current = await accountRequest<Session>("session");
            if (id === latest.current) {
                setSession(current);
                setSessionError("");
            }
        } catch (cause) {
            if (id === latest.current) {
                const message =
                    cause instanceof Error
                        ? cause.message
                        : "Couldn’t load your music account. Refresh to retry.";
                setSessionError(message);
                setNotice(message);
            }
        } finally {
            if (id === latest.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        const start = () => {
            if (new URLSearchParams(location.search).get("auth") === "retry") {
                setNotice(
                    "Couldn’t complete sign-in. Try signing in again in this browser.",
                );
                history.replaceState(history.state, "", location.pathname);
            }
            void load();
        };
        const timer = window.setTimeout(start, 0);
        const changed = () => {
            setSession(guest);
            void load();
        };
        if ("BroadcastChannel" in window) {
            channel.current = new BroadcastChannel("hackstage-auth");
            channel.current.onmessage = (event) => {
                if (event.data === "profile") void load();
                else changed();
            };
        }
        window.addEventListener("hub-session", changed);
        return () => {
            clearTimeout(timer);
            channel.current?.close();
            window.removeEventListener("hub-session", changed);
        };
    }, [load]);

    async function reload() {
        channel.current?.postMessage("changed");
        await load();
    }

    async function signOut() {
        ++latest.current;
        try {
            await accountRequest("logout");
        } catch {
            setNotice(
                "Sign-out couldn’t be confirmed. Refresh to check your session.",
            );
        }
        setSession({ ...session, account: null });
        setSessionError("");
        setLoading(false);
        channel.current?.postMessage("changed");
    }

    async function saveProfile(action: "profile" | "home", values: object) {
        const accountId = session.account?.id;
        const saved = await accountRequest<{ profile: Profile }>(action, {
            accountId,
            ...values,
        });
        setSession((old) =>
            old.account && old.account.id === accountId
                ? {
                      ...old,
                      account: { ...old.account, profile: saved.profile },
                  }
                : old,
        );
        channel.current?.postMessage("profile");
    }

    async function update(profile: Profile) {
        await saveProfile("profile", { profile });
    }

    async function chooseRole(role: Role) {
        await saveProfile("home", { role });
    }

    return (
        <>
            <AccountContext.Provider
                key={session.account?.id ?? "guest"}
                value={{
                    ...session,
                    loading,
                    sessionError,
                    reload,
                    signOut,
                    update,
                    chooseRole,
                }}
            >
                {children}
            </AccountContext.Provider>
            {notice && (
                <button
                    className="toast"
                    role="alert"
                    onClick={() => setNotice("")}
                >
                    {notice} ×
                </button>
            )}
        </>
    );
}

export function AccountPanel({ close }: { close: () => void }) {
    const {
        account,
        configured,
        google,
        loading,
        sessionError,
        reload,
        signOut,
    } = useAccount();
    const [selected, setSelected] = useState<Role[]>([]);
    const [preferred, setPreferred] = useState<Role | "">("");
    const [register, setRegister] = useState(false);

    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    if (loading)
        return (
            <Modal title="Your account" close={close}>
                <p role="status">Loading your account…</p>
            </Modal>
        );
    if (sessionError)
        return (
            <Modal title="Account unavailable" close={close}>
                <div className="space-y-4">
                    <p role="alert">{sessionError}</p>
                    <div className="flex flex-wrap gap-3">
                        <Button type="button" onClick={() => void reload()}>
                            Retry
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => void signOut()}
                        >
                            Sign out
                        </Button>
                    </div>
                </div>
            </Modal>
        );
    if (account) return <ProfileEditor account={account} close={close} />;
    if (!configured)
        return (
            <Modal title="Sign in to Hackstage" close={close}>
                <p className="muted">
                    Authentication isn’t configured for this installation yet.
                    You can still listen to the demo catalog, make playlists and
                    preview audio in this tab. Private accounts need the
                    Supabase environment settings and database migrations
                    described in the README.
                </p>
            </Modal>
        );

    async function submit(data?: FormData) {
        setBusy(true);
        setError("");
        try {
            if (!data) {
                const { url } = await accountRequest<{ url: string }>("google");
                location.assign(url);
                return;
            }
            await accountRequest(register ? "register" : "login", {
                email: data.get("email"),
                password: data.get("password"),
                ...(register && {
                    profile: {
                        display_name: data.get("display_name"),
                        roles: selected,
                        default_role: preferred,
                        genre: "",
                        bio: "",
                    },
                }),
            });
            await reload();
        } catch (e) {
            setError(
                e instanceof Error ? e.message : "Couldn’t sign in. Try again.",
            );
        } finally {
            setBusy(false);
        }
    }
    return (
        <Modal
            title={register ? "Create your account" : "Sign in to Hackstage"}
            close={close}
        >
            <form
                className="account-form"
                onSubmit={(e) => {
                    e.preventDefault();
                    void submit(new FormData(e.currentTarget));
                }}
            >
                <p className="muted">
                    {register
                        ? "Create an account and start right away—no email verification. Choose one or more roles to personalize your home."
                        : "Sign in for your private library, projects and personalized home."}
                </p>
                {register && (
                    <label>
                        Display name
                        <input
                            name="display_name"
                            autoComplete="nickname"
                            required
                            maxLength={60}
                            className="field"
                            placeholder="Your name, artist or studio name"
                        />
                    </label>
                )}
                <label>
                    Email
                    <input
                        autoFocus
                        type="email"
                        name="email"
                        required
                        maxLength={254}
                        autoComplete="email"
                        className="field"
                        placeholder="you@example.com"
                    />
                </label>
                <label>
                    Password
                    <input
                        type="password"
                        name="password"
                        required
                        minLength={register ? 8 : 1}
                        maxLength={1024}
                        autoComplete={
                            register ? "new-password" : "current-password"
                        }
                        className="field"
                        placeholder={
                            register ? "At least 8 characters" : "Your password"
                        }
                    />
                </label>
                {register && (
                    <RoleFields
                        selected={selected}
                        preferred={preferred}
                        disabled={busy}
                        onChange={(next, home) => {
                            setSelected(next);
                            setPreferred(home);
                        }}
                    />
                )}
                {error && <p role="alert">{error}</p>}
                <Button
                    disabled={
                        busy || (register && (!selected.length || !preferred))
                    }
                >
                    {busy
                        ? "Please wait…"
                        : register
                          ? "Create account"
                          : "Sign in"}
                </Button>
                {google && (
                    <Button
                        variant="outline"
                        type="button"
                        disabled={busy}
                        onClick={() => void submit()}
                    >
                        Continue with Google
                    </Button>
                )}
                <button
                    type="button"
                    className="text-primary-light"
                    disabled={busy}
                    onClick={() => {
                        setRegister(!register);
                        setError("");
                    }}
                >
                    {register
                        ? "Already a member? Sign in"
                        : "New to Hackstage? Create an account"}
                </button>
            </form>
        </Modal>
    );
}

function RoleFields({
    selected,
    preferred,
    disabled,
    onChange,
}: {
    selected: Role[];
    preferred: Role | "";
    disabled: boolean;
    onChange: (selected: Role[], preferred: Role | "") => void;
}) {
    const id = useId();
    return (
        <>
            <fieldset disabled={disabled}>
                <legend className="mb-2">
                    What do you do?{" "}
                    <span className="muted">Select all that apply.</span>
                </legend>
                <div className="roles">
                    {roles.map((role) => {
                        const active = selected.includes(role);
                        return (
                            <button
                                type="button"
                                key={role}
                                aria-pressed={active}
                                onClick={() => {
                                    const next = active
                                        ? selected.filter((r) => r !== role)
                                        : [...selected, role];
                                    onChange(
                                        next,
                                        preferred && next.includes(preferred)
                                            ? preferred
                                            : next[0] || "",
                                    );
                                }}
                            >
                                {active && (
                                    <Check size={14} aria-hidden="true" />
                                )}
                                {role}
                            </button>
                        );
                    })}
                </div>
            </fieldset>
            <label htmlFor={id}>
                Default home view
                <select
                    id={id}
                    className="field"
                    value={preferred}
                    disabled={disabled || !selected.length}
                    required
                    onChange={(event) =>
                        onChange(selected, event.target.value as Role)
                    }
                >
                    {!selected.length && (
                        <option value="">Select a role first</option>
                    )}
                    {selected.map((role) => (
                        <option key={role} value={role}>
                            {role}
                        </option>
                    ))}
                </select>
            </label>
            <p className="text-xs text-muted-foreground">
                Roles personalize your experience. They never grant access to
                another person’s private projects.
            </p>
        </>
    );
}

function ProfileEditor({
    account,
    close,
}: {
    account: Account;
    close: () => void;
}) {
    const { update } = useAccount();
    const profile = account.profile;
    const [selected, setSelected] = useState<Role[]>(profile?.roles || []);
    const [preferred, setPreferred] = useState<Role | "">(
        profile?.default_role || profile?.roles[0] || "",
    );
    const [name, setName] = useState(profile?.display_name || "");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    async function save(form: FormData) {
        if (!preferred || !selected.includes(preferred)) return;
        setBusy(true);
        setError("");
        try {
            await update({
                display_name: name,
                roles: selected,
                default_role: preferred,
                genre: String(form.get("genre")),
                bio: String(form.get("bio")),
            });
            close();
        } catch (e) {
            setError(
                e instanceof Error ? e.message : "Couldn’t save your profile.",
            );
        } finally {
            setBusy(false);
        }
    }
    return (
        <Modal
            title={profile ? "My profile" : "Create your profile"}
            close={close}
        >
            <form
                className="account-form"
                onSubmit={(e) => {
                    e.preventDefault();
                    void save(new FormData(e.currentTarget));
                }}
            >
                <p className="muted flex items-center gap-2">
                    <LockKeyhole size={15} />
                    <span className="truncate">{account.email}</span>
                </p>
                <label>
                    Display name
                    <input
                        className="field"
                        autoFocus
                        autoComplete="nickname"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        maxLength={60}
                        placeholder="Your artist or studio name"
                        required
                    />
                </label>
                <RoleFields
                    selected={selected}
                    preferred={preferred}
                    disabled={busy}
                    onChange={(next, home) => {
                        setSelected(next);
                        setPreferred(home);
                    }}
                />
                <label>
                    Genres
                    <input
                        name="genre"
                        className="field"
                        defaultValue={profile?.genre}
                        maxLength={80}
                        placeholder="House, hip-hop, alternative…"
                    />
                </label>
                <label>
                    Bio
                    <textarea
                        name="bio"
                        className="field resize-y"
                        rows={3}
                        defaultValue={profile?.bio}
                        maxLength={400}
                        placeholder="Tell us about your sound"
                    />
                </label>
                {error && <p role="alert">{error}</p>}
                <Button
                    disabled={
                        busy || !name.trim() || !selected.length || !preferred
                    }
                >
                    {busy ? "Saving…" : "Save profile"}
                </Button>
            </form>
        </Modal>
    );
}
