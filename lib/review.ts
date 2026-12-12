export type ReviewRole = "owner" | "editor" | "reviewer" | "listener";
export type ReviewDecision = "approved" | "changes_requested";
export type SplitKind = "master" | "composition";
export type ReviewProject = {
    id: string;
    title: string;
    owner_id: string;
    latest_version_id: string | null;
    approved_version_id: string | null;
    decision_revision: number;
    created_at: string;
};
export type ReviewProjectSummary = ReviewProject & { role: ReviewRole };
export type ReviewVersion = {
    id: string;
    project_id: string;
    version_no: number;
    parent_id: string | null;
    duration_ms: number;
    summary: string;
    created_by: string;
    created_at: string;
};
export type ReviewMember = {
    user_id: string;
    display_name: string;
    role: ReviewRole;
};
export type ReviewComment = {
    id: string;
    version_id: string;
    author_id: string;
    author_name: string;
    at_ms: number;
    end_ms: number | null;
    parent_id: string | null;
    body: string;
    resolved: boolean;
    created_at: string;
};
export type MixDecision = {
    id: string;
    version_id: string;
    decision: ReviewDecision;
    actor_id: string;
    actor_name: string;
    created_at: string;
};
export type SplitEntry = {
    user_id: string;
    name: string;
    role: string;
    basis_points: number;
};
export type SplitRevision = {
    id: string;
    project_id: string;
    kind: SplitKind;
    revision_no: number;
    entries: SplitEntry[];
    created_by: string;
    created_at: string;
    signoffs: { user_id: string; created_at: string }[];
};
export type ReviewWorkspace = {
    project: ReviewProject;
    role: ReviewRole;
    versions: ReviewVersion[];
    members: ReviewMember[];
    comments: ReviewComment[];
    decisions: MixDecision[];
    splits: SplitRevision[];
};

export function isUuid(value: unknown): value is string {
    return (
        typeof value === "string" &&
        value.length === 36 &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
            value,
        )
    );
}
export function canReview(role: ReviewRole) {
    return role !== "listener";
}
export function canDeliver(role: ReviewRole) {
    return role === "owner" || role === "editor";
}
export function canResolve(role: ReviewRole, actor: string, author: string) {
    return canReview(role) && (canDeliver(role) || actor === author);
}
export function validMarker(at: unknown, end: unknown, duration: number) {
    return (
        Number.isSafeInteger(duration) &&
        duration > 0 &&
        Number.isSafeInteger(at) &&
        (at as number) >= 0 &&
        (at as number) <= duration &&
        (end === null ||
            (Number.isSafeInteger(end) &&
                (end as number) > (at as number) &&
                (end as number) <= duration))
    );
}
export function comparisonPosition(seconds: number, durationMs: number) {
    return Math.max(
        0,
        Math.min(
            Number.isFinite(seconds) ? seconds : 0,
            Math.max(0, durationMs / 1000),
        ),
    );
}
export function validSplit(entries: unknown): entries is SplitEntry[] {
    if (!Array.isArray(entries) || !entries.length || entries.length > 100)
        return false;
    const users = new Set<string>();
    let total = 0;
    for (const entry of entries) {
        if (
            !entry ||
            typeof entry !== "object" ||
            Object.keys(entry).length !== 4 ||
            !isUuid(entry.user_id) ||
            users.has(entry.user_id.toLowerCase()) ||
            typeof entry.name !== "string" ||
            !entry.name.trim() ||
            entry.name.length > 120 ||
            typeof entry.role !== "string" ||
            !entry.role.trim() ||
            entry.role.length > 80 ||
            !Number.isSafeInteger(entry.basis_points) ||
            entry.basis_points < 0 ||
            entry.basis_points > 10000
        )
            return false;
        users.add(entry.user_id.toLowerCase());
        total += entry.basis_points;
    }
    return total === 10000;
}
export function splitAccepted(revision: SplitRevision) {
    return revision.entries.every((entry) =>
        revision.signoffs.some((signoff) => signoff.user_id === entry.user_id),
    );
}
export function latestSplit(splits: SplitRevision[], kind: SplitKind) {
    return splits
        .filter((split) => split.kind === kind)
        .reduce<SplitRevision | undefined>(
            (latest, split) =>
                !latest || split.revision_no > latest.revision_no
                    ? split
                    : latest,
            undefined,
        );
}

// Peak extraction is shared with tests; no invented waveform is displayed on decode failure.
export function waveformPeaks(
    channels: readonly Float32Array[],
    count = 180,
): number[] {
    const length = channels[0]?.length ?? 0;
    if (!length || !Number.isSafeInteger(count) || count < 1) return [];
    return Array.from({ length: Math.min(count, length) }, (_, index) => {
        const start = Math.floor((index * length) / Math.min(count, length));
        const end = Math.floor(
            ((index + 1) * length) / Math.min(count, length),
        );
        let peak = 0;
        for (const channel of channels)
            for (let i = start; i < end; i++)
                peak = Math.max(peak, Math.abs(channel[i] || 0));
        return Math.min(1, peak);
    });
}

type ReviewAction =
    | { action: "list" }
    | { action: "create"; title: string }
    | { action: "workspace"; projectId: string }
    | {
          action: "member";
          projectId: string;
          email?: string;
          userId?: string;
          role?: Exclude<ReviewRole, "owner">;
          remove: boolean;
      }
    | {
          action: "version";
          projectId: string;
          file: string;
          parentVersionId: string | null;
          summary: string;
          requestKey: string;
      }
    | {
          action: "comment";
          versionId: string;
          body: string;
          atMs: number;
          endMs: number | null;
          parentId: string | null;
      }
    | { action: "resolve"; commentId: string; resolved: boolean }
    | {
          action: "decide";
          versionId: string;
          decision: ReviewDecision;
          revision: number;
      }
    | {
          action: "split";
          projectId: string;
          kind: SplitKind;
          entries: SplitEntry[];
          previousRevisionId: string | null;
      }
    | { action: "sign"; revisionId: string };
export type ReviewRequest = ReviewAction & { accountId: string };

export function readReviewRequest(input: unknown): ReviewRequest | null {
    if (!input || typeof input !== "object") return null;
    const data = input as Record<string, unknown>;
    if (!isUuid(data.accountId)) return null;
    const base = { accountId: data.accountId };
    const uuidOrNull = (value: unknown) => value === null || isUuid(value);
    const text = (value: unknown, max: number) =>
        typeof value === "string" &&
        !!value.trim() &&
        value.trim().length <= max;
    switch (data.action) {
        case "list":
            return { ...base, action: "list" };
        case "create":
            return text(data.title, 120)
                ? {
                      ...base,
                      action: "create",
                      title: (data.title as string).trim(),
                  }
                : null;
        case "workspace":
            return isUuid(data.projectId)
                ? { ...base, action: "workspace", projectId: data.projectId }
                : null;
        case "member": {
            if (!isUuid(data.projectId) || typeof data.remove !== "boolean")
                return null;
            if (data.remove)
                return isUuid(data.userId)
                    ? {
                          ...base,
                          action: "member",
                          projectId: data.projectId,
                          userId: data.userId,
                          remove: true,
                      }
                    : null;
            const role = data.role;
            if (role !== "editor" && role !== "reviewer" && role !== "listener")
                return null;
            if (isUuid(data.userId))
                return {
                    ...base,
                    action: "member",
                    projectId: data.projectId,
                    userId: data.userId,
                    role,
                    remove: false,
                };
            return typeof data.email === "string" &&
                /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) &&
                data.email.length <= 254
                ? {
                      ...base,
                      action: "member",
                      projectId: data.projectId,
                      email: data.email.toLowerCase(),
                      role,
                      remove: false,
                  }
                : null;
        }
        case "version":
            return isUuid(data.projectId) &&
                typeof data.file === "string" &&
                isUuid(data.file.slice(0, 36)) &&
                [
                    ".mp3",
                    ".wav",
                    ".flac",
                    ".m4a",
                    ".ogg",
                    ".webm",
                    ".aac",
                ].includes(data.file.slice(36)) &&
                uuidOrNull(data.parentVersionId) &&
                typeof data.summary === "string" &&
                data.summary.length <= 1000 &&
                isUuid(data.requestKey)
                ? {
                      ...base,
                      action: "version",
                      projectId: data.projectId,
                      file: data.file,
                      parentVersionId: data.parentVersionId as string | null,
                      summary: data.summary.trim(),
                      requestKey: data.requestKey,
                  }
                : null;
        case "comment":
            return isUuid(data.versionId) &&
                text(data.body, 4000) &&
                validMarker(data.atMs, data.endMs, 2147483647) &&
                uuidOrNull(data.parentId)
                ? {
                      ...base,
                      action: "comment",
                      versionId: data.versionId,
                      body: (data.body as string).trim(),
                      atMs: data.atMs as number,
                      endMs: data.endMs as number | null,
                      parentId: data.parentId as string | null,
                  }
                : null;
        case "resolve":
            return isUuid(data.commentId) && typeof data.resolved === "boolean"
                ? {
                      ...base,
                      action: "resolve",
                      commentId: data.commentId,
                      resolved: data.resolved,
                  }
                : null;
        case "decide":
            return isUuid(data.versionId) &&
                (data.decision === "approved" ||
                    data.decision === "changes_requested") &&
                Number.isSafeInteger(data.revision) &&
                (data.revision as number) >= 0
                ? {
                      ...base,
                      action: "decide",
                      versionId: data.versionId,
                      decision: data.decision,
                      revision: data.revision as number,
                  }
                : null;
        case "split":
            return isUuid(data.projectId) &&
                (data.kind === "master" || data.kind === "composition") &&
                validSplit(data.entries) &&
                uuidOrNull(data.previousRevisionId)
                ? {
                      ...base,
                      action: "split",
                      projectId: data.projectId,
                      kind: data.kind,
                      entries: data.entries,
                      previousRevisionId: data.previousRevisionId as
                          string | null,
                  }
                : null;
        case "sign":
            return isUuid(data.revisionId)
                ? { ...base, action: "sign", revisionId: data.revisionId }
                : null;
        default:
            return null;
    }
}
