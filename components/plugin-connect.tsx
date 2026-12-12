"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Laptop, Plug, ShieldCheck } from "lucide-react";
import { formatPairingCode, normalizePairingCode, type PairingInspection, type PluginDevice } from "@/lib/studio";
import { studioRequest } from "@/lib/studio-client";
import { useAccount } from "./account";
import { useHubActions } from "./hub-context";
import { Button } from "./ui/button";
import "./review.css";

const message = (error: unknown) => (error instanceof Error ? error.message : "That didn’t work. Try again.");

export function PluginConnect({ initialCode }: { initialCode: string }) {
    const { account, configured } = useAccount();
    const { open } = useHubActions();
    if (!account)
        return (
            <section className="review-root review-panel">
                <h1><Plug size={26} /> Plugin &amp; Devices</h1>
                <p className="review-muted">
                    Sign in to pair the Hackstage Studio plugin with a private review workspace you own or manage connected devices.
                    {initialCode && <> Your code <strong>{formatPairingCode(initialCode)}</strong> stays valid for 10 minutes.</>}
                </p>
                <Button onClick={() => open({ kind: "account" })}>{configured ? "Sign in" : "Account setup & sign-in"}</Button>
            </section>
        );
    return <Connect key={account.id} accountId={account.id} initialCode={initialCode} />;
}

function Connect({ accountId, initialCode }: { accountId: string; initialCode: string }) {
    const [code, setCode] = useState(initialCode ? formatPairingCode(initialCode) : "");
    const [inspection, setInspection] = useState<(PairingInspection & { code: string }) | null>(null);
    const [projectId, setProjectId] = useState("");
    const [devices, setDevices] = useState<PluginDevice[] | null>(null);
    const [error, setError] = useState("");
    const [done, setDone] = useState("");
    const [busy, setBusy] = useState(false);

    const loadDevices = useCallback(async () => {
        try {
            const data = await studioRequest<{ devices: PluginDevice[] }>(accountId, "devices");
            setDevices(data.devices);
        } catch (cause) {
            setError(message(cause));
        }
    }, [accountId]);

    const inspect = useCallback(async (raw: string) => {
        const normalized = normalizePairingCode(raw);
        if (!normalized) { setError("Enter the 8-character code shown in the plugin, like ABCD-EFGH."); return; }
        setBusy(true); setError(""); setDone("");
        try {
            const data = await studioRequest<PairingInspection>(accountId, "inspect", { code: normalized });
            setInspection({ ...data, code: normalized });
            setProjectId(data.projects[0]?.id ?? "");
        } catch (cause) {
            setInspection(null);
            const status = (cause as { status?: number }).status;
            setError(status === 404 ? "That code wasn’t found. Check it, or get a new one in the plugin."
                : status === 410 ? "That code expired. Click Connect in the plugin again for a new one."
                : status === 409 ? "That code was already used." : message(cause));
        } finally {
            setBusy(false);
        }
    }, [accountId]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            void loadDevices();
            if (initialCode) void inspect(initialCode);
        }, 0);
        return () => clearTimeout(timer);
    }, [loadDevices, inspect, initialCode]);

    async function approve(event: FormEvent) {
        event.preventDefault();
        if (!inspection || !projectId) return;
        setBusy(true); setError("");
        try {
            await studioRequest(accountId, "approve", { code: inspection.code, projectId });
            const title = inspection.projects.find((p) => p.id === projectId)?.title ?? "your workspace";
            setDone(`Connected “${inspection.deviceName}” to ${title}. Go back to the plugin, it finishes on its own.`);
            setInspection(null); setCode("");
            await loadDevices();
        } catch (cause) {
            setError(message(cause));
        } finally {
            setBusy(false);
        }
    }

    async function revoke(device: PluginDevice) {
        setError("");
        try {
            await studioRequest(accountId, "revoke", { deviceId: device.id });
            await loadDevices();
        } catch (cause) {
            setError(message(cause));
        }
    }

    return (
        <section className="review-root studio-connect">
            <Link href="/projects" className="review-back"><ArrowLeft size={16} /> Projects</Link>
            <h1><Plug size={26} /> Plugin &amp; Devices</h1>
            <p className="review-muted">
                Click <b>Connect to Hackstage</b> in the Hackstage Studio plugin. Enter the code here and choose a private review workspace you own.
            </p>

            <div className="review-panel">
                {error && <p className="review-error" role="alert">{error}</p>}
                {done && <p className="review-success-text" role="status">{done}</p>}
                {!inspection ? (
                    <form className="review-form" onSubmit={(e) => { e.preventDefault(); void inspect(code); }}>
                        <label className="review-label">
                            Code from the plugin
                            <input className="field studio-code" value={code} autoComplete="off" spellCheck={false} maxLength={12}
                                placeholder="ABCD-EFGH" onChange={(e) => setCode(e.target.value.toUpperCase())} />
                        </label>
                        <Button type="submit" disabled={busy || !code.trim()}>{busy ? "Checking…" : "Continue"}</Button>
                    </form>
                ) : (
                    <form className="review-form" onSubmit={approve}>
                        <p>
                            <Laptop size={16} /> <strong>{inspection.deviceName}</strong> wants to connect with code{" "}
                            <strong>{formatPairingCode(inspection.code)}</strong>.
                        </p>
                        {inspection.projects.length === 0 ? (
                            <p className="review-muted">
                                You don’t own a review workspace yet. <Link href="/projects" className="review-text-button">Create one in Projects</Link>, then come back.
                            </p>
                        ) : (
                            <label className="review-label">
                                Send to workspace
                                <select className="field" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                                    {inspection.projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
                                </select>
                            </label>
                        )}
                        <p className="review-help">
                            The plugin can then add new versions with stems and presets to this workspace only, and read recommendations sent for it.
                            It can’t see your other workspaces. Access expires after 90 days. You can disconnect the device here at any time.
                        </p>
                        <div className="review-row">
                            <Button type="submit" disabled={busy || !projectId}>{busy ? "Connecting…" : "Connect"}</Button>
                            <Button type="button" variant="outline" onClick={() => { setInspection(null); setError(""); }}>Cancel</Button>
                        </div>
                    </form>
                )}
            </div>

            <div className="review-panel">
                <h2><ShieldCheck size={18} /> Connected devices</h2>
                {devices === null ? <p className="review-muted">Loading…</p> : devices.length === 0 ? (
                    <p className="review-help">No devices connected.</p>
                ) : (
                    <ul className="studio-list">
                        {devices.map((device) => (
                            <li key={device.id} className="studio-item">
                                <div className="review-grow">
                                    <strong>{device.name}</strong>
                                    <small className="review-muted">
                                        {" "}→ {device.projectTitle} · {device.active ? "connected" : "waiting for the plugin"} ·
                                        {device.lastUsedAt ? " last used " + new Date(device.lastUsedAt).toLocaleString() : " not used yet"} ·
                                        expires {new Date(device.expiresAt).toLocaleDateString()}
                                    </small>
                                </div>
                                <Button variant="outline" onClick={() => revoke(device)}>Disconnect</Button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </section>
    );
}
