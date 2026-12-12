"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AudioLines, Check, Copy, Laptop, Play, SlidersHorizontal, Sparkles, X } from "lucide-react";
import type { ReviewRole, ReviewVersion, ReviewWorkspace } from "@/lib/review";
import { parsePreset, presetSummary, type Recommendation, type RecommendationStatus, type ReviewAsset, type StudioPreset } from "@/lib/studio";
import { stemTrack, studioRequest } from "@/lib/studio-client";
import { useHubActions } from "./hub-context";
import { Button } from "./ui/button";

const message = (error: unknown) => (error instanceof Error ? error.message : "That didn’t work. Try again.");
const canRecommend = (role: ReviewRole) => role === "owner" || role === "editor" || role === "reviewer";
const canHearStems = canRecommend;
const statusLabel: Record<RecommendationStatus, string> = {
    proposed: "Sent", auditioned: "Artist is listening", applied: "Applied by artist", declined: "Declined",
};
const size = (bytes: number | null) =>
    bytes === null ? "" : bytes > 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB";
const length = (ms: number | null) => {
    if (!ms) return "";
    const seconds = Math.round(ms / 1000);
    return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};

async function copy(text: string) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

// ---------------------------------------------------------------------------
/** Stems and chain presets the artist sent from the plugin with this version. */
export function VersionAssets({
    workspace, version, accountId, onUsePreset,
}: {
    workspace: ReviewWorkspace;
    version: ReviewVersion;
    accountId: string;
    onUsePreset: (preset: StudioPreset, name: string) => void;
}) {
    const { reviewPlay } = useHubActions();
    const [assets, setAssets] = useState<ReviewAsset[] | null>(null);
    const [error, setError] = useState("");
    const [copied, setCopied] = useState("");

    useEffect(() => {
        const task = new AbortController();
        studioRequest<{ assets: ReviewAsset[] }>(accountId, "assets", { versionId: version.id }, task.signal)
            .then((data) => { setAssets(data.assets); setError(""); })
            .catch((cause) => { if (!task.signal.aborted) setError(message(cause)); });
        return () => task.abort();
    }, [accountId, version.id]);

    if (error) return <p className="review-help">{error}</p>;
    if (!assets || !assets.length) return null;
    const stems = assets.filter((asset) => asset.kind === "stem");
    const presets = assets.filter((asset) => asset.kind === "preset");
    const hear = canHearStems(workspace.role);

    return (
        <div className="studio-assets">
            {stems.length > 0 && (
                <div>
                    <h3><AudioLines size={16} /> Stems from the plugin ({stems.length})</h3>
                    {!hear && <p className="review-help">Owners, editors and reviewers can play stems.</p>}
                    <ul className="studio-list">
                        {stems.map((asset) => (
                            <li key={asset.id} className="studio-item">
                                <button
                                    type="button"
                                    className="studio-play"
                                    disabled={!hear}
                                    aria-label={"Play " + (asset.label || asset.name)}
                                    onClick={() => reviewPlay(stemTrack(workspace.project, version, asset), { at: 0, autoplay: true })}
                                >
                                    <Play size={14} />
                                </button>
                                <div className="review-grow">
                                    <strong>{asset.label || asset.name.replace(/\.wav$/i, "")}</strong>
                                    <small className="review-muted"> {asset.label ? asset.name + " · " : ""}{length(asset.duration_ms)} · {size(asset.bytes)}</small>
                                </div>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {presets.length > 0 && (
                <div>
                    <h3><SlidersHorizontal size={16} /> Chain presets ({presets.length})</h3>
                    <ul className="studio-list">
                        {presets.map((asset) => asset.preset && (
                            <li key={asset.id} className="studio-item">
                                <div className="review-grow">
                                    <strong>{asset.name}</strong>
                                    <small className="review-muted"> {presetSummary(asset.preset)}</small>
                                </div>
                                <button type="button" className="review-text-button" onClick={async () => {
                                    if (await copy(JSON.stringify(asset.preset, null, 2))) setCopied(asset.id);
                                }}>
                                    <Copy size={13} /> {copied === asset.id ? "Copied" : "Copy JSON"}
                                </button>
                                {canRecommend(workspace.role) && (
                                    <button type="button" className="review-text-button" onClick={() => onUsePreset(asset.preset!, asset.name)}>
                                        Start a recommendation from this
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
/** Engineers send chain presets; the artist applies them in the plugin. */
export function RecommendationsPanel({
    workspace, version, accountId, seed,
}: {
    workspace: ReviewWorkspace;
    version: ReviewVersion | undefined;
    accountId: string;
    seed: { preset: StudioPreset; name: string; at: number } | null;
}) {
    const [items, setItems] = useState<Recommendation[] | null>(null);
    const [error, setError] = useState("");
    const [title, setTitle] = useState("");
    const [note, setNote] = useState("");
    const [json, setJson] = useState("");
    const [busy, setBusy] = useState(false);
    const [sent, setSent] = useState("");
    const [copied, setCopied] = useState("");
    const projectId = workspace.project.id;
    const owner = workspace.role === "owner";

    const load = useCallback(async (signal?: AbortSignal) => {
        try {
            const data = await studioRequest<{ recommendations: Recommendation[] }>(accountId, "recommendations", { projectId }, signal);
            setItems(data.recommendations);
        } catch (cause) {
            if (!signal?.aborted) setError(message(cause));
        }
    }, [accountId, projectId]);

    useEffect(() => {
        const task = new AbortController();
        const first = window.setTimeout(() => void load(task.signal), 0);
        const timer = window.setInterval(() => { if (!document.hidden) void load(task.signal); }, 15000);
        return () => { task.abort(); clearTimeout(first); clearInterval(timer); };
    }, [load]);

    useEffect(() => {
        if (!seed) return;
        const timer = window.setTimeout(() => {
            setJson(JSON.stringify(seed.preset, null, 2));
            setTitle((value) => value || "Suggested chain for v" + (version?.version_no ?? ""));
            document.getElementById("studio-recommend")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 0);
        return () => clearTimeout(timer);
    }, [seed, version?.version_no]);

    async function submit(event: FormEvent) {
        event.preventDefault();
        if (!version) return;
        const parsed = parsePreset(json);
        if ("error" in parsed) { setError(parsed.error); return; }
        setBusy(true);
        setError("");
        try {
            await studioRequest(accountId, "recommend", { versionId: version.id, title, note, preset: parsed.preset });
            setTitle(""); setNote(""); setJson("");
            setSent("Sent. The artist will see it in the plugin under Recommendations.");
            await load();
        } catch (cause) {
            setError(message(cause));
        } finally {
            setBusy(false);
        }
    }

    async function decide(id: string, status: "applied" | "declined") {
        setError("");
        try {
            await studioRequest(accountId, "decide", { recommendationId: id, status });
            await load();
        } catch (cause) {
            setError(message(cause));
        }
    }

    const versionNo = (id: string) => workspace.versions.find((v) => v.id === id)?.version_no;

    return (
        <section className="review-panel" aria-labelledby="studio-recs-title">
            <h2 id="studio-recs-title"><Sparkles size={18} /> Chain recommendations</h2>
            <p className="review-muted">
                Engineers suggest a vocal chain for a version. The artist auditions it in Hackstage Studio, then applies or declines it.
            </p>
            {error && <p className="review-error" role="alert">{error}</p>}
            {items === null ? (
                <p className="review-muted">Loading recommendations…</p>
            ) : items.length === 0 ? (
                <p className="review-help">No recommendations yet.</p>
            ) : (
                <ol className="studio-list">
                    {items.map((item) => (
                        <li key={item.id} className="studio-rec">
                            <div className="review-row review-between">
                                <strong>{item.title}</strong>
                                <span className={"review-badge" + (item.status === "applied" ? " review-success" : "")}>
                                    {item.status === "applied" && <Check size={11} />} {statusLabel[item.status]}
                                </span>
                            </div>
                            <small className="review-muted">
                                {item.author_name} · v{versionNo(item.version_id) ?? "?"} · {new Date(item.created_at).toLocaleString()}
                            </small>
                            {item.note && <p className="review-note-body">{item.note}</p>}
                            <p className="review-help">{presetSummary(item.preset)}</p>
                            <div className="review-row">
                                <button type="button" className="review-text-button" onClick={async () => {
                                    if (await copy(JSON.stringify(item.preset, null, 2))) setCopied(item.id);
                                }}>
                                    <Copy size={13} /> {copied === item.id ? "Copied" : "Copy preset JSON"}
                                </button>
                                {owner && item.status !== "applied" && (
                                    <button type="button" className="review-text-button" onClick={() => decide(item.id, "applied")}>
                                        <Check size={13} /> Mark applied
                                    </button>
                                )}
                                {owner && item.status !== "declined" && (
                                    <button type="button" className="review-text-button" onClick={() => decide(item.id, "declined")}>
                                        <X size={13} /> Decline
                                    </button>
                                )}
                            </div>
                        </li>
                    ))}
                </ol>
            )}
            {canRecommend(workspace.role) && version && (
                <form id="studio-recommend" className="review-form studio-form" onSubmit={submit}>
                    <h3>Recommend a chain for v{version.version_no}</h3>
                    <label className="review-label">
                        Title
                        <input className="field" value={title} maxLength={120} required onChange={(e) => setTitle(e.target.value)}
                            placeholder="Brighter verse vocal" />
                    </label>
                    <label className="review-label">
                        Note for the artist
                        <textarea className="field" value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)}
                            placeholder="Less mud around 300 Hz, faster attack for the plosives at 0:53." />
                    </label>
                    <label className="review-label">
                        Preset JSON
                        <textarea className="field studio-json" value={json} required spellCheck={false} onChange={(e) => setJson(e.target.value)}
                            placeholder="In Hackstage Studio, build the chain and click Copy JSON, then paste it here." />
                    </label>
                    <Button type="submit" disabled={busy || !title.trim() || !json.trim()}>
                        {busy ? "Sending…" : "Send recommendation"}
                    </Button>
                    {sent && <p className="review-success-text" role="status">{sent}</p>}
                </form>
            )}
        </section>
    );
}

// ---------------------------------------------------------------------------
/** Side-column card for the owner: how to send from the plugin. */
export function PluginCard({ role }: { role: ReviewRole }) {
    if (role !== "owner") return null;
    return (
        <div className="review-panel">
            <h2><Laptop size={18} /> Send from Hackstage Studio</h2>
            <p className="review-muted">
                Connect the plugin to this workspace, then send your mix with stems and the vocal chain straight from your DAW. Each send becomes a new version here.
            </p>
            <Link href="/plugin" className="review-text-button">Open Plugin &amp; Devices →</Link>
        </div>
    );
}
