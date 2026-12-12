import test from "node:test";
import assert from "node:assert/strict";
import { DEMO_SEED, demoId, demoUsers, buildDemoData } from "../scripts/connect-demo-data.mjs";

const accountId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const now = "2031-05-18T12:34:56.789Z";
const minute = 60_000;
const day = 1440 * minute;
const instant = Date.parse(now);
const options = Object.freeze({ accountId, displayName: "River Guest", now });
const data = buildDemoData(options);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const roles = ["Artist", "Producer", "Sound engineer", "Songwriter", "DJ", "Manager", "Label", "Music fan"];
const keys = (row, expected) => assert.deepEqual(Object.keys(row).sort(), expected.split(" ").sort());
const unique = (values) => assert.equal(new Set(values).size, values.length);
const allListings = [...data.listings, data.anchorListing];
const byId = (rows, id) => {
    const row = rows.find((entry) => entry.id === id);
    assert.ok(row, `Missing referenced row ${id}`);
    return row;
};
const hasOwnExcerpt = (ownerId, excerpt) => data.listings.some((row) =>
    row.owner_id === ownerId && row.approved && !row.hidden && row.cleared && row.excerpt === excerpt);
const unreadMessages = data.messages.filter((row) => row.sender_id !== accountId && row.read_at === null);
const privateIds = (fixture) => [
    fixture.anchorListing.id,
    ...[...fixture.introductions, ...fixture.threads, ...fixture.messages, ...fixture.alerts].map((row) => row.id),
    ...[...fixture.introductions, ...fixture.messages].map((row) => row.request_key),
];

// Mirror _hub_connect_plain_excerpt, including its deliberately strict URI/file detection.
function plainExcerpt(value) {
    assert.equal(typeof value, "string");
    assert.ok(value.trim() && value.length <= 500);
    assert.doesNotMatch(value, /[\x00-\x1f\x7f<>/\\]|\S\.\S/);
    assert.doesNotMatch(value, /[a-z][a-z0-9+.-]*:|www\.|[a-z0-9_-]+\.[a-z]{2,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32}/i);
    assert.match(value, /original fictional demo/i);
    assert.match(value, /cleared for this demo/i);
}

function checkDates(value, reference = instant) {
    if (Array.isArray(value)) return value.forEach((row) => checkDates(row, reference));
    if (!value || typeof value !== "object") return;
    for (const [key, item] of Object.entries(value)) {
        if (key.endsWith("_at") && item !== null) {
            assert.equal(new Date(item).toISOString(), item);
            if (key !== "expires_at") assert.ok(Date.parse(item) <= reference);
            assert.ok(Math.abs(Date.parse(item) - reference) <= 61 * day);
        }
        checkDates(item, reference);
    }
    if (value.read_at) assert.ok(Date.parse(value.read_at) >= Date.parse(value.created_at));
}

test("seed namespace and SHA256 UUIDs are stable, canonical v4-shaped and distinct", () => {
    assert.equal(DEMO_SEED, "hackstage-connect-demo-v1");
    assert.equal(demoId("user:mira-vale"), "2391476a-f32c-49a4-b2e2-f5eb82afe274");
    const labels = ["", "same", "other", "música", "anchor:a:thread", "anchor:b:thread"];
    unique(labels.map(demoId));
    for (const label of labels) {
        assert.match(demoId(label), uuid);
        assert.equal(demoId(label), demoId(label));
    }
    const ids = [
        ...data.users, ...allListings, ...data.introductions, ...data.threads, ...data.messages, ...data.alerts,
    ].map((row) => row.id);
    unique(ids);
    const requestKeys = [...data.introductions, ...data.messages].map((row) => row.request_key);
    unique([...ids, ...requestKeys]);
    [...ids, ...requestKeys].forEach((id) => assert.match(id, uuid));
});

test("exports only the requested fixture collections and fictional, unprivileged users", () => {
    keys(data, "users listings anchorListing introductions threads messages alerts preferences");
    assert.strictEqual(data.users, demoUsers);
    assert.equal(demoUsers.length, 12);
    unique(demoUsers.map((user) => user.key));
    unique(demoUsers.map((user) => user.email));
    for (const name of ["Mira Vale", "Theo Moss", "Lina Ember", "Orin Reed", "Ada Flint"])
        assert.ok(demoUsers.some((user) => user.name === name));
    for (const user of demoUsers) {
        keys(user, "id key email name roles genre bio daysAgo");
        assert.equal(user.id, demoId(`user:${user.key}`));
        assert.equal(user.email, `${user.key.replaceAll("-", ".")}@demo.hackstage.invalid`);
        assert.match(user.email, /^[a-z.]+@demo\.hackstage\.invalid$/);
        assert.match(user.bio, /fictional demo profile/i);
        assert.ok(user.roles.length > 0);
        unique(user.roles);
        user.roles.forEach((role) => assert.ok(roles.includes(role)));
        assert.ok(Number.isInteger(user.daysAgo) && user.daysAgo > 35);
        assert.notEqual(user.id, accountId);
    }
    function noCredentials(value) {
        if (Array.isArray(value)) return value.forEach(noCredentials);
        if (!value || typeof value !== "object") return;
        for (const [key, item] of Object.entries(value)) {
            assert.doesNotMatch(key, /password|credential|secret|token|admin|privilege|service.?role/i);
            noCredentials(item);
        }
    }
    noCredentials(data);
    assert.doesNotMatch(JSON.stringify(data), /https?:\/\/|Bearer |sb_secret_|postgres(?:ql)?:\/\//i);
});

test("directory has one person each, three cleared beats, four opted-in briefs and four services", () => {
    assert.equal(data.listings.length, demoUsers.length + 11);
    const count = (kind) => data.listings.filter((row) => row.kind === kind).length;
    assert.deepEqual([count("person"), count("beat"), count("brief"), count("service")], [12, 3, 4, 4]);
    unique(allListings.map((row) => `${row.owner_id}:${row.kind}`));
    for (const user of demoUsers)
        assert.equal(data.listings.filter((row) => row.owner_id === user.id && row.kind === "person").length, 1);
    for (const row of data.listings) {
        keys(row, "id owner_id kind title description role genre language location service_type rate availability approved hidden cleared excerpt created_at");
        const owner = byId(demoUsers, row.owner_id);
        assert.equal(row.id, demoId(`listing:${owner.key}:${row.kind}`));
        assert.notEqual(row.owner_id, accountId);
        assert.match(row.title, /^\[Demo\]/);
        assert.ok(row.title.length <= 120 && row.description.length <= 2000);
        assert.match(row.description, /^Fictional demo /);
        assert.ok(["person", "beat", "brief", "service"].includes(row.kind));
        assert.ok(roles.includes(row.role));
        assert.ok(["available", "limited", "unavailable"].includes(row.availability));
        assert.equal(row.approved, true);
        assert.equal(row.hidden, false);
        assert.equal(typeof row.cleared, "boolean");
        assert.ok(row.rate === null || (Number.isFinite(row.rate) && row.rate >= 0));
        assert.ok(instant - owner.daysAgo * day < Date.parse(row.created_at));
        for (const field of ["role", "genre", "language", "service_type"]) assert.ok(row[field].length <= 80);
        assert.ok(row.location.length <= 120);
        if (row.kind === "beat") {
            assert.equal(row.cleared, true);
            assert.ok(row.excerpt);
            assert.match(row.description, /rights cleared/i);
        }
        if (row.kind === "brief") assert.match(row.description, /opted in to .*introductions/i);
        if (row.excerpt !== null) {
            assert.equal(row.cleared, true);
            plainExcerpt(row.excerpt);
        }
    }
    for (const [field, expected] of [
        ["genre", ["R&B", "Soul", "Afrobeat", "Hip-hop", "Electronic", "Indie pop"]],
        ["location", ["Bucharest", "London", "Berlin", "Paris", "Amsterdam"]],
        ["language", ["English", "Romanian", "Spanish"]],
    ]) assert.deepEqual([...new Set(data.listings.map((row) => row[field]))].sort(), expected.sort());
    assert.ok(data.listings.some((row) => row.rate === null));
    assert.ok(new Set(data.listings.map((row) => row.rate).filter((rate) => rate !== null)).size >= 5);
    const services = data.listings.filter((row) => row.kind === "service");
    assert.deepEqual(services.map((row) => row.service_type).sort(), ["Mastering", "Mixing", "Production", "Vocal recording"]);
    assert.ok(data.listings.some((row) => row.kind === "brief" && row.role === "Sound engineer" && row.service_type === "Mixing"));
});

test("the only anchor-owned listing is the exact hidden collaboration brief", () => {
    assert.deepEqual(data.anchorListing, {
        id: demoId(`anchor:${accountId}:brief`), owner_id: accountId, kind: "brief",
        title: "[Demo] Open collaboration brief",
        description: "Fictional demo brief for seeded introduction requests. Hidden from discovery.",
        role: "Producer", genre: "Electronic", language: "English", location: "Remote",
        service_type: "Collaboration", rate: null, availability: "available",
        approved: true, hidden: true, cleared: false, excerpt: null,
        created_at: new Date(instant - 20 * day).toISOString(),
    });
    assert.equal(data.listings.some((row) => row.owner_id === accountId), false);
});

test("introductions target the recipient's listing, preserve contract payloads and use unique pending pairs", () => {
    assert.equal(data.introductions.length, 10);
    const counts = Object.fromEntries(["accepted", "pending", "declined", "cancelled", "expired"]
        .map((status) => [status, data.introductions.filter((row) => row.status === status).length]));
    assert.deepEqual(counts, { accepted: 4, pending: 3, declined: 1, cancelled: 1, expired: 1 });
    unique(data.introductions.map((row) => [row.sender_id, row.recipient_id].sort().join(":")));
    const pending = data.introductions.filter((row) => row.status === "pending");
    unique(pending.map((row) => [row.sender_id, row.recipient_id].sort().join(":")));
    assert.equal(pending.filter((row) => row.recipient_id === accountId).length, 2);
    assert.equal(pending.filter((row) => row.sender_id === accountId).length, 1);
    for (const row of data.introductions) {
        keys(row, "id listing_id sender_id recipient_id sender_name recipient_name listing_title role scope date budget excerpt status expires_at created_at thread_id request_key request_payload");
        const target = byId(allListings, row.listing_id);
        assert.equal(row.recipient_id, target.owner_id);
        assert.notEqual(row.sender_id, row.recipient_id);
        assert.equal(row.listing_title, target.title);
        assert.match(row.scope, /^\[Demo scenario\]/);
        assert.ok(row.role.trim() && row.role.length <= 80 && row.scope.length <= 2000);
        assert.ok(row.budget === null || (Number.isFinite(row.budget) && row.budget >= 0));
        for (const side of ["sender", "recipient"]) {
            const id = row[`${side}_id`];
            assert.equal(row[`${side}_name`], id === accountId ? `[Demo] ${options.displayName}` : byId(demoUsers, id).name);
        }
        assert.equal(row.date, new Date(instant + 14 * day).toISOString().slice(0, 10));
        assert.equal(Date.parse(row.expires_at) - Date.parse(row.created_at), 7 * day);
        if (row.status === "pending") assert.ok(Date.parse(row.expires_at) - instant >= 5 * day && Date.parse(row.expires_at) - instant <= 6 * day);
        if (row.status === "expired") assert.ok(Date.parse(row.expires_at) < instant);
        if (row.recipient_id === accountId) assert.equal(row.listing_id, data.anchorListing.id);
        else assert.ok(target.approved && !target.hidden);
        assert.deepEqual(row.request_payload, {
            listingId: row.listing_id, role: row.role, scope: row.scope, date: row.date,
            budget: row.budget, excerpt: row.excerpt, requestKey: row.request_key,
        });
        if (row.excerpt !== null) {
            plainExcerpt(row.excerpt);
            assert.ok(hasOwnExcerpt(row.sender_id, row.excerpt));
        }
        if (row.status !== "accepted") assert.equal(row.thread_id, null);
    }
});

test("four canonical thread pairs are backed by accepted outgoing person or service introductions", () => {
    assert.equal(data.threads.length, 4);
    unique(data.threads.map((row) => `${row.user_low}:${row.user_high}`));
    const accepted = data.introductions.filter((row) => row.status === "accepted");
    assert.deepEqual(accepted.map((row) => (instant - Date.parse(row.created_at)) / day), [6, 4, 3, 2]);
    for (const thread of data.threads) {
        keys(thread, "id user_low user_high updated_at");
        assert.ok(thread.user_low < thread.user_high);
        assert.ok([thread.user_low, thread.user_high].includes(accountId));
        const introductions = accepted.filter((row) => row.thread_id === thread.id);
        assert.equal(introductions.length, 1);
        const [intro] = introductions;
        assert.equal(intro.sender_id, accountId);
        assert.deepEqual([intro.sender_id, intro.recipient_id].sort(), [thread.user_low, thread.user_high]);
        assert.ok(["person", "service"].includes(byId(data.listings, intro.listing_id).kind));
    }
});

test("32 warm messages alternate thread members with chronological, meaningful read states", () => {
    assert.equal(data.messages.length, 32);
    assert.equal(unreadMessages.length, 6);
    assert.equal(data.messages.filter((row) => row.sender_id === accountId && row.read_at === null).length, 0);
    for (const row of data.messages) {
        keys(row, "id thread_id sender_id body attachment created_at read_at request_key");
        const thread = byId(data.threads, row.thread_id);
        assert.ok([thread.user_low, thread.user_high].includes(row.sender_id));
        assert.ok(row.body.trim() && row.body.length <= 4000);
        assert.doesNotMatch(row.body, /https?:|www\.|\.(?:wav|mp3|zip)\b/i);
        if (row.read_at !== null) {
            assert.ok(Date.parse(row.read_at) > Date.parse(row.created_at));
            assert.ok(Date.parse(row.read_at) <= instant);
        }
    }
    for (const thread of data.threads) {
        const rows = data.messages.filter((row) => row.thread_id === thread.id);
        assert.ok(rows.length >= 7 && rows.length <= 10);
        assert.match(rows[0].body, /^\[Demo conversation\]/);
        const intro = data.introductions.find((row) => row.thread_id === thread.id);
        assert.ok(Date.parse(rows[0].created_at) > Date.parse(intro.created_at));
        assert.ok(instant - Date.parse(rows[0].created_at) > day);
        rows.forEach((row, index) => {
            assert.equal(row.sender_id, index % 2 === 0 ? accountId : intro.recipient_id);
            if (index) assert.ok(Date.parse(rows[index - 1].created_at) < Date.parse(row.created_at));
        });
        const last = rows.at(-1);
        assert.notEqual(last.sender_id, accountId);
        assert.equal(last.read_at, null);
        assert.ok(instant - Date.parse(last.created_at) >= 6 * minute);
        assert.ok(instant - Date.parse(last.created_at) <= 120 * minute);
        assert.equal(thread.updated_at, last.created_at);
        assert.ok(rows.some((row) => row.sender_id !== accountId && row.read_at !== null));
    }
    const attachments = data.messages.filter((row) => row.attachment !== null);
    assert.equal(attachments.length, 2);
    for (const row of attachments) {
        plainExcerpt(row.attachment);
        assert.ok(hasOwnExcerpt(row.sender_id, row.attachment));
        assert.notEqual(row.sender_id, accountId);
    }
    const theo = demoUsers.find((user) => user.key === "theo-moss");
    const lina = demoUsers.find((user) => user.key === "lina-ember");
    assert.equal(attachments.find((row) => row.sender_id === theo.id).attachment,
        data.listings.find((row) => row.owner_id === theo.id && row.kind === "beat").excerpt);
    assert.equal(attachments.find((row) => row.sender_id === lina.id).attachment,
        data.listings.find((row) => row.owner_id === lina.id && row.kind === "person").excerpt);
});

test("alerts are deduplicated generic Connect events with safe, participant-visible destinations", () => {
    assert.equal(data.alerts.length, 12);
    unique(data.alerts.map((row) => `${row.event_key}:${row.recipient_id}`));
    const seenEvents = [];
    for (const row of data.alerts) {
        keys(row, "id recipient_id event_key kind title body target_kind target_id created_at read_at");
        assert.equal(row.recipient_id, accountId);
        assert.match(row.event_key, /^demo:connect:v1:/);
        assert.ok(["request", "thread"].includes(row.target_kind));
        const event = row.event_key.slice("demo:connect:v1:".length);
        seenEvents.push(event);
        if (row.kind === "message") {
            const message = byId(data.messages, event.slice("message:".length));
            assert.equal(event, `message:${message.id}`);
            assert.ok(unreadMessages.includes(message));
            assert.equal(row.target_kind, "thread");
            assert.equal(row.target_id, message.thread_id);
            assert.equal(row.created_at, message.created_at);
            assert.equal(row.read_at, null);
            assert.equal(row.title, "New message");
            assert.equal(row.body, "You received a message.");
        } else if (row.kind === "introduction") {
            const intro = byId(data.introductions, event.slice("introduction:".length));
            assert.equal(event, `introduction:${intro.id}`);
            assert.equal(intro.recipient_id, accountId);
            assert.equal(intro.status, "pending");
            assert.equal(row.target_kind, "request");
            assert.equal(row.target_id, intro.id);
            assert.equal(row.created_at, intro.created_at);
            assert.equal(row.read_at, null);
            assert.equal(row.title, "New introduction");
            assert.equal(row.body, "You received a professional introduction.");
        } else {
            assert.equal(row.kind, "introduction_response");
            const intro = byId(data.introductions, event.slice("response:".length));
            assert.equal(event, `response:${intro.id}`);
            assert.equal(intro.sender_id, accountId);
            assert.equal(intro.status, "accepted");
            assert.equal(row.target_kind, "thread");
            assert.equal(row.target_id, intro.thread_id);
            assert.ok(Date.parse(row.created_at) > Date.parse(intro.created_at));
            const firstMessage = data.messages.find((message) => message.thread_id === intro.thread_id);
            assert.ok(Date.parse(row.created_at) < Date.parse(firstMessage.created_at));
            assert.ok(row.read_at);
            assert.equal(row.title, "Introduction response");
            assert.equal(row.body, "An introduction has a response.");
        }
        if (row.target_kind === "thread") {
            const thread = byId(data.threads, row.target_id);
            assert.ok([thread.user_low, thread.user_high].includes(row.recipient_id));
        }
    }
    const expectedEvents = [
        ...unreadMessages.map((row) => `message:${row.id}`),
        ...data.introductions.filter((row) => row.status === "accepted").map((row) => `response:${row.id}`),
        ...data.introductions.filter((row) => row.recipient_id === accountId && row.status === "pending").map((row) => `introduction:${row.id}`),
    ];
    assert.deepEqual(seenEvents.sort(), expectedEvents.sort());
    assert.equal(data.alerts.filter((row) => row.read_at !== null).length, 4);
});

test("three saves refer to available public fixture listings without conflicting preferences", () => {
    assert.equal(data.preferences.length, 3);
    unique(data.preferences.map((row) => `${row.user_id}:${row.listing_id}`));
    for (const row of data.preferences) {
        keys(row, "user_id listing_id kind");
        assert.equal(row.user_id, accountId);
        assert.equal(row.kind, "save");
        const listing = byId(data.listings, row.listing_id);
        assert.ok(listing.approved && !listing.hidden && listing.availability !== "unavailable");
        assert.notEqual(listing.owner_id, accountId);
        assert.ok(listing.kind !== "beat" || listing.cleared);
        assert.equal(data.introductions.some((intro) => intro.listing_id === listing.id), false);
    }
});

test("all timestamps and calendar dates derive only from the supplied instant", () => {
    checkDates(data);
    const delta = 17 * day + 13 * 60 * minute;
    const later = buildDemoData({ ...options, now: instant + delta });
    checkDates(later, instant + delta);
    function shifted(before, after) {
        if (Array.isArray(before)) return before.forEach((row, index) => shifted(row, after[index]));
        if (!before || typeof before !== "object") return;
        for (const [key, value] of Object.entries(before)) {
            if (key.endsWith("_at") && value !== null)
                assert.equal(Date.parse(after[key]) - Date.parse(value), delta);
            else if (key === "date")
                assert.equal(after[key], new Date(instant + delta + 14 * day).toISOString().slice(0, 10));
            else if (value && typeof value === "object") shifted(value, after[key]);
            else assert.deepEqual(after[key], value);
        }
    }
    shifted(data, later);
});

test("same inputs reproduce every row and fresh builds preserve independent row edits", () => {
    assert.deepEqual(buildDemoData(options), data);
    const suppliedDate = new Date(now);
    assert.deepEqual(buildDemoData({ ...options, now: suppliedDate }), data);
    assert.equal(suppliedDate.toISOString(), now);
    assert.deepEqual(buildDemoData({ ...options, now: instant }), data);
    const changed = buildDemoData(options);
    changed.listings[0].title = "Edited title";
    changed.introductions[0].request_payload.scope = "Edited scope";
    changed.messages[0].body = "Edited message";
    changed.alerts[0].read_at = now;
    changed.preferences[0].kind = "dismiss";
    assert.deepEqual(buildDemoData(options), data);
});

test("another anchor shares only directory fixtures, never private row IDs or request keys", () => {
    const otherAccountId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const other = buildDemoData({ ...options, accountId: otherAccountId, displayName: "Other Guest" });
    assert.strictEqual(other.users, demoUsers);
    assert.deepEqual(other.listings, data.listings);
    const originalIds = new Set(privateIds(data));
    for (const id of privateIds(other)) {
        assert.match(id, uuid);
        assert.equal(originalIds.has(id), false);
    }
    const firstEvents = new Set(data.alerts.map((row) => row.event_key));
    other.alerts.forEach((row) => assert.equal(firstEvents.has(row.event_key), false));
    assert.equal(JSON.stringify(other).includes(accountId), false);
    assert.ok(other.threads.every((row) => [row.user_low, row.user_high].includes(otherAccountId)));
    assert.ok(other.preferences.every((row) => row.user_id === otherAccountId));
});

test("an existing anchor brief can replace the hidden fixture without changing other private IDs", () => {
    const anchorListingId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const overridden = buildDemoData({ ...options, anchorListingId });
    assert.equal(overridden.anchorListing.id, anchorListingId);
    assert.equal(overridden.anchorListing.hidden, true);
    assert.deepEqual(overridden.listings, data.listings);
    assert.deepEqual(privateIds(overridden).slice(1), privateIds(data).slice(1));
    for (const intro of overridden.introductions) {
        if (intro.recipient_id === accountId) {
            assert.equal(intro.listing_id, anchorListingId);
            assert.equal(intro.request_payload.listingId, anchorListingId);
            assert.equal(intro.listing_title, data.anchorListing.title);
        } else assert.deepEqual(intro, byId(data.introductions, intro.id));
    }
});

test("missing or invalid explicit inputs fail rather than using ambient account or clock values", () => {
    for (const invalid of [undefined, null, "", "not an instant", NaN, new Date(NaN)])
        assert.throws(() => buildDemoData({ ...options, now: invalid }), /now/);
    for (const field of ["accountId", "anchorListingId"])
        for (const invalid of [null, "", "not-a-uuid", `${accountId}\n`])
            assert.throws(() => buildDemoData({ ...options, [field]: invalid }), /UUID/);
    for (const invalid of [undefined, null, "", "  "])
        assert.throws(() => buildDemoData({ ...options, displayName: invalid }), /displayName/);
});
