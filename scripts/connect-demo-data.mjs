import { createHash } from "node:crypto";

export const DEMO_SEED = "hackstage-connect-demo-v1";

export function demoId(key) {
    const bytes = createHash("sha256").update(`${DEMO_SEED}:${key}`).digest();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = bytes.subarray(0, 16).toString("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const people = [
    [
        "mira-vale",
        "Mira Vale",
        ["Artist", "Songwriter"],
        "Soul",
        "Bucharest",
        "Romanian",
        120,
        "Warm alto vocals and layered harmonies",
    ],
    [
        "theo-moss",
        "Theo Moss",
        ["Producer"],
        "Hip-hop",
        "London",
        "English",
        180,
        "Unhurried drums and warm keyboard arrangements",
    ],
    [
        "lina-ember",
        "Lina Ember",
        ["Artist", "Songwriter"],
        "R&B",
        "Paris",
        "Spanish",
        null,
        "Melodic toplines and conversational hooks",
    ],
    [
        "orin-reed",
        "Orin Reed",
        ["Sound engineer"],
        "Electronic",
        "Berlin",
        "English",
        160,
        "Detailed mixes with space for the lead vocal",
    ],
    [
        "ada-flint",
        "Ada Flint",
        ["Producer", "Sound engineer"],
        "Indie pop",
        "Amsterdam",
        "English",
        320,
        "Piano led production and thoughtful arrangements",
    ],
    [
        "nico-solis",
        "Nico Solis",
        ["DJ", "Producer"],
        "Afrobeat",
        "London",
        "Spanish",
        150,
        "Dancefloor percussion and patient grooves",
    ],
    [
        "ines-bell",
        "Ines Bell",
        ["Artist", "Songwriter"],
        "Indie pop",
        "Paris",
        "English",
        null,
        "Intimate melodies and close vocal doubles",
    ],
    [
        "kai-harbor",
        "Kai Harbor",
        ["Producer"],
        "Electronic",
        "Berlin",
        "English",
        210,
        "Playful synth patterns and restrained low end",
    ],
    [
        "esme-lark",
        "Esme Lark",
        ["Sound engineer"],
        "Soul",
        "Amsterdam",
        "English",
        70,
        "Balanced masters that retain musical dynamics",
    ],
    [
        "noa-sterling",
        "Noa Sterling",
        ["Songwriter", "Artist"],
        "R&B",
        "Bucharest",
        "Romanian",
        95,
        "Story driven choruses and gentle harmonies",
    ],
    [
        "leon-pike",
        "Leon Pike",
        ["Producer"],
        "Hip-hop",
        "London",
        "English",
        null,
        "Sparse rhythm beds and collaborative writing",
    ],
    [
        "sora-bloom",
        "Sora Bloom",
        ["Artist", "Producer"],
        "Afrobeat",
        "Paris",
        "Spanish",
        140,
        "Bright percussion and call and response melodies",
    ],
];

export const demoUsers = people.map(
    ([key, name, roles, genre, , , , craft], index) => ({
        id: demoId(`user:${key}`),
        key,
        email: `${key.replaceAll("-", ".")}@demo.hackstage.invalid`,
        name,
        roles,
        genre,
        bio: `Fictional demo profile. ${craft}. Open to professional introductions for this demo.`,
        daysAgo: 60 - index,
    }),
);

const topline =
    "Original fictional demo lyric, cleared for this demo — We leave a little light beside the door, a quiet place to find our way once more";
const beat =
    "Original fictional demo beat, cleared for this demo — A relaxed kick and brushed snare support warm keys, with an open eight bar space for a hook";
const chords =
    "Original fictional demo production sketch, cleared for this demo — Soft piano chords rise into a brighter chorus while the bass holds a steady pulse";

const conversations = [
    {
        peer: "theo-moss",
        kind: "person",
        daysAgo: 6,
        budget: 180,
        scope: "Explore a relaxed beat arrangement with room for a vocal hook.",
        lastMinutes: 6,
        unread: 2,
        lines: [
            "[Demo conversation] Thanks for connecting, Theo. Could we explore a warm beat with space for a hook?",
            "Absolutely. Here is my cleared demo beat description so we can agree on the direction.",
            "The open hook section feels right. Could the first verse stay fairly sparse?",
            "Yes, I would hold the extra percussion until the second verse.",
            "That works. Let us agree the arrangement before planning any stem handoff.",
            "I can outline a short intro and two verse lengths for our next check in.",
            "Great, a restrained intro would leave the singer room to enter.",
            "Agreed. Would a four bar intro suit the topline you have in mind?",
        ],
    },
    {
        peer: "lina-ember",
        kind: "person",
        daysAgo: 4,
        budget: null,
        scope: "Shape an original topline and agree on a comfortable vocal range.",
        lastMinutes: 24,
        unread: 2,
        lines: [
            "[Demo conversation] Hi Lina, I would love to shape a gentle topline around a simple chorus.",
            "That sounds lovely. Do you hear the chorus as intimate or more expansive?",
            "Intimate at first, with a little lift on the last line.",
            "Here is a cleared original demo lyric to discuss. We can reshape the phrasing together.",
            "I like the image of leaving a light on. Could we keep the melody within a comfortable middle range?",
            "Of course. A small rise on the final phrase should give it enough lift.",
            "Perfect. We can settle the key before discussing a recording session.",
            "Would you prefer a single lead melody or a gentle harmony answer in the chorus?",
        ],
    },
    {
        peer: "orin-reed",
        kind: "service",
        daysAgo: 3,
        budget: 180,
        scope: "Discuss a vocal focused mix and a clear revision process.",
        lastMinutes: 65,
        unread: 1,
        lines: [
            "[Demo conversation] Hi Orin, I am looking for a mix that keeps the lead vocal close and clear.",
            "Happy to discuss it. Is the main concern vocal space or the balance of the low end?",
            "Mostly vocal space. I would like the quieter phrases to stay natural.",
            "I would start with gentle level rides and keep the ambience behind the words.",
            "That approach sounds good. Could we plan one focused revision round?",
            "Yes, one consolidated round is included in the proposed scope.",
            "Thanks. We can confirm the arrangement before preparing any stems later.",
            "Sounds good. Shall we agree on the lead vocal balance as our first review priority?",
        ],
    },
    {
        peer: "mira-vale",
        kind: "service",
        daysAgo: 2,
        budget: 120,
        scope: "Plan a warm vocal collaboration with a restrained harmony arrangement.",
        lastMinutes: 120,
        unread: 1,
        lines: [
            "[Demo conversation] Hi Mira, your warm vocal approach could be a lovely fit for this collaboration.",
            "Thank you. Would you like a single lead or a more layered chorus?",
            "A single lead in the verse, with two soft harmonies in the chorus.",
            "That gives the chorus room to grow without becoming too dense.",
            "Exactly. Let us keep the first chorus especially restrained.",
            "I can suggest a lower harmony there and save the upper part for later.",
            "Lovely. We can agree the key and session timing before any recording.",
            "Would a short planning call next week help us settle the vocal range?",
        ],
    },
];

const minute = 60_000;
const day = 1_440 * minute;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Data only: the caller owns authorization, the transaction, and conflict-do-nothing inserts.
export function buildDemoData({
    accountId,
    displayName,
    now,
    anchorListingId = demoId(`anchor:${accountId}:brief`),
}) {
    const instant =
        now instanceof Date
            ? now.getTime()
            : typeof now === "string" || typeof now === "number"
              ? new Date(now).getTime()
              : NaN;
    if (!uuid.test(accountId) || !uuid.test(anchorListingId))
        throw new TypeError(
            "accountId and anchorListingId must be canonical UUIDs",
        );
    if (typeof displayName !== "string" || !displayName.trim())
        throw new TypeError("displayName is required");
    if (!Number.isFinite(instant))
        throw new TypeError("now must be an explicit valid instant");

    const at = (offset) => new Date(instant + offset).toISOString();
    const privateId = (label) => demoId(`anchor:${accountId}:${label}`);
    const user = (key) => demoUsers.find((person) => person.key === key);
    const anchorName = `[Demo] ${displayName}`;
    const listings = people.map(
        (
            [key, name, roles, genre, location, language, rate, craft],
            index,
        ) => ({
            id: demoId(`listing:${key}:person`),
            owner_id: user(key).id,
            kind: "person",
            title: `[Demo] ${name} — ${roles[0]}`,
            description: `Fictional demo profile. ${craft}. Opted in to professional introductions for this demo.`,
            role: roles[0],
            genre,
            language,
            location,
            service_type: "Collaboration",
            rate,
            availability:
                index === 9
                    ? "unavailable"
                    : index % 3 === 2
                      ? "limited"
                      : "available",
            approved: true,
            hidden: false,
            cleared: key === "lina-ember",
            excerpt: key === "lina-ember" ? topline : null,
            created_at: at(-(35 - index) * day),
        }),
    );
    const listing = (key, kind) =>
        listings.find(
            (row) => row.owner_id === user(key).id && row.kind === kind,
        );
    const addListing = (
        key,
        kind,
        title,
        description,
        role,
        serviceType,
        rate,
        excerpt = null,
    ) => {
        const person = listing(key, "person");
        listings.push({
            ...person,
            id: demoId(`listing:${key}:${kind}`),
            kind,
            title: `[Demo] ${title}`,
            description: `Fictional demo ${kind}. ${description}`,
            role,
            service_type: serviceType,
            rate,
            availability: "available",
            cleared: excerpt !== null,
            excerpt,
            created_at: at(-20 * day),
        });
    };
    addListing(
        "theo-moss",
        "beat",
        "Night tram groove",
        "Original fixture composition, rights cleared for this demo; no audio attached.",
        "Producer",
        "Beat licensing",
        85,
        beat,
    );
    addListing(
        "kai-harbor",
        "beat",
        "Glass garden pulse",
        "Original fixture composition, rights cleared for this demo; no audio attached.",
        "Producer",
        "Beat licensing",
        null,
        "Original fictional demo beat, cleared for this demo — A round synth bass moves beneath light shakers and a bright repeating keyboard figure",
    );
    addListing(
        "sora-bloom",
        "beat",
        "Sunrise courtyard",
        "Original fixture composition, rights cleared for this demo; no audio attached.",
        "Producer",
        "Beat licensing",
        140,
        "Original fictional demo beat, cleared for this demo — Interlocking hand percussion supports a bright bass melody with space for a call and response chorus",
    );
    addListing(
        "ada-flint",
        "brief",
        "Mix an intimate indie single",
        "Opted in to introductions from mixing engineers for a fictional vocal led single.",
        "Sound engineer",
        "Mixing",
        240,
    );
    addListing(
        "nico-solis",
        "brief",
        "Write an Afrobeat bass part",
        "Opted in to musician introductions for a fictional rhythm section collaboration.",
        "Artist",
        "Session performance",
        150,
    );
    addListing(
        "leon-pike",
        "brief",
        "Find a laid back hook",
        "Opted in to songwriter introductions for an original fictional hook.",
        "Songwriter",
        "Topline writing",
        null,
    );
    addListing(
        "noa-sterling",
        "brief",
        "Shape a soulful duet",
        "Opted in to singer introductions for a fictional duet writing session.",
        "Artist",
        "Vocal collaboration",
        110,
    );
    addListing(
        "orin-reed",
        "service",
        "Vocal focused mixing",
        "Mixing consultation and one focused revision round for this demo.",
        "Sound engineer",
        "Mixing",
        180,
    );
    addListing(
        "esme-lark",
        "service",
        "Dynamic mastering",
        "A balanced stereo master consultation for this demo.",
        "Sound engineer",
        "Mastering",
        70,
    );
    addListing(
        "ada-flint",
        "service",
        "Piano led production",
        "Arrangement development; original fixture sketch rights cleared for this demo.",
        "Producer",
        "Production",
        320,
        chords,
    );
    addListing(
        "mira-vale",
        "service",
        "Warm lead vocals",
        "Lead vocal and soft harmony planning for this demo.",
        "Artist",
        "Vocal recording",
        null,
    );

    const anchorListing = {
        id: anchorListingId,
        owner_id: accountId,
        kind: "brief",
        title: "[Demo] Open collaboration brief",
        description:
            "Fictional demo brief for seeded introduction requests. Hidden from discovery.",
        role: "Producer",
        genre: "Electronic",
        language: "English",
        location: "Remote",
        service_type: "Collaboration",
        rate: null,
        availability: "available",
        approved: true,
        hidden: true,
        cleared: false,
        excerpt: null,
        created_at: at(-20 * day),
    };
    const introductions = [];
    const threads = [];
    const messages = [];
    const alerts = [];
    const addIntro = ({
        peer,
        kind = "person",
        daysAgo,
        budget = null,
        scope,
        status,
        incoming = false,
    }) => {
        const person = user(peer);
        const target = incoming ? anchorListing : listing(peer, kind);
        const id = privateId(`introduction:${peer}:${status}`);
        const requestKey = privateId(`introduction-key:${peer}:${status}`);
        const excerpt =
            incoming && peer === "ada-flint"
                ? listing(peer, "service").excerpt
                : null;
        const fields = {
            listingId: target.id,
            role: incoming ? person.roles[0] : target.role,
            scope: `[Demo scenario] ${scope}`,
            date: at(14 * day).slice(0, 10),
            budget,
            excerpt,
            requestKey,
        };
        const row = {
            id,
            listing_id: target.id,
            sender_id: incoming ? person.id : accountId,
            recipient_id: target.owner_id,
            sender_name: incoming ? person.name : anchorName,
            recipient_name: incoming ? anchorName : person.name,
            listing_title: target.title,
            role: fields.role,
            scope: fields.scope,
            date: fields.date,
            budget,
            excerpt,
            status,
            expires_at: at((7 - daysAgo) * day),
            created_at: at(-daysAgo * day),
            thread_id:
                status === "accepted" ? privateId(`thread:${peer}`) : null,
            request_key: requestKey,
            request_payload: fields,
        };
        introductions.push(row);
        return row;
    };
    const addAlert = (
        event,
        kind,
        title,
        body,
        targetKind,
        targetId,
        createdAt,
        readAt = null,
    ) => {
        alerts.push({
            id: privateId(`alert:${event}`),
            recipient_id: accountId,
            event_key: `demo:connect:v1:${event}`,
            kind,
            title,
            body,
            target_kind: targetKind,
            target_id: targetId,
            created_at: createdAt,
            read_at: readAt,
        });
    };

    for (const scenario of conversations) {
        const intro = addIntro({ ...scenario, status: "accepted" });
        const peerId = user(scenario.peer).id;
        const [user_low, user_high] = [accountId, peerId].sort();
        threads.push({
            id: intro.thread_id,
            user_low,
            user_high,
            updated_at: at(-scenario.lastMinutes * minute),
        });
        const ages = [
            scenario.daysAgo * 1440 - 60,
            scenario.daysAgo * 1440 - 90,
            (scenario.daysAgo - 1) * 1440 + 120,
            (scenario.daysAgo - 1) * 1440 + 90,
            scenario.lastMinutes + 180,
            scenario.lastMinutes + 120,
            scenario.lastMinutes + 60,
            scenario.lastMinutes,
        ];
        scenario.lines.forEach((body, index) => {
            const incoming = index % 2 === 1;
            const unread =
                incoming &&
                (index === 7 || (scenario.unread === 2 && index === 5));
            messages.push({
                id: privateId(`message:${scenario.peer}:${index}`),
                thread_id: intro.thread_id,
                sender_id: incoming ? peerId : accountId,
                body,
                attachment:
                    scenario.peer === "theo-moss" && index === 1
                        ? listing(scenario.peer, "beat").excerpt
                        : scenario.peer === "lina-ember" && index === 3
                          ? listing(scenario.peer, "person").excerpt
                          : null,
                created_at: at(-ages[index] * minute),
                read_at: unread ? null : at((-ages[index] + 5) * minute),
                request_key: privateId(`message-key:${scenario.peer}:${index}`),
            });
        });
        addAlert(
            `response:${intro.id}`,
            "introduction_response",
            "Introduction response",
            "An introduction has a response.",
            "thread",
            intro.thread_id,
            at((-scenario.daysAgo * 1440 + 30) * minute),
            at((-scenario.daysAgo * 1440 + 150) * minute),
        );
    }
    for (const [peer, status, incoming, daysAgo, scope, budget] of [
        [
            "ada-flint",
            "pending",
            true,
            1,
            "Offer piano led production support for an open collaboration.",
            320,
        ],
        [
            "nico-solis",
            "pending",
            true,
            2,
            "Explore a percussion led collaboration and agree on a working rhythm.",
            null,
        ],
        [
            "ines-bell",
            "pending",
            false,
            1,
            "Discuss a gentle indie chorus and a short writing session.",
            130,
        ],
        [
            "kai-harbor",
            "declined",
            false,
            5,
            "Explore a synth arrangement; the proposed timing did not align.",
            210,
        ],
        [
            "esme-lark",
            "cancelled",
            false,
            4,
            "Discuss mastering; the sender paused the fictional release plan.",
            70,
        ],
        [
            "noa-sterling",
            "expired",
            false,
            9,
            "Explore a duet idea; this fictional invitation was not answered in time.",
            null,
        ],
    ]) {
        const intro = addIntro({
            peer,
            status,
            incoming,
            daysAgo,
            scope,
            budget,
        });
        if (incoming)
            addAlert(
                `introduction:${intro.id}`,
                "introduction",
                "New introduction",
                "You received a professional introduction.",
                "request",
                intro.id,
                intro.created_at,
            );
    }
    for (const message of messages) {
        if (message.sender_id !== accountId && message.read_at === null)
            addAlert(
                `message:${message.id}`,
                "message",
                "New message",
                "You received a message.",
                "thread",
                message.thread_id,
                message.created_at,
            );
    }
    const preferences = [
        ["leon-pike", "person"],
        ["sora-bloom", "beat"],
        ["ada-flint", "service"],
    ].map(([key, kind]) => ({
        user_id: accountId,
        listing_id: listing(key, kind).id,
        kind: "save",
    }));
    messages.sort(
        (a, b) =>
            a.created_at.localeCompare(b.created_at) ||
            a.id.localeCompare(b.id),
    );
    alerts.sort(
        (a, b) =>
            a.created_at.localeCompare(b.created_at) ||
            a.id.localeCompare(b.id),
    );
    return {
        users: demoUsers,
        listings,
        anchorListing,
        introductions,
        threads,
        messages,
        alerts,
        preferences,
    };
}
