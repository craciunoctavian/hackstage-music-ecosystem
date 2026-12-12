import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { audioTypes, maxBytes, readProfile, roles } from "../../../lib/cloud";
import { configuration, HubError, Supabase } from "../../../lib/supabase";

const reply = (data: unknown, status = 200) =>
    Response.json(data, {
        status,
        headers: { "Cache-Control": "private, no-store" },
    });

async function readBody(request: Request) {
    const reader = request.body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let bytes = 0;
    let text = "";
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 16 * 1024) {
                void reader.cancel().catch(() => {});
                throw new HubError(413, "The account request is too large.");
            }
            text += decoder.decode(value, { stream: true });
        }
        return JSON.parse(text + decoder.decode());
    } catch (error) {
        if (error instanceof HubError) throw error;
        return null;
    } finally {
        reader.releaseLock();
    }
}

export async function POST(request: NextRequest) {
    const origin = process.env.HACKSTAGE_ORIGIN || request.nextUrl.origin;
    if (
        request.headers.get("origin") !== origin ||
        request.headers.get("content-type")?.split(";")[0] !==
            "application/json"
    )
        return reply({ error: "Invalid request." }, 403);
    let data;
    try {
        data = await readBody(request);
    } catch (error) {
        return reply(
            {
                error:
                    error instanceof HubError
                        ? error.message
                        : "Invalid request.",
            },
            error instanceof HubError ? error.status : 400,
        );
    }
    if (typeof data?.action !== "string")
        return reply({ error: "Invalid action." }, 400);
    const config = configuration();
    if (!config)
        return data.action === "session"
            ? reply({ configured: false, google: false, account: null })
            : reply({ error: "Cloud accounts aren’t configured yet." }, 503);

    const api = new Supabase(config, await cookies(), origin);
    try {
        switch (data.action) {
            case "google":
                return reply({ url: api.googleUrl() });
            case "register":
            case "login": {
                if (
                    typeof data.email !== "string" ||
                    typeof data.password !== "string"
                )
                    return reply(
                        { error: "Enter an email and password." },
                        400,
                    );
                const profile =
                    data.action === "register"
                        ? readProfile(data.profile)
                        : undefined;
                if (profile === null)
                    return reply(
                        {
                            error: "Enter a display name, select your roles and choose a matching home view.",
                        },
                        400,
                    );
                return reply(
                    await api.authenticate(
                        data.email.trim(),
                        data.password,
                        data.action === "register",
                        profile,
                    ),
                );
            }
            case "logout":
                await api.signOut();
                return reply({ ok: true });
        }

        const identity = await api.identity();
        if (data.action === "session")
            return reply({
                configured: true,
                google: config.google,
                account: identity
                    ? await api.account(identity.user, identity.token)
                    : null,
            });
        if (!identity || identity.user.id !== data.accountId)
            return reply(
                { error: "Your session changed. Sign in again." },
                401,
            );
        const { user, token } = identity;
        switch (data.action) {
            case "profile": {
                const profile = readProfile(data.profile);
                if (!profile)
                    return reply(
                        {
                            error: "Enter a display name, select your roles and choose a matching home view.",
                        },
                        400,
                    );
                await api.profile(user, token, profile);
                return reply({ profile });
            }
            case "home": {
                const role = roles.find((role) => role === data.role);
                if (!role)
                    return reply({ error: "Choose a valid home view." }, 400);
                return reply({
                    profile: await api.homeRole(user, token, role),
                });
            }
            case "library":
                return reply(await api.library(token));
            case "upload": {
                if (
                    typeof data.extension !== "string" ||
                    !Object.hasOwn(audioTypes, data.extension) ||
                    !Number.isSafeInteger(data.size) ||
                    data.size < 1 ||
                    data.size > maxBytes
                )
                    return reply(
                        { error: "Choose a supported audio file up to 50 MB." },
                        400,
                    );
                const file = crypto.randomUUID() + "." + data.extension;
                return reply({
                    file,
                    url: await api.signedUrl(user, token, file, true),
                });
            }
            default:
                return reply({ error: "Unknown action." }, 400);
        }
    } catch (e) {
        return e instanceof HubError
            ? reply({ error: e.message }, e.status)
            : reply(
                  {
                      error: "The music service is unavailable. Try again shortly.",
                  },
                  503,
              );
    }
}
