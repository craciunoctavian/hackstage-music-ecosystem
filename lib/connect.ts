export type ConnectListing = {
    id: string;
    owner_id: string;
    display_name: string;
    kind: "person" | "beat" | "brief" | "service";
    title: string;
    description: string;
    role: string;
    genre: string;
    language: string;
    location: string;
    service_type: string;
    rate: number | null;
    availability: "available" | "limited" | "unavailable";
    approved: boolean;
    hidden: boolean;
    cleared: boolean;
    excerpt: string | null;
    created_at: string;
};

export type Introduction = {
    id: string;
    sender_id: string;
    recipient_id: string;
    sender_name: string;
    recipient_name: string;
    listing_title: string;
    role: string;
    scope: string;
    date: string;
    budget: number | null;
    excerpt: string | null;
    status: "pending" | "accepted" | "declined" | "cancelled" | "expired";
    expires_at: string;
    created_at: string;
    thread_id: string | null;
};

export type ThreadSummary = {
    id: string;
    peer_id: string;
    peer_name: string;
    updated_at: string;
    unread: number;
    muted: boolean;
    last_message: string | null;
};

export type ConnectMessage = {
    id: string;
    thread_id: string;
    sender_id: string;
    body: string;
    attachment: string | null;
    created_at: string;
    read_at: string | null;
    request_key: string;
};

export type ConnectAlert = {
    id: string;
    kind: string;
    title: string;
    body: string;
    created_at: string;
    read_at: string | null;
};

// Provider order is meaningful; IDs and evidence-based reasons only, never synthetic scores.
export type ConnectCandidate = { id: string; reasons: string[] };
export type ConnectDirectory = {
    listings: ConnectListing[];
    saved: string[];
    dismissed: string[];
    blocked: string[];
    own: ConnectListing[];
    recommendations: ConnectCandidate[];
};
export type ConnectInbox = {
    requests: Introduction[];
    threads: ThreadSummary[];
    unread: number;
};
export type ConnectThread = {
    thread: ThreadSummary;
    messages: ConnectMessage[];
};
export type ConnectAlerts = {
    alerts: ConnectAlert[];
    emailOptIn: boolean;
    unread: number;
};
export type ConnectPublication = Pick<
    ConnectListing,
    | "kind"
    | "title"
    | "description"
    | "role"
    | "genre"
    | "language"
    | "location"
    | "service_type"
    | "rate"
    | "availability"
    | "hidden"
    | "cleared"
    | "excerpt"
>;

type ConnectAction =
    | { action: "directory" }
    | { action: "publish"; listing: ConnectPublication }
    | {
          action: "preference";
          listingId: string;
          kind: "save" | "dismiss" | "unsave" | "restore";
      }
    | { action: "block"; userId: string; blocked: boolean }
    | { action: "report"; userId: string; threadId?: string; reason: string }
    | {
          action: "introduce";
          listingId: string;
          role: string;
          scope: string;
          date: string;
          budget: number | null;
          excerpt: string | null;
          requestKey: string;
      }
    | { action: "inbox" }
    | {
          action: "respond";
          requestId: string;
          decision: "accept" | "decline" | "cancel";
      }
    | { action: "thread"; threadId: string }
    | {
          action: "send";
          threadId: string;
          body: string;
          attachment: string | null;
          requestKey: string;
      }
    | { action: "read"; threadId: string; messageIds: string[] }
    | { action: "mute"; threadId: string; muted: boolean }
    | { action: "alerts" }
    | { action: "alertRead"; alertId: string | null }
    | { action: "emailPreference"; enabled: boolean }
    | { action: "openAlert"; alertId: string };
export type ConnectRequest = ConnectAction & { accountId: string };

const uuid = (value: unknown): value is string =>
    typeof value === "string" &&
    value.length === 36 &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
        value,
    );
function readMessageIds(value: unknown): value is string[] {
    if (!Array.isArray(value) || value.length < 1 || value.length > 300)
        return false;
    const seen = new Set<string>();
    for (const id of value) {
        if (!uuid(id) || seen.has(id.toLowerCase())) return false;
        seen.add(id.toLowerCase());
    }
    return true;
}
const record = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === "object" && !Array.isArray(value);
const kinds = ["person", "beat", "brief", "service"] as const;
const availability = ["available", "limited", "unavailable"] as const;
const oneOf = <T extends string>(
    value: unknown,
    values: readonly T[],
): value is T => typeof value === "string" && values.includes(value as T);
const money = (value: unknown): value is number | null =>
    value === null ||
    (typeof value === "number" &&
        Number.isFinite(value) &&
        value >= 0 &&
        value <= 1_000_000_000);

function plainText(
    value: unknown,
    max: number,
    required = false,
): value is string {
    return (
        typeof value === "string" &&
        value.length <= max &&
        (!required || !!value.trim()) &&
        !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value) &&
        !/<[^>]*>|\b[a-z][a-z0-9+.-]*:\/\/|\b(?:www\.|data:|blob:|javascript:|file:|mailto:)|\]\s*\(/i.test(
            value,
        ) &&
        !/(?:^|\s)(?:\/|\.{1,2}\/|~\/)[^\s]+/.test(value)
    );
}
// Match the SQL excerpt boundary: short text only, no file/path/URL or project identifiers.
const excerptText = (value: unknown): value is string | null =>
    value === null ||
    (plainText(value, 500, true) &&
        !/[\u0000-\u001f\u007f<>/\\]/.test(value) &&
        !/[a-z][a-z0-9+.-]*:|[a-z0-9_-]+\.[a-z]{2,}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}|[a-f0-9]{32}/i.test(
            value,
        ));
const trimExcerpt = (value: string | null) =>
    value === null ? null : value.trim();
function calendarDate(value: unknown): value is string {
    if (
        typeof value !== "string" ||
        value.length !== 10 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        value < "0001-01-01"
    )
        return false;
    const instant = new Date(value + "T00:00:00.000Z");
    return (
        Number.isFinite(instant.getTime()) &&
        instant.toISOString().slice(0, 10) === value
    );
}

// This is a transport allowlist, not authorization. hub_connect must independently enforce
// ownership, moderation, block/consent state, and approved-public excerpt provenance.
export function readConnectRequest(input: unknown): ConnectRequest | null {
    if (!record(input) || !uuid(input.accountId)) return null;
    const base = { accountId: input.accountId };
    switch (input.action) {
        case "directory":
            return { ...base, action: "directory" };
        case "inbox":
            return { ...base, action: "inbox" };
        case "alerts":
            return { ...base, action: "alerts" };
        case "publish": {
            const listing = input.listing;
            if (
                !record(listing) ||
                !oneOf(listing.kind, kinds) ||
                !plainText(listing.title, 120, true) ||
                !plainText(listing.description, 2000) ||
                !plainText(listing.role, 80) ||
                !plainText(listing.genre, 80) ||
                !plainText(listing.language, 80) ||
                !plainText(listing.location, 120) ||
                !plainText(listing.service_type, 80) ||
                !money(listing.rate) ||
                !oneOf(listing.availability, availability) ||
                typeof listing.hidden !== "boolean" ||
                typeof listing.cleared !== "boolean" ||
                !excerptText(listing.excerpt) ||
                (listing.excerpt !== null && !listing.cleared)
            )
                return null;
            return {
                ...base,
                action: "publish",
                listing: {
                    kind: listing.kind,
                    title: listing.title.trim(),
                    description: listing.description.trim(),
                    role: listing.role.trim(),
                    genre: listing.genre.trim(),
                    language: listing.language.trim(),
                    location: listing.location.trim(),
                    service_type: listing.service_type.trim(),
                    rate: listing.rate,
                    availability: listing.availability,
                    hidden: listing.hidden,
                    cleared: listing.cleared,
                    excerpt: trimExcerpt(listing.excerpt),
                },
            };
        }
        case "preference":
            return uuid(input.listingId) &&
                oneOf(input.kind, ["save", "dismiss", "unsave", "restore"])
                ? {
                      ...base,
                      action: "preference",
                      listingId: input.listingId,
                      kind: input.kind,
                  }
                : null;
        case "block":
            return uuid(input.userId) && typeof input.blocked === "boolean"
                ? {
                      ...base,
                      action: "block",
                      userId: input.userId,
                      blocked: input.blocked,
                  }
                : null;
        case "report":
            return uuid(input.userId) &&
                (input.threadId === undefined || uuid(input.threadId)) &&
                plainText(input.reason, 2000, true)
                ? {
                      ...base,
                      action: "report",
                      userId: input.userId,
                      ...(input.threadId !== undefined && {
                          threadId: input.threadId,
                      }),
                      reason: input.reason.trim(),
                  }
                : null;
        case "introduce":
            return uuid(input.listingId) &&
                plainText(input.role, 80, true) &&
                plainText(input.scope, 2000, true) &&
                calendarDate(input.date) &&
                money(input.budget) &&
                excerptText(input.excerpt) &&
                uuid(input.requestKey)
                ? {
                      ...base,
                      action: "introduce",
                      listingId: input.listingId,
                      role: input.role.trim(),
                      scope: input.scope.trim(),
                      date: input.date,
                      budget: input.budget,
                      excerpt: trimExcerpt(input.excerpt),
                      requestKey: input.requestKey,
                  }
                : null;
        case "respond":
            return uuid(input.requestId) &&
                oneOf(input.decision, ["accept", "decline", "cancel"])
                ? {
                      ...base,
                      action: "respond",
                      requestId: input.requestId,
                      decision: input.decision,
                  }
                : null;
        case "thread":
            return uuid(input.threadId)
                ? { ...base, action: "thread", threadId: input.threadId }
                : null;
        case "read":
            return uuid(input.threadId) && readMessageIds(input.messageIds)
                ? {
                      ...base,
                      action: "read",
                      threadId: input.threadId,
                      messageIds: [...input.messageIds],
                  }
                : null;
        case "send":
            return uuid(input.threadId) &&
                plainText(input.body, 4000, true) &&
                excerptText(input.attachment) &&
                uuid(input.requestKey)
                ? {
                      ...base,
                      action: "send",
                      threadId: input.threadId,
                      body: input.body.trim(),
                      attachment: trimExcerpt(input.attachment),
                      requestKey: input.requestKey,
                  }
                : null;
        case "mute":
            return uuid(input.threadId) && typeof input.muted === "boolean"
                ? {
                      ...base,
                      action: "mute",
                      threadId: input.threadId,
                      muted: input.muted,
                  }
                : null;
        case "alertRead":
            return input.alertId === null || uuid(input.alertId)
                ? { ...base, action: "alertRead", alertId: input.alertId }
                : null;
        case "emailPreference":
            return typeof input.enabled === "boolean"
                ? { ...base, action: "emailPreference", enabled: input.enabled }
                : null;
        case "openAlert":
            return uuid(input.alertId)
                ? { ...base, action: "openAlert", alertId: input.alertId }
                : null;
        default:
            return null;
    }
}

export type ConnectFilters = {
    query: string;
    kind: "all" | ConnectListing["kind"];
    role: string;
    genre: string;
    language: string;
    location: string;
    budget: string;
    availability: string;
    serviceType: string;
    savedOnly: boolean;
};
export const emptyConnectFilters: ConnectFilters = {
    query: "",
    kind: "all",
    role: "",
    genre: "",
    language: "",
    location: "",
    budget: "",
    availability: "",
    serviceType: "",
    savedOnly: false,
};
export type ConnectResult = {
    listing: ConnectListing;
    reasons: string[];
    missing: string[];
};
const normalized = (value: unknown) =>
    typeof value === "string" ? value.trim().toLocaleLowerCase("en") : "";
const knownRate = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Budget is a maximum numeric rate (e.g. "250" or "<=250"), in the directory's rate units.
 * Facets are exact, case-insensitive facts; missing facts never satisfy a selected facet.
 * Recommendations affect order/reasons only and can never bypass visibility or filters.
 */
export function searchConnect(
    listings: ConnectListing[],
    filters: ConnectFilters,
    saved: string[] = [],
    dismissed: string[] = [],
    blocked: string[] = [],
    recommendations: ConnectCandidate[] = [],
): ConnectResult[] {
    const savedIds = new Set(saved.map(normalized));
    const dismissedIds = new Set(dismissed.map(normalized));
    const blockedIds = new Set(blocked.map(normalized));
    const budget = filters.budget.trim().replace(/^(?:<=|≤)\s*/, "");
    if (filters.budget.trim() && !/^\d+(?:\.\d+)?$/.test(budget)) return [];
    const maximum = budget ? Number(budget) : null;
    if (maximum !== null && !Number.isFinite(maximum)) return [];
    const candidates = new Map<string, ConnectCandidate>();
    for (const candidate of recommendations) {
        if (
            candidate &&
            typeof candidate.id === "string" &&
            Array.isArray(candidate.reasons) &&
            !candidates.has(normalized(candidate.id))
        )
            candidates.set(normalized(candidate.id), candidate);
    }
    const order = new Map(
        [...candidates.keys()].map((id, index) => [id, index]),
    );
    const query = normalized(filters.query).split(/\s+/).filter(Boolean);
    const facets: [keyof ConnectListing, string, string][] = [
        ["role", filters.role, "Role"],
        ["genre", filters.genre, "Genre"],
        ["language", filters.language, "Language"],
        ["location", filters.location, "Location"],
        ["availability", filters.availability, "Availability"],
        ["service_type", filters.serviceType, "Service type"],
    ];
    return listings
        .filter((listing) => {
            if (
                listing.approved !== true ||
                listing.hidden !== false ||
                !oneOf(listing.kind, kinds) ||
                (listing.kind === "beat" && listing.cleared !== true) ||
                blockedIds.has(normalized(listing.owner_id)) ||
                dismissedIds.has(normalized(listing.id)) ||
                (filters.savedOnly && !savedIds.has(normalized(listing.id)))
            )
                return false;
            if (filters.kind !== "all" && listing.kind !== filters.kind)
                return false;
            if (
                facets.some(
                    ([field, selected]) =>
                        normalized(selected) &&
                        normalized(listing[field]) !== normalized(selected),
                )
            )
                return false;
            if (
                maximum !== null &&
                (!knownRate(listing.rate) || listing.rate > maximum)
            )
                return false;
            const haystack = [
                listing.display_name,
                listing.title,
                listing.description,
                listing.kind,
                listing.role,
                listing.genre,
                listing.language,
                listing.location,
                listing.service_type,
            ]
                .map(normalized)
                .join(" ");
            return query.every((term) => haystack.includes(term));
        })
        .map((listing) => {
            const reasons: string[] = [];
            const missing: string[] = [];
            for (const [field, , label] of facets) {
                if (field === "service_type" && listing.kind !== "service")
                    continue;
                const value = listing[field];
                if (typeof value === "string" && value.trim())
                    reasons.push(label + ": " + value.trim());
                else missing.push(label + " not provided");
            }
            if (knownRate(listing.rate)) reasons.push("Rate: " + listing.rate);
            else missing.push("Rate not provided");
            for (const reason of candidates.get(normalized(listing.id))
                ?.reasons ?? [])
                if (
                    plainText(reason, 240, true) &&
                    !/\d\s*%/.test(reason) &&
                    !reasons.includes(reason.trim())
                )
                    reasons.push(reason.trim());
            return { listing, reasons, missing };
        })
        .sort(
            (a, b) =>
                (order.get(normalized(a.listing.id)) ??
                    Number.MAX_SAFE_INTEGER) -
                (order.get(normalized(b.listing.id)) ??
                    Number.MAX_SAFE_INTEGER),
        );
}

// Fictional, approved demo data only. UI must label this as DEMO; never merge it into live results.
export const sampleConnectListings: ConnectListing[] = [
    {
        kind: "person",
        display_name: "Mira Vale",
        title: "Soul vocalist and topliner",
        description:
            "Fictional demo: warm lead vocals and harmony arrangements.",
        role: "Vocalist",
        genre: "Soul",
        language: "English",
        location: "Willow Bay",
        service_type: "",
        rate: 180,
        availability: "available",
        cleared: true,
        excerpt: "An original demo chorus about finding the way home.",
    },
    {
        kind: "person",
        display_name: "Theo Moss",
        title: "Electronic producer",
        description:
            "Fictional demo: textured synth production and drum programming.",
        role: "Producer",
        genre: "Electronica",
        language: "English",
        location: "Northmere",
        service_type: "",
        rate: 240,
        availability: "limited",
        cleared: false,
        excerpt: null,
    },
    {
        kind: "person",
        display_name: "Lina Ember",
        title: "Bilingual songwriter",
        description:
            "Fictional demo: original Spanish-language indie-pop lyrics.",
        role: "Songwriter",
        genre: "Indie pop",
        language: "Spanish",
        location: "Sable Harbor",
        service_type: "",
        rate: null,
        availability: "available",
        cleared: false,
        excerpt: null,
    },
    {
        kind: "beat",
        display_name: "Orin Reed",
        title: "Afterglow pocket",
        description:
            "Fictional demo: original cleared R&B beat, no audio attachment.",
        role: "Beatmaker",
        genre: "R&B",
        language: "Instrumental",
        location: "Willow Bay",
        service_type: "",
        rate: 90,
        availability: "available",
        cleared: true,
        excerpt: "An original laid-back drum groove with soft electric keys.",
    },
    {
        kind: "beat",
        display_name: "Eli Drift",
        title: "Paper skyline",
        description:
            "Fictional demo: original cleared house beat, text preview only.",
        role: "Beatmaker",
        genre: "House",
        language: "Instrumental",
        location: "Northmere",
        service_type: "",
        rate: 120,
        availability: "available",
        cleared: true,
        excerpt:
            "An original four-on-the-floor rhythm with bright synth chords.",
    },
    {
        kind: "brief",
        display_name: "Nessa Cove",
        title: "Seeking a soul harmony arrangement",
        description:
            "Fictional demo: explicitly published collaboration brief for one song.",
        role: "Vocalist",
        genre: "Soul",
        language: "English",
        location: "Willow Bay",
        service_type: "",
        rate: 200,
        availability: "available",
        cleared: false,
        excerpt: null,
    },
    {
        kind: "brief",
        display_name: "Jules Fern",
        title: "Co-write an indie-pop chorus",
        description:
            "Fictional demo: explicitly published brief for a Spanish chorus.",
        role: "Songwriter",
        genre: "Indie pop",
        language: "Spanish",
        location: "Sable Harbor",
        service_type: "",
        rate: null,
        availability: "limited",
        cleared: false,
        excerpt: null,
    },
    {
        kind: "service",
        display_name: "Ada Flint",
        title: "Independent mix engineer",
        description: "Fictional demo: stereo mixing with one revision.",
        role: "Engineer",
        genre: "Soul",
        language: "English",
        location: "Northmere",
        service_type: "Mixing",
        rate: 150,
        availability: "available",
        cleared: false,
        excerpt: null,
    },
    {
        kind: "service",
        display_name: "Cato Wren",
        title: "Mastering for electronic singles",
        description:
            "Fictional demo: stereo mastering for one electronic single.",
        role: "Engineer",
        genre: "Electronica",
        language: "English",
        location: "Sable Harbor",
        service_type: "Mastering",
        rate: 70,
        availability: "unavailable",
        cleared: false,
        excerpt: null,
    },
].map((listing, index) => ({
    ...listing,
    id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    owner_id: `00000000-0000-4000-9000-${String(index + 1).padStart(12, "0")}`,
    approved: true,
    hidden: false,
    created_at: "2026-12-01T12:00:00.000Z",
})) as ConnectListing[];
