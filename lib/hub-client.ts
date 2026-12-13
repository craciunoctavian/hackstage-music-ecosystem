import {
    audioTypes,
    cloudTrack,
    maxBytes,
    validFile,
    type AudioRow,
} from "./cloud";
import type { Track } from "./music";

export class AccountError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.name = "AccountError";
        this.status = status;
    }
}

export async function accountRequest<T>(
    action: string,
    values: object = {},
    signal?: AbortSignal,
): Promise<T> {
    const response = await fetch("/api/account", {
        method: "POST",
        cache: "no-store",
        signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...values }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        if (
            response.status === 401 &&
            !signal?.aborted &&
            typeof window !== "undefined"
        )
            window.dispatchEvent(new Event("hub-session"));
        throw new AccountError(
            response.status,
            typeof data?.error === "string"
                ? data.error
                : "Couldn’t load your account. Try again shortly.",
        );
    }
    if (data === null)
        throw new AccountError(
            502,
            "The music service returned an invalid response. Try again shortly.",
        );
    return data as T;
}

export async function getUploads(accountId: string, signal?: AbortSignal) {
    const rows = await accountRequest<AudioRow[]>(
        "library",
        { accountId },
        signal,
    );
    return rows.filter((row) => validFile(row.file)).map(cloudTrack);
}

function durationOf(src: string, signal: AbortSignal) {
    return new Promise<number>((resolve, reject) => {
        signal.throwIfAborted();
        const audio = new Audio();
        function done() {
            signal.removeEventListener("abort", done);
            audio.onloadedmetadata = audio.onerror = null;
            if (
                signal.aborted ||
                audio.error ||
                !Number.isFinite(audio.duration) ||
                audio.duration <= 0
            ) {
                reject(
                    new Error("This audio couldn’t be read. Try another file."),
                );
            } else resolve(audio.duration);
            audio.removeAttribute("src");
            audio.load();
        }
        signal.addEventListener("abort", done, { once: true });
        audio.preload = "metadata";
        audio.onloadedmetadata = done;
        audio.onerror = done;
        audio.src = src;
    });
}

export async function addAudio(
    file: File,
    accountId: string | undefined,
    signal: AbortSignal,
): Promise<Track> {
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    if (
        accountId &&
        (!Object.hasOwn(audioTypes, extension) ||
            !file.size ||
            file.size > maxBytes)
    )
        throw new Error(
            "Choose an MP3, WAV, FLAC, M4A, OGG, WebM or AAC up to 50 MiB.",
        );
    const title = (
        file.name.replace(/\.[^.]+$/, "").trim() || "Untitled track"
    ).slice(0, 120);
    const src = URL.createObjectURL(file);
    let keepPreview = false;
    try {
        const duration = await durationOf(src, signal);
        if (!accountId) {
            keepPreview = true;
            return {
                id: src,
                title,
                src,
                duration,
                credits: [],
                cover: "/art/0.webp",
            };
        }
        const signed = await accountRequest<{ file: string; url: string }>(
            "upload",
            { accountId, extension, size: file.size },
            signal,
        );
        signal.throwIfAborted();
        const form = new FormData();
        form.set("cacheControl", "0");
        form.set("metadata", JSON.stringify({ title, duration }));
        form.set(
            "file",
            file.slice(0, file.size, audioTypes[extension]),
            signed.file,
        );
        const result = await fetch(signed.url, {
            method: "PUT",
            headers: { "x-upsert": "false" },
            body: form,
            signal,
            credentials: "omit",
            referrerPolicy: "no-referrer",
        });
        if (!result.ok) {
            if (result.status === 413)
                throw new Error("This file exceeds the private storage limit. Choose a smaller file.");
            if ([401, 403].includes(result.status))
                throw new Error("Upload permission expired. Sign in again and retry.");
            throw new Error("The private upload failed. Try again or choose Local preview.");
        }
        return cloudTrack({ file: signed.file, title, duration });
    } finally {
        if (!keepPreview) URL.revokeObjectURL(src);
    }
}
