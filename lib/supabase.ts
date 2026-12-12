import type { Account, AudioRow, Profile, Role } from "./cloud";
import { createHash, randomBytes } from "node:crypto";

export class HubError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

type Jar = {
    get(name: string): { value: string } | undefined;
    set(
        name: string,
        value: string,
        options: {
            path: string;
            sameSite: "lax";
            httpOnly: boolean;
            secure: boolean;
            maxAge: number;
        },
    ): void;
};
type Tokens = {
    access_token: string;
    refresh_token: string;
    expires_in: number;
};
type User = { id: string; email: string };

const access = "hs-access";
const refresh = "hs-refresh";
const verifier = "hs-pkce";
const sessionTime = 60 * 60 * 24 * 30;
const connectActions = new Set([
    "directory",
    "publish",
    "preference",
    "block",
    "report",
    "introduce",
    "inbox",
    "respond",
    "thread",
    "send",
    "read",
    "mute",
    "alerts",
    "alertRead",
    "emailPreference",
    "openAlert",
]);
const reviewFunctions = new Set([
    "hub_review_list",
    "hub_review_create",
    "hub_review_workspace",
    "hub_review_member",
    "hub_review_version",
    "hub_review_comment",
    "hub_review_resolve",
    "hub_review_decide",
    "hub_review_split",
    "hub_review_sign",
    "hub_review_media",
]);

function connectSqlError(code: unknown): HubError | null {
    switch (code) {
        case "PGRST202":
        case "PGRST205":
        case "PGRST204":
        case "42P01":
        case "42703":
        case "42883":
            return new HubError(
                503,
                "Connect isn’t ready. Run npm run db:connect:setup on the server, then try again.",
            );
        case "22023":
            return new HubError(
                422,
                "Check the Connect details and try again.",
            );
        case "P0002":
            return new HubError(404, "This Connect item is unavailable.");
        case "42501":
            return new HubError(
                403,
                "You don’t have permission to access this Connect item.",
            );
        case "40001":
        case "23505":
            return new HubError(
                409,
                "This Connect item changed. Reload it and try again.",
            );
        case "53300":
        case "54000":
        case "P0429":
            return new HubError(
                429,
                "Too many Connect requests. Try again in a few minutes.",
            );
        default:
            return null;
    }
}

function connectSentinelError(result: unknown): HubError | null {
    const pending = [result];
    while (pending.length) {
        const value = pending.pop();
        if (!value || typeof value !== "object") continue;
        if (Object.hasOwn(value, "_connect_error")) {
            const unavailable = new HubError(
                503,
                "The Connect service is unavailable. Try again shortly.",
            );
            // Only the exact top-level SQL envelope is actionable. Misplaced/malformed
            // markers must never be mistaken for successful domain data or reach the UI.
            const failure = (value as Record<string, unknown>)._connect_error;
            if (
                value !== result ||
                Array.isArray(value) ||
                Object.keys(value).length !== 1 ||
                !failure ||
                typeof failure !== "object" ||
                Array.isArray(failure) ||
                Object.keys(failure).length !== 1 ||
                !Object.hasOwn(failure, "code")
            )
                return unavailable;
            return (
                connectSqlError((failure as Record<string, unknown>).code) ??
                unavailable
            );
        }
        for (const child of Object.values(value)) pending.push(child);
    }
    return null;
}

type Configuration = {
    url: string;
    key: string;
    google: boolean;
    mediaKey?: string;
};

export function configuration(): Configuration | null {
    const url = (
        process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL
    )
        ?.trim()
        .replace(/\/+$/, "");
    const key = (
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
        process.env.SUPABASE_PUBLISHABLE_KEY
    )?.trim();
    if (!url || !key || !key.startsWith("sb_publishable_")) return null;
    const secret = process.env.SUPABASE_SECRET_KEY?.trim();
    const legacy = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    const mediaKey = secret?.startsWith("sb_secret_")
        ? secret
        : legacy &&
            /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(legacy)
          ? legacy
          : undefined;
    return {
        url,
        key,
        mediaKey,
        google: process.env.SUPABASE_GOOGLE_ENABLED === "true",
    };
}

// Auth, data, and RPC requests always use the public key and caller credentials.
// Only exact review-media signing uses the server-only key, after RPC authorization.
export class Supabase {
    private config: NonNullable<ReturnType<typeof configuration>>;
    private jar: Jar;
    private origin: string;

    constructor(
        config: NonNullable<ReturnType<typeof configuration>>,
        jar: Jar,
        origin: string,
    ) {
        this.config = config;
        this.jar = jar;
        this.origin = origin;
    }

    private cookie(name: string, value: string, maxAge: number) {
        this.jar.set(name, value, {
            maxAge,
            httpOnly: true,
            secure: this.origin.startsWith("https:"),
            sameSite: "lax",
            path: "/",
        });
    }

    private async request<T>(
        path: string,
        body?: unknown,
        token?: string,
        prefer?: string,
        method?: "PATCH",
    ): Promise<T> {
        const response = await fetch(this.config.url + path, {
            method: method ?? (body === undefined ? "GET" : "POST"),
            cache: "no-store",
            headers: {
                apikey: this.config.key,
                ...(token && { Authorization: "Bearer " + token }),
                ...(prefer && { Prefer: prefer }),
                ...(body !== undefined && {
                    "Content-Type": "application/json",
                }),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
        });
        if (!response.ok) {
            const problem = await response.json().catch(() => null);
            if (path === "/rest/v1/rpc/hub_connect") {
                const error = connectSqlError(problem?.code);
                if (error) throw error;
                if (response.status === 401)
                    throw new HubError(401, "Please sign in again.");
                if (response.status === 403)
                    throw new HubError(
                        403,
                        "You don’t have permission to access this Connect item.",
                    );
                if (response.status === 429)
                    throw new HubError(
                        429,
                        "Too many Connect requests. Try again in a few minutes.",
                    );
                throw new HubError(
                    502,
                    "Couldn’t reach Connect. Please try again.",
                );
            }
            if (
                path.startsWith("/rest/v1/rpc/") &&
                reviewFunctions.has(path.slice("/rest/v1/rpc/".length))
            ) {
                switch (problem?.code) {
                    case "PGRST202":
                    case "PGRST205":
                    case "42P01":
                        throw new HubError(
                            503,
                            "Review workspaces aren’t ready. Run npm run db:media:setup, then npm run db:review:setup on the server. If review objects already exist, reconcile their setup instead of replaying it.",
                        );
                    case "P0002":
                        throw new HubError(
                            404,
                            "This review item is unavailable.",
                        );
                    case "42501":
                        throw new HubError(
                            403,
                            "You don’t have permission to change this review item.",
                        );
                    case "22023":
                        throw new HubError(
                            422,
                            "Check the review details and try again.",
                        );
                    case "40001":
                    case "23505":
                        throw new HubError(
                            409,
                            "This review changed. Reload it and try again.",
                        );
                }
                if (response.status === 403)
                    throw new HubError(
                        403,
                        "You don’t have permission to access this review item.",
                    );
            }
            if (
                path.startsWith("/rest/v1/hub_profiles?") &&
                ["PGRST205", "42P01", "PGRST204", "42703", "42501"].includes(
                    problem?.code,
                )
            ) {
                console.error(
                    "[supabase] Account database setup is incomplete.",
                    { code: problem.code },
                );
                throw new HubError(
                    503,
                    "The account database isn’t ready. Run npm run db:auth:setup on the server, then try again.",
                );
            }
            if (
                path.startsWith("/rest/v1/hub_audio?") &&
                ["PGRST205", "42P01", "PGRST204", "42703"].includes(
                    problem?.code,
                )
            ) {
                console.error("[supabase] Application schema is missing.", {
                    code: problem.code,
                });
                throw new HubError(
                    503,
                    "Audio storage isn’t ready. Run npm run db:media:setup on the server, then try again.",
                );
            }
            if (response.status === 429)
                throw new HubError(
                    429,
                    "Too many requests. Try again in a few minutes.",
                );
            if (problem?.error_code === "email_not_confirmed")
                throw new HubError(
                    403,
                    "This account still has a pending email confirmation. An administrator can confirm it in Supabase Authentication → Users.",
                );
            if (problem?.error_code === "weak_password")
                throw new HubError(400, "Choose a longer, stronger password.");
            if (
                path.startsWith("/auth/v1/token?grant_type=password") &&
                response.status < 500
            )
                throw new HubError(
                    400,
                    "Check your email and password and try again.",
                );
            if (path.startsWith("/auth/v1/signup") && response.status < 500)
                throw new HubError(
                    400,
                    "Couldn’t create the account. Check your email and password or sign in.",
                );
            if (
                response.status === 401 ||
                (path.startsWith("/auth/") && response.status === 400)
            )
                throw new HubError(401, "Please sign in again.");
            throw new HubError(
                502,
                "Couldn’t reach your music account. Please try again.",
            );
        }
        const result = await response.text();
        return JSON.parse(result || "null");
    }

    private save(tokens: Tokens) {
        if (
            !tokens.access_token ||
            !tokens.refresh_token ||
            !(tokens.expires_in > 0)
        )
            throw new HubError(502, "The sign-in response was incomplete.");
        this.cookie(
            access,
            tokens.access_token,
            Math.max(1, tokens.expires_in - 60),
        );
        this.cookie(refresh, tokens.refresh_token, sessionTime);
    }

    private clear() {
        for (const name of [access, refresh, verifier])
            this.cookie(name, "", 0);
    }

    private challenge() {
        const secret = randomBytes(48).toString("base64url");
        this.cookie(verifier, secret, 3600);
        return createHash("sha256").update(secret).digest("base64url");
    }

    googleUrl() {
        if (!this.config.google)
            throw new HubError(400, "Google sign-in is unavailable.");
        const params = new URLSearchParams({
            provider: "google",
            redirect_to: this.origin + "/auth/callback",
            code_challenge_method: "s256",
            code_challenge: this.challenge(),
        });
        return this.config.url + "/auth/v1/authorize?" + params;
    }

    async confirm(code: string) {
        const secret = this.jar.get(verifier)?.value;
        if (!code || !secret)
            throw new HubError(
                400,
                "Complete sign-in in the browser where you started it.",
            );
        this.save(
            await this.request<Tokens>("/auth/v1/token?grant_type=pkce", {
                auth_code: code,
                code_verifier: secret,
            }),
        );
        this.cookie(verifier, "", 0);
    }

    async authenticate(
        email: string,
        password: string,
        register: boolean,
        profile?: Profile,
    ) {
        if (
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
            email.length > 254 ||
            !password ||
            password.length > 1024 ||
            (register && password.length < 8)
        )
            throw new HubError(400, "Enter your email and a valid password.");
        if (register && !profile)
            throw new HubError(
                400,
                "Enter a display name and select your roles.",
            );
        const instantSignupError =
            "Instant signup requires Confirm email to be OFF in Supabase Authentication → Sign In / Providers → Email.";
        if (register) {
            const settings = await this.request<{
                mailer_autoconfirm: boolean;
            }>("/auth/v1/settings");
            if (!settings.mailer_autoconfirm)
                throw new HubError(503, instantSignupError);
        }
        const result = register
            ? await this.request<Tokens>("/auth/v1/signup", {
                  email,
                  password,
                  data: profile,
              })
            : await this.request<Tokens>("/auth/v1/token?grant_type=password", {
                  email,
                  password,
              });
        if (register && !result.access_token)
            throw new HubError(503, instantSignupError);
        this.save(result);
        return { ok: true };
    }

    async signOut() {
        try {
            const token =
                this.jar.get(access)?.value ?? (await this.identity())?.token;
            if (token)
                await this.request("/auth/v1/logout?scope=local", {}, token);
        } finally {
            this.clear();
        }
    }

    async identity() {
        const token = this.jar.get(access)?.value;
        if (token) {
            try {
                const user = await this.request<User>(
                    "/auth/v1/user",
                    undefined,
                    token,
                );
                return { user, token };
            } catch (e) {
                if (!(e instanceof HubError) || e.status !== 401) throw e;
            }
        }
        const refreshToken = this.jar.get(refresh)?.value;
        if (!refreshToken) return null;
        try {
            const renewed = await this.request<Tokens & { user: User }>(
                "/auth/v1/token?grant_type=refresh_token",
                {
                    refresh_token: refreshToken,
                },
            );
            this.save(renewed);
            return { user: renewed.user, token: renewed.access_token };
        } catch (e) {
            if (!(e instanceof HubError) || e.status !== 401) throw e;
            this.clear();
            return null;
        }
    }

    async account(user: User, token: string): Promise<Account> {
        const [profile] = await this.request<Profile[]>(
            "/rest/v1/hub_profiles?select=display_name,roles,default_role,genre,bio&id=eq." +
                user.id,
            undefined,
            token,
        );
        return { id: user.id, email: user.email, profile: profile ?? null };
    }

    async profile(user: User, token: string, profile: Profile) {
        await this.request(
            "/rest/v1/hub_profiles?on_conflict=id",
            { ...profile, id: user.id },
            token,
            "resolution=merge-duplicates,return=minimal",
        );
    }

    async homeRole(user: User, token: string, role: Role): Promise<Profile> {
        const query = new URLSearchParams({
            id: "eq." + user.id,
            roles: "cs.{" + JSON.stringify(role) + "}",
            select: "display_name,roles,default_role,genre,bio",
        });
        const [profile] = await this.request<Profile[]>(
            "/rest/v1/hub_profiles?" + query,
            { default_role: role },
            token,
            "return=representation",
            "PATCH",
        );
        if (!profile)
            throw new HubError(
                409,
                "Your selected roles changed. Reload your profile and try again.",
            );
        return profile;
    }

    async library(token: string) {
        return this.request<AudioRow[]>(
            "/rest/v1/hub_audio?select=file,title,duration&order=created_at.desc",
            undefined,
            token,
        );
    }

    async connectRpc<T>(
        action: string,
        data: Record<string, unknown>,
        token: string,
    ): Promise<T> {
        if (!connectActions.has(action))
            throw new HubError(422, "Invalid Connect action.");
        if (!token || !token.trim())
            throw new HubError(401, "Please sign in again.");
        const result = await this.request<unknown>(
            "/rest/v1/rpc/hub_connect",
            { p_action: action, p_data: data },
            token,
        );
        const error = connectSentinelError(result);
        if (error) throw error;
        return result as T;
    }

    async reviewRpc<T>(
        name: string,
        args: Record<string, unknown>,
        token: string,
    ): Promise<T> {
        if (!reviewFunctions.has(name))
            throw new HubError(422, "Invalid review action.");
        if (!token) throw new HubError(401, "Please sign in again.");
        return this.request<T>("/rest/v1/rpc/" + name, args, token);
    }

    async reviewMediaUrl(token: string, ownerId: string, file: string) {
        // The route must first obtain this exact locator from caller-JWT hub_review_media.
        // Never accept a client-supplied path for this privileged signing operation.
        const uuid =
            /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
        const mix =
            /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(mp3|wav|flac|m4a|ogg|webm|aac)$/;
        if (
            typeof ownerId !== "string" ||
            ownerId.length !== 36 ||
            !uuid.test(ownerId) ||
            typeof file !== "string" ||
            file !== file.trim() ||
            !mix.test(file)
        )
            throw new HubError(404, "This review audio is unavailable.");
        if (!token) throw new HubError(401, "Please sign in again.");
        const mediaKey = this.config.mediaKey;
        if (!mediaKey)
            throw new HubError(
                503,
                "Review audio signing isn’t configured. Set server-only SUPABASE_SECRET_KEY (sb_secret_) or legacy SUPABASE_SERVICE_ROLE_KEY; never expose it with NEXT_PUBLIC_.",
            );
        const path = "/object/sign/hub-audio/" + ownerId + "/" + file;
        let response: Response;
        try {
            response = await fetch(this.config.url + "/storage/v1" + path, {
                method: "POST",
                cache: "no-store",
                headers: {
                    apikey: mediaKey,
                    ...(!mediaKey.startsWith("sb_secret_") && {
                        Authorization: "Bearer " + mediaKey,
                    }),
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ expiresIn: 60 }),
                signal: AbortSignal.timeout(15000),
            });
        } catch {
            throw new HubError(
                503,
                "Review audio is unavailable. Try again shortly.",
            );
        }
        if (!response.ok)
            throw new HubError(
                response.status === 429 ? 429 : 502,
                "Couldn’t authorize this review audio.",
            );
        const result = await response.json().catch(() => null);
        if (
            typeof result?.signedURL !== "string" ||
            !result.signedURL.startsWith(path + "?")
        )
            throw new HubError(502, "Couldn’t authorize this review audio.");
        return this.config.url + "/storage/v1" + result.signedURL;
    }

    async signedUrl(user: User, token: string, file: string, upload: boolean) {
        const path =
            "/object/" +
            (upload ? "upload/" : "") +
            "sign/hub-audio/" +
            user.id +
            "/" +
            file;
        const result = await this.request<{ url: string; signedURL: string }>(
            "/storage/v1" + path,
            upload ? {} : { expiresIn: 3600 },
            token,
        );
        const signed = upload ? result.url : result.signedURL;
        if (!signed?.startsWith(path + "?"))
            throw new HubError(502, "Couldn’t authorize this file.");
        return this.config.url + "/storage/v1" + signed;
    }
}
