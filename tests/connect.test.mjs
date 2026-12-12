import test from "node:test";
import assert from "node:assert/strict";
import {
    emptyConnectFilters,
    readConnectRequest,
    sampleConnectListings,
    searchConnect,
} from "../lib/connect.ts";

const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const d = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const listing = (overrides = {}) => ({
    ...sampleConnectListings[0],
    id: b,
    owner_id: c,
    ...overrides,
});
const publication = {
    kind: "person",
    title: "Original vocals",
    description: "Warm harmonies",
    role: "Vocalist",
    genre: "Soul",
    language: "English",
    location: "Willow Bay",
    service_type: "",
    rate: 120,
    availability: "available",
    hidden: false,
    cleared: true,
    excerpt: "An original public chorus",
};
const introduction = {
    listingId: b,
    role: "Vocalist",
    scope: "Record harmonies",
    date: "2027-02-28",
    budget: 200,
    excerpt: null,
    requestKey: c,
};
const send = {
    threadId: b,
    body: "Hello there",
    attachment: null,
    requestKey: c,
};
const read = (action, values = {}) =>
    readConnectRequest({ accountId: a, action, ...values });
const search = (
    rows,
    values = {},
    saved = [],
    dismissed = [],
    blocked = [],
    recommendations = [],
) =>
    searchConnect(
        rows,
        { ...emptyConnectFilters, ...values },
        saved,
        dismissed,
        blocked,
        recommendations,
    );

const actions = [
    ["directory", {}],
    ["publish", { listing: publication }],
    ...["save", "dismiss", "unsave", "restore"].map((kind) => [
        "preference",
        { listingId: b, kind },
    ]),
    ["block", { userId: b, blocked: true }],
    ["block", { userId: b, blocked: false }],
    ["report", { userId: b, reason: "Unwanted contact" }],
    ["report", { userId: b, threadId: c, reason: "Unwanted contact" }],
    ["introduce", introduction],
    ["inbox", {}],
    ...["accept", "decline", "cancel"].map((decision) => [
        "respond",
        { requestId: b, decision },
    ]),
    ["thread", { threadId: b }],
    ["send", send],
    ["read", { threadId: b, messageIds: [c, d] }],
    ["mute", { threadId: b, muted: true }],
    ["mute", { threadId: b, muted: false }],
    ["alerts", {}],
    ["alertRead", { alertId: null }],
    ["alertRead", { alertId: b }],
    ["emailPreference", { enabled: true }],
    ["emailPreference", { enabled: false }],
    ["openAlert", { alertId: b }],
];
for (const [index, [action, values]] of actions.entries()) {
    test(`sanitizes ${action} with exact domain fields (${index})`, () => {
        assert.deepEqual(
            read(action, {
                ...values,
                owner_id: d,
                actorId: d,
                approved: true,
                admin: true,
                projectId: d,
                privateExcerpt: "never forward",
                recommendations: [{ id: d, score: 100 }],
                p_action: "delete",
                token: "forged",
            }),
            { accountId: a, action, ...values },
        );
    });
}

test("publication strips nested authority, identity, project, media and moderation fields", () => {
    const result = read("publish", {
        listing: {
            ...publication,
            id: d,
            owner_id: d,
            display_name: "Forged",
            approved: true,
            projectId: d,
            file: "mix.wav",
            url: "https://private.example",
            created_at: "forged",
        },
    });
    assert.deepEqual(result, {
        accountId: a,
        action: "publish",
        listing: publication,
    });
    assert.equal(result.listing.approved, undefined);
});

test("normalizes only text, preserving explicit nullable amounts, dates and idempotency keys", () => {
    assert.deepEqual(
        read("introduce", {
            ...introduction,
            role: " Vocalist ",
            scope: " Record harmonies ",
            budget: null,
            excerpt: " Approved original text ",
        }),
        {
            accountId: a,
            action: "introduce",
            ...introduction,
            budget: null,
            excerpt: "Approved original text",
        },
    );
    assert.deepEqual(
        read("send", {
            ...send,
            body: " Hello there ",
            attachment: " Approved original text ",
        }),
        {
            accountId: a,
            action: "send",
            ...send,
            attachment: "Approved original text",
        },
    );
    assert.ok(
        read("publish", {
            listing: {
                ...publication,
                description: "",
                rate: 0,
                excerpt: null,
                cleared: false,
            },
        }),
    );
});

for (const input of [
    null,
    [],
    "directory",
    1,
    {},
    { action: "directory" },
    { accountId: a, action: "project" },
    ...[a + "\n", a + "/x", " " + a, { toString: () => a }].map(
        (accountId) => ({ accountId, action: "directory" }),
    ),
]) {
    test(`rejects invalid request envelope ${JSON.stringify(input)}`, () =>
        assert.equal(readConnectRequest(input), null));
}

const invalid = [
    ["publish", { listing: null }],
    ["publish", { listing: [] }],
    ...[
        "kind",
        "title",
        "description",
        "role",
        "genre",
        "language",
        "location",
        "service_type",
        "rate",
        "availability",
        "hidden",
        "cleared",
        "excerpt",
    ].map((field) => [
        "publish",
        {
            listing: Object.fromEntries(
                Object.entries(publication).filter(([key]) => key !== field),
            ),
        },
    ]),
    ...[
        { kind: "project" },
        { title: " " },
        { title: "x".repeat(121) },
        { description: "x".repeat(2001) },
        { rate: "50" },
        { rate: NaN },
        { rate: Infinity },
        { rate: -1 },
        { rate: 1_000_000_001 },
        { availability: "maybe" },
        { hidden: "false" },
        { cleared: false },
        { excerpt: "" },
    ].map((change) => ["publish", { listing: { ...publication, ...change } }]),
    ["preference", { listingId: b, kind: "like" }],
    ["preference", { listingId: "../list", kind: "save" }],
    ["block", { userId: b, blocked: "true" }],
    ["report", { userId: b, reason: " " }],
    ["report", { userId: b, reason: "Spam", threadId: null }],
    ["report", { userId: b, reason: "Spam", threadId: "forged" }],
    ...[
        { role: "" },
        { scope: "" },
        { budget: "100" },
        { budget: -1 },
        { budget: Infinity },
        { excerpt: {} },
        { requestKey: "retry" },
        { requestKey: c + "\n" },
        { date: "2027-02-29" },
        { date: "2027-04-31" },
        { date: "2027-2-01" },
        { date: "2027-01-01T12:00:00Z" },
        { date: "0000-01-01" },
    ].map((change) => ["introduce", { ...introduction, ...change }]),
    ["respond", { requestId: b, decision: "accepted" }],
    ["thread", { threadId: b + "\n" }],
    ...[
        { body: " " },
        { body: "x".repeat(4001) },
        { body: "Hi\u0000there" },
        { attachment: {} },
        { requestKey: null },
    ].map((change) => ["send", { ...send, ...change }]),
    ["read", {}],
    ["mute", { threadId: b, muted: 1 }],
    ["alertRead", {}],
    ["emailPreference", { enabled: "true" }],
    ["openAlert", { alertId: null }],
];
for (const [index, [action, values]] of invalid.entries())
    test(`rejects invalid ${action} fields (${index})`, () =>
        assert.equal(read(action, values), null));

test("read requires a bounded explicit snapshot of unique fetched message UUIDs", () => {
    const messageIds = Array.from(
        { length: 300 },
        (_, index) =>
            "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
    );
    for (const ids of [[c], messageIds])
        assert.deepEqual(
            read("read", {
                threadId: b,
                messageIds: ids,
                all: true,
                before: "2099-01-01",
                senderId: d,
            }),
            { accountId: a, action: "read", threadId: b, messageIds: ids },
        );
    for (const ids of [
        undefined,
        null,
        [],
        c,
        {},
        [c, c],
        [c, c.toUpperCase()],
        [c, null],
        [c, "not-a-uuid"],
        [c + "\n"],
        new Array(1),
        [...messageIds, d],
    ])
        assert.equal(read("read", { threadId: b, messageIds: ids }), null);
    assert.equal(read("read", { messageIds: [c] }), null);
    assert.equal(read("read", { threadId: b + "\n", messageIds: [c] }), null);
});

test("read copies the exact fetched IDs without acquiring later messages or mutating input", () => {
    const messageIds = [c];
    const result = read("read", { threadId: b, messageIds });
    messageIds.push(d);
    assert.deepEqual(result.messageIds, [c]);
    assert.notEqual(result.messageIds, messageIds);
    assert.deepEqual(
        read("read", { threadId: b, messageIds: Object.freeze([c]) }),
        { accountId: a, action: "read", threadId: b, messageIds: [c] },
    );
});

test("validates actual Gregorian calendar dates rather than shape alone", () => {
    assert.ok(read("introduce", { ...introduction, date: "2028-02-29" }));
    assert.equal(
        read("introduce", { ...introduction, date: "2100-02-29" }),
        null,
    );
});

test("excerpts and attachments reject uploads, URLs, file paths and private-project identifiers", () => {
    for (const value of [
        "https://private.example/mix.wav",
        "www.example.test",
        "song.wav",
        "folder/file",
        "/api/review/" + b,
        "blob:local",
        "data:audio/wav;base64,AA",
        "<b>Private</b>",
        "[mix](/private)",
        b,
        b.replaceAll("-", ""),
        "line\nbreak",
        "x".repeat(501),
        { projectId: b, text: "private" },
        { file: "mix.wav" },
    ]) {
        assert.equal(
            read("publish", { listing: { ...publication, excerpt: value } }),
            null,
            JSON.stringify(value),
        );
        assert.equal(
            read("introduce", { ...introduction, excerpt: value }),
            null,
            JSON.stringify(value),
        );
        assert.equal(
            read("send", { ...send, attachment: value }),
            null,
            JSON.stringify(value),
        );
    }
});

test("empty filters expose only approved, visible, cleared and unblocked public listings", () => {
    const rows = [
        listing(),
        listing({ id: c, approved: false }),
        listing({ id: d, hidden: true }),
        listing({ id: a, kind: "beat", cleared: false }),
        listing({ id: "blocked", owner_id: d }),
        listing({ id: "dismissed" }),
        listing({ id: "missing-approval", approved: undefined }),
        listing({ id: "missing-hidden", hidden: undefined }),
        listing({ id: "private-project", kind: "project" }),
        listing({ id: "published-brief", kind: "brief" }),
    ];
    assert.deepEqual(
        search(rows, {}, [], ["dismissed"], [d]).map(
            (result) => result.listing.id,
        ),
        [b, "published-brief"],
    );
    assert.equal(search([listing({ kind: "beat", cleared: true })]).length, 1);
});

test("all factual facets are exact and missing fields cannot satisfy them", () => {
    for (const [filter, field, value] of [
        ["role", "role", "Vocalist"],
        ["genre", "genre", "Soul"],
        ["language", "language", "English"],
        ["location", "location", "Willow Bay"],
        ["availability", "availability", "available"],
        ["serviceType", "service_type", "Mixing"],
    ]) {
        const rows = [
            listing({ [field]: value }),
            listing({ id: c, [field]: "" }),
            listing({ id: d, [field]: undefined }),
            listing({ id: a, [field]: value + " extra" }),
        ];
        assert.deepEqual(
            search(rows, { [filter]: " " + value.toUpperCase() + " " }).map(
                (result) => result.listing.id,
            ),
            [b],
        );
    }
    assert.equal(search([listing()], { language: "Spanish" }).length, 0);
    assert.equal(
        search([listing({ availability: "limited" })], {
            availability: "available",
        }).length,
        0,
    );
    assert.equal(search([listing()], { kind: "service" }).length, 0);
});

test("maximum budget excludes missing/nonfinite rates; zero is factual, not missing", () => {
    const rows = [
        listing({ rate: 100 }),
        listing({ id: c, rate: null }),
        listing({ id: d, rate: 101 }),
        listing({ id: a, rate: 0 }),
        listing({ id: "missing", rate: undefined }),
        listing({ id: "nan", rate: NaN }),
        listing({ id: "infinity", rate: Infinity }),
        listing({ id: "negative", rate: -1 }),
    ];
    for (const budget of ["100", "<=100", "≤ 100", "100.00"])
        assert.deepEqual(
            search(rows, { budget }).map((result) => result.listing.id),
            [b, a],
        );
    assert.deepEqual(
        search(rows, { budget: "0" }).map((result) => result.listing.id),
        [a],
    );
    for (const budget of [
        "<=",
        "≤",
        "100-200",
        "cheap",
        "NaN",
        "Infinity",
        "-1",
        "1e2",
    ])
        assert.deepEqual(search(rows, { budget }), []);
});

test("query searches declared facts, and saved-only uses exact listing IDs", () => {
    const rows = [
        listing(),
        listing({
            id: c,
            display_name: "Theo Moss",
            title: "Drums",
            role: "Drummer",
            language: "Spanish",
        }),
    ];
    assert.deepEqual(
        search(rows, { query: "mira SOUL" }).map((result) => result.listing.id),
        [b],
    );
    assert.deepEqual(
        search(rows, { savedOnly: true }, [b.toUpperCase()]).map(
            (result) => result.listing.id,
        ),
        [b],
    );
    assert.deepEqual(
        search(
            rows,
            { savedOnly: true },
            [],
            [],
            [],
            [{ id: b, reasons: ["Shared influence"] }],
        ),
        [],
    );
});

test("DNA candidates reorder eligible listings only and never bypass safety, budgets or facets", () => {
    const rows = [
        listing(),
        listing({ id: c, language: "Spanish", rate: null }),
        listing({ id: d, owner_id: d }),
        listing({ id: a, hidden: true }),
        listing({ id: "uncleared", kind: "beat", cleared: false }),
    ];
    const candidates = rows.map((row) => ({
        id: row.id,
        reasons: ["Shared warm textures"],
        score: 99,
    }));
    assert.deepEqual(
        search(
            rows,
            { language: "English", budget: "200" },
            [],
            [],
            [d],
            candidates,
        ).map((result) => result.listing.id),
        [b],
    );
    assert.deepEqual(
        search(rows, {}, [], [c], [d], candidates).map(
            (result) => result.listing.id,
        ),
        [b],
    );
    const ranked = search(
        rows.slice(0, 2),
        {},
        [],
        [],
        [],
        [candidates[1], { id: "not-in-directory", reasons: ["No access"] }],
    );
    assert.deepEqual(
        ranked.map((result) => result.listing.id),
        [c, b],
    );
});

test("reasons report facts and explicitly missing data without invented percentages, availability or rates", () => {
    const row = listing({
        language: "",
        availability: undefined,
        rate: null,
        location: "",
    });
    const [result] = search(
        [row],
        {},
        [],
        [],
        [],
        [
            {
                id: b,
                reasons: [
                    "Shared warm textures",
                    "99% match",
                    "",
                    "https://private.example",
                ],
            },
        ],
    );
    assert.ok(result.reasons.includes("Shared warm textures"));
    assert.ok(result.reasons.includes("Genre: Soul"));
    assert.deepEqual(result.missing, [
        "Language not provided",
        "Location not provided",
        "Availability not provided",
        "Rate not provided",
    ]);
    assert.doesNotMatch(
        result.reasons.join(" "),
        /%|free|available|https|score/i,
    );
    assert.deepEqual(Object.keys(result), ["listing", "reasons", "missing"]);
});

test("search leaves caller-owned filters, listings and provider candidates untouched", () => {
    const rows = Object.freeze([Object.freeze(listing())]);
    const candidates = Object.freeze([
        Object.freeze({ id: b, reasons: Object.freeze(["Shared texture"]) }),
    ]);
    const filters = Object.freeze({ ...emptyConnectFilters });
    assert.equal(
        searchConnect(rows, filters, [], [], [], candidates).length,
        1,
    );
});

test("guest fixtures are explicitly fictional approved demos covering each publication kind", () => {
    assert.ok(
        sampleConnectListings.length >= 8 && sampleConnectListings.length <= 10,
    );
    assert.equal(
        new Set(sampleConnectListings.map((row) => row.id)).size,
        sampleConnectListings.length,
    );
    assert.deepEqual(
        [...new Set(sampleConnectListings.map((row) => row.kind))].sort(),
        ["beat", "brief", "person", "service"],
    );
    for (const row of sampleConnectListings) {
        assert.match(row.description, /fictional demo/i);
        assert.equal(row.approved, true);
        assert.equal(row.hidden, false);
        assert.equal(row.kind !== "beat" || row.cleared, true);
        assert.ok(read("publish", { listing: row }));
    }
});
