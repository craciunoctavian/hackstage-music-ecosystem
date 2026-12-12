# Hackstage Music Hub

A Next.js App Router music hub with a shared player and private, versioned mix-review workspaces.

## Run locally

Use Node.js 24 or newer and npm.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). No API keys or external services are required.

## Try it

1. Play the featured track, then open Explore. Playback continues between pages.
2. Search with Command+K or Ctrl+K. Search covers artists, projects and tracks.
3. Open a track’s options to like it or add it to a playlist. Demo likes and playlists stay in this browser.
4. Choose Upload to preview audio privately in the current tab. The browser reads the file using a local object URL. Reloading clears uploaded tracks.

The sample artist profiles, sample projects and catalog music metadata are demo data. The audio files are original synthesized instrumentals. Private review projects on `/projects` are separate, persisted records. Music DNA is available at `/music-dna`. Fan Discovery is available at `/discover` as a browser-local public-catalog prototype. Connect is available at `/connect`, with consent-based introductions and messaging at `/messages` and real event alerts at `/alerts`. Content Studio remains upcoming. Authentication, private cloud uploads and review workspaces require the backend setup below.

## Music DNA

Open `/music-dna` for browser analysis, or choose **Analyze in Music DNA** from a track menu. The browser decodes mono or stereo audio between 3 seconds and 10 minutes, up to 96 MiB. Dropped files and manual corrections live in this tab. The **PDF** button exports the current recording’s report locally.

### Local dataset demo

For the optional desktop launcher, place recordings directly under `dataset/`. Keep that directory outside `public/`. Files starting with `my_song` are songs and files starting with `Instr-` are beats. The rest are references. Change the role, tempo or key using **Edit**.

Use Node 24 or newer. The optional preprocessing commands use a Python virtual environment. Run these once from the project root on macOS or Linux.

```sh
python3 -m venv .venv-dna
.venv-dna/bin/python -m pip install -r scripts/requirements-dna.txt
npm run dna:prepare
npm run build
npm run dna:local
```

Open [the local dataset](http://localhost:3037/music-dna?dataset=local). The server binds to loopback and checks the localhost origin for catalog requests. Keep this launcher private to your computer. The regular Next.js deployment has no catalog or stem endpoints.

- `npm run dna:index` caches measurements from the same analyzer as the browser. It supports WAV, MP3, FLAC and Ogg. Changed files are detected by size and modification time. Use `npm run dna:index -- --force` to rebuild the index.
- `npm run dna:stems` downloads the checksum-verified HTDemucs model on first use and runs inference on CPU. It writes full vocal and backing WAVs for original songs. Each reference gets a profile from its 15-second highest-energy excerpt. Beats are skipped. To separate a whole reference, run `npm run dna:stems -- "exact filename.mp3"`. The two stems share one gain to preserve balance.
- `npm run dna:stems -- --repet` uses repeating patterns for a lighter offline foreground estimate. Center focus in the browser is an additional preview filter. Both can include instruments.
- After adding files, rerun `npm run dna:prepare` and refresh the page. Uncached tracks still get browser analysis. Local measurements, model weights and derived files are under `.music-dna/`, excluded from Git and deployment along with the recordings and Python environment. Removing the source file from the directory hides it from the next catalog scan. Its derived files stay on disk until removed.

### Reading results

Use the waveform to select a passage. Search locally with Romanian or English phrases such as *voce gravă, flow rapid* or *more space, 140 BPM*. The chips and search summary show which preferences the local parser recognized. A named reference uses audio from matching artist prefixes in the filenames. Open **How this scored** for each weighted contribution. **More like this** uses the chosen track as a new sound reference and **Hide** excludes it. These choices are scoped to this song and tab. **Reset preferences** clears both. Search requests in the assistant run locally and link to the matching recording. The three modes select distinct recordings in order. Scores describe musical fit. They do not predict an artist’s interest in collaborating.

The analyzer estimates tempo, key, K-weighted gated loudness, fourfold interpolated true peak and stereo correlation. Vocal pitch is a median across periodic frames. Attack density counts changes in amplitude, which can include breaths and production effects. **Compare mixes** plays short excerpts and attenuates the louder mix according to integrated loudness. Check final masters with calibrated meters.

- Switch the fingerprint between **Energy**, **Bass** and **Flow**. Select a passage by clicking the ring or using the arrow keys. Flow requires a prepared Demucs vocal. **Vocal profile** links to the densest and most spacious active windows. Timbre and active dynamics summarize the analyzed vocal stem.
- **Find a feature** groups prepared references by single-artist filenames such as `Artist - Title.mp3`. Multi-artist tracks remain in **Recordings**. The score combines mean sound fit (70%) with cadence for **Verse**, pitch movement for **Hook**, or register difference for **Contrast** (30%). Without a source vocal, Verse uses attack density and Contrast uses pitch span. These are listening suggestions based on available excerpts. Check the credit and listen before reaching out.
- **Lyrics & emotion** checks pasted text locally against Romanian and English keywords, skips nearby negations, and groups cues by line order. Switching songs clears the draft. Optional audio analysis can provide Romanian paraphrases and timestamped emotional changes based on the performance. Pasted lyrics stay out of the audio request and chat context.
- **Mix notes** links to listening tests for the active passage and full mix. Choose a comparison track to check bass balance and loudness. No settings are applied to the source file.

### Optional AI

Set `GEMINI_API_KEY` server-side and restart the local server. `DNA_MODEL` overrides the model name. The audio button asks before sending the selected song as a full mono recording, up to 440 seconds. The separate chat checkbox shares the question, recent turns and selected recording’s measurements and available AI interpretation. Local matching never needs a cloud request. To enable hosted inference, set `DNA_CLOUD_ENABLED=true` and configure authentication, the correct origin and provider spending limits. The in-memory throttle resets on restart and applies per process.

## Fan Discovery

Open **Fan Discovery** in navigation, or `/discover`. The Music fan home now links here.

- Play a curated 15–30-second hook, swipe the artwork or use the browse arrows, save/share a sound, listen to the full song, and follow its artists. Preview playback uses the existing shared audio element and stops at its hook boundary. Leaving Discovery stops a hook but preserves full-song playback.
- Describe a mood such as “driving alone at night,” choose a scene, or tune your genres. Matching uses curated mood/feature metadata, saves, skips, and artist diversity—not popularity. This is deterministic local matching, **not a trained AI model or automatic audio analysis**.
- Try **Early finds** and community-tagged **Preview room** demos. These public synthetic recordings are not real unreleased exclusives or a gated artist-publication service. Private uploads and review mixes are never candidates.
- **Saved** shares hearts with the existing library. **Fan Passport** records first actual hook starts, follows, self-reported concerts, and removable self-reported support marks, with JSON export. Timestamps are browser-local records, not verified proof or global early-listener ranks. Merchandise, payments, and ticketing are not connected.
- **Challenges** require each candidate preview to actually start before one local choice is locked. **Feedback** displays and exports the latest 1,000 local events, not cross-fan analytics. Completion requires at least 90% measured, unmuted forward progress to the hook endpoint; a seek-to-end does not count. Browser scheduling can affect measurement. Shares/full-song clicks do not prove delivery or a completed full listen.

Discovery records are browser-local, validated on restore, and separated between the guest and each account. They are not synced across devices or sent to an external analytics/AI service; export before clearing browser storage. Server-verified discovery receipts, artist-approved gated media, hosted taste profiles, AI hook extraction, commerce, and consented community analytics remain separate backend work.

## Authentication and roles

Supabase Auth manages email/password credentials, immediate signup sessions, optional Google sign-in, refresh and logout. Passwords are not duplicated in the application database. Prisma 7's `User` model maps to the existing private `hub_profiles` table, linked to `auth.users`. It includes a unique Auth-derived email, display name, enum-backed roles, default home role and timestamps. Profile reads/writes still use the verified caller's JWT and row-level security, not a privileged Prisma connection.

All eight roles are supported: **Artist, Producer, Sound engineer, Songwriter, DJ, Manager, Label and Music fan**. Signup requires a display name and one or more roles. Select a default home view during signup, edit roles from **My profile & roles**, and switch between selected roles on Home. The switch persists in the database and changes only the home view, without overwriting other profile edits or resetting the player.

Each home links to implemented tools: artists upload demos, producers upload beats, engineers review mixes, songwriters upload guide vocals, DJs build sets using browser-local playlists, managers open assigned projects, labels discover sample artists, and fans open the hook-based discovery feed. These are personalized entry points, not a marketplace, roster system, public fan-preview service or new permission tiers. A Manager, Label or Sound engineer role never grants access to somebody else's projects. Existing project owner/editor/reviewer/listener membership remains the authority.

### Prototype database setup

The prototype reads the existing root `.env`; no `.env.example` copy is required. Valid Supabase URL/key settings alone do not install the database permissions, RLS or Auth linkage.

If `hub_profiles` was created directly from the current Prisma `User` model, run:

```sh
npm run db:auth:setup
```

This uses the configured `DIRECT_URL` (or `DATABASE_URL`) and applies the repeatable [`prisma/setup-auth.sql`](prisma/setup-auth.sql). It installs owner-only profile access, the `auth.users` foreign key, validated signup-profile creation, protected email/timestamps and Auth email synchronization. It preserves existing accounts/data and does not require or invent migration history. Existing accounts without a profile complete onboarding after signing in. For this prototype, turn **Confirm email OFF** in Supabase **Authentication → Sign In / Providers → Email**. Successful registration immediately starts a session; there is no inbox-verification step. Signup checks this setting before creating an account, so an accidentally re-enabled requirement produces an actionable setup error instead of sending confirmation emails. This hosted setting cannot be changed with the app’s publishable key or a normal database schema command.

The setup is auth-only: it does not create the separate private-audio bucket/view or review workspace schema. Those features use `db:media:setup` and `db:review:setup` below. Invalid/incompatible existing data causes a rollback with an actionable error, not a reset. Account database errors are shown with **Retry / Sign out**, rather than being mislabeled as missing environment configuration.

### Configure and try authentication

1. Use the existing root `.env` with `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`), `DIRECT_URL` and the exact `HACKSTAGE_ORIGIN`. No Auth server secret is needed for signup or account/profile requests. Never overwrite existing credentials or commit them.
2. In your existing Supabase project, enable email/password authentication and allow `http://localhost:3000/auth/callback` (and your production origin's equivalent). Turn **Confirm email OFF** under **Authentication → Sign In / Providers → Email** for immediate prototype signup. Confirm any previously pending accounts separately in **Authentication → Users**; changing the setting does not reliably activate older accounts. Configure Google separately before setting `SUPABASE_GOOGLE_ENABLED=true`.
3. For the current Prisma-created prototype table, run `npm run db:auth:setup` as above. For a legacy Hub database, review its original migration history separately; the explicit setup validates the current Prisma-shaped table and does not convert old text-array role columns or reset data.
4. Choose **Sign in → Create an account**, select **Producer** and **DJ**, choose a home view, and start using the app immediately—no email verification. Switch home views, reload, edit the profile, and sign out. OAuth accounts without onboarding metadata are prompted to create a profile after returning.
5. In a separate browser profile, sign in as a second account. Confirm the first account's profile, private library and review workspaces do not appear. Changing professional roles must not unlock its projects.

The Auth setup derives email/timestamps from Auth, synchronizes later Auth email changes, validates the default role against selected roles, and leaves review/Storage policies unchanged. Trigger-created signup profiles use only validated onboarding metadata; arbitrary Auth metadata is never a project or staff permission. Handle/public-profile setup, password recovery and the other identity backlog in the handoff are not included in this simple auth flow.

`npm test` includes offline auth-route and role tests. Run `psql -X -v ON_ERROR_STOP=1 -f tests/auth-rls.sql` **only on a disposable local Supabase/test database** after `prisma/setup-auth.sql`. Its assertions cover onboarding, invalid metadata, protected Auth identity, per-user RLS, selected roles and project isolation; all fixture changes roll back. Hosted instant signup, OAuth and the two-account browser flow still need verification with your Auth configuration. Without email confirmation, an address is not proof of ownership; keep this policy scoped to the prototype.

## Cloud database setup

The database tooling uses Prisma 7. Configure the Supabase URL and publishable key, plus `DIRECT_URL` for administrator setup, in the root `.env` file. The optional server-side Prisma client also needs `DATABASE_URL`. Client generation and builds do not require database credentials; database commands prefer `DIRECT_URL` and fall back to `DATABASE_URL`. Never commit credentials.

### Current profile-only prototype

A working account does not install the private library or review workspace. If the logs show `PGRST205` for `hub_audio` and `/api/review` returns 503, use the explicit setups against the **same dedicated Supabase project**, with the current enum-backed `hub_profiles` table already in place:

```sh
bun run db:media:setup
bun run db:review:setup
bun dev
```

The equivalent `npm run` commands also work. These commands execute [`prisma/setup-media.sql`](prisma/setup-media.sql) and [`prisma/setup-review.sql`](prisma/setup-review.sql), not Prisma schema synchronization.

- **Media setup is repeatable:** creates a missing private bucket and owner-filtered `security_invoker` library view, and reinstalls only the two named owner-only Storage policies. It preserves stored audio and existing private-bucket settings. Conflicting objects or unrelated client-applicable Storage policies cause a complete rollback for administrator review.
- **Review setup is one-time and additive:** creates the seven missing review tables, hardened functions, and member-scoped RLS. It refuses any existing/partial review objects; do not rerun it over a working review deployment or delete data to make it pass.
- Both scripts validate prerequisites, bound lock waits, notify PostgREST to reload its schema on commit, and leave Auth/profile data and Prisma migration history untouched. Use `db:auth:setup` separately only for the account setup described above.

The original migration directory was removed in the auth revision. `db:push` still means `prisma migrate deploy`; without the original files it cannot create these objects. For a deployment with migration history, recover and reconcile the original applied files/checksums deliberately instead of replaying setup. Never restore the old `text[]` profile baseline over the current `HubRole` model, mark missing objects as installed, use `prisma db push` with the intentionally partial schema, or reset an existing database.

## Private mix review

For the current profile-only prototype, run `npm run db:media:setup`, then the one-time `npm run db:review:setup` after reviewing the SQL. On an existing migrated deployment, reconcile its original migrations instead. Review setup creates seven review tables, member-scoped row-level policies, and transactional RPCs. Review data is deliberately SQL-managed; do not use `prisma db push` to reconcile it with the smaller Prisma model.

Review playback also needs **server-only `SUPABASE_SECRET_KEY`** (`sb_secret_…`), or a legacy `SUPABASE_SERVICE_ROLE_KEY` JWT, in the server environment. Restart/redeploy after configuring it. Never prefix this key with `NEXT_PUBLIC_`, send it to the browser, or commit it. Normal authentication and database requests still use the publishable key and the signed-in user's JWT. Only exact-object media signing uses the server key, after caller-authorized RPC checks.

This boundary is intentional: collaborators receive no direct Storage SELECT policy. Granting that policy would also let them sign arbitrary-duration links or copy a shared source into their own folder. The web route issues 60-second playback links instead; old links can remain usable until expiry, and already received audio cannot be recalled. The shared player rechecks project access every 10 seconds and on window focus, including after navigating away from the workspace, and stops/clears review tracks if access fails. Background browser timer throttling can delay that client check. This is not immediate-cutoff proxy streaming or copy prevention.

### Try the review flow

1. Sign in as A, open **Projects**, and create a private review project.
2. Import one of A's private uploads or upload a new mix. A successful delivery verifies the Storage metadata and creates an immutable numbered version; retries reuse a request key. Local blob previews cannot be delivered.
3. Grant B's existing **verified account** reviewer access using its complete email address. This is an explicit owner grant, not a token-based invitation/acceptance flow. Use separate browser profiles for A and B.
4. As B, click the actual decoded waveform or enter an exact time/range, then add a note at **53 seconds** on v1. Reply, jump to the note, and resolve/reopen it. A listener cannot comment; a reviewer cannot deliver or approve a mix.
5. As A, change B to editor. B can upload v2 with a change summary. Use **A/B comparison** to switch while retaining position, volume and paused/playing state; the position clamps to the target duration. v1's note stays on v1 even if v2 is shorter.
6. As A, approve v2 or request changes. Approval records actor/version/time and is separate from the latest draft. New deliveries do not silently replace the approved mix; concurrent stale decisions return a conflict.
7. Propose **master** and **composition** splits separately. Each sheet must total **100.00% = 10,000 integer basis points**, with unique named member accounts. Every party accepts only their own share in that exact revision. A new revision retains old history and starts with no sign-offs. Export the agreement/decision audit as JSON when needed.
8. Remove B. New workspace/media/comment requests must fail; B's player and workspace clear when the app detects revocation. A's public/demo player remains available.

Mix approval and split sign-offs do **not** authorize publication, licensing, downloads, stems, voice synthesis, or analysis. Shared access covers linked mix versions only; unrelated private uploads remain private.

### Current review limits

- Notes support points/ranges, one-level threaded replies and resolution. Attachments and mention notifications are not implemented.
- Credits are named project-member contributions on master/composition sheets. External/non-member signatories, supporting-document uploads and legal e-signature integration are not implemented.
- Versions finalize over existing Storage objects and validated stored size/type/duration metadata. There is no server-side audio decoder/checksum pipeline, general-purpose asset/stem catalog, or restore-old-version action yet.
- The waveform uses real Web Audio decoding, with bounded downloads and a memory-budget fallback to the exact-time controls. Browser format/CORS failures do not fabricate peaks. No second playback element is introduced.
- There is no public release, fan preview or licensing action in this workspace. Hosted auth/Storage configuration and the two-browser-profile acceptance demo still require verification against your deployment.
- Prisma client generation/builds work without database credentials. Migration commands still need a configured connection and the original baseline history.

### Database tests and rollback

`npm test` runs offline domain, playback-transition, real-route/mock-transport and Supabase helper tests. The separate [`tests/review-rls.sql`](tests/review-rls.sql) fixture must be run with `psql -X -v ON_ERROR_STOP=1 -f tests/review-rls.sql` **only against a disposable local Supabase/test database**, after applying the original Hub/review migrations and the user-role upgrade. It inserts synthetic Auth/Storage metadata inside a transaction and rolls everything back. It checks owner/editor/reviewer/listener/outsider/anonymous access, immutable history, version retries/conflicts, timed notes, approvals, split consent and revocation. It does not upload actual audio or test Storage HTTP/signing. A local PostgreSQL run with minimal Auth/Storage stand-ins passed 172 assertions; the fixture is not automatically run by `npm test`. Production HTTP smoke checks with dummy cloud configuration also verified the projects routes, invalid-ID 404, signed-out media 404, missing-session 401, and cross-origin POST rejection. These checks do not replace the hosted two-account browser demo.

For a production backout, roll back the application first and leave the additive review tables/history in place. Existing owner-only audio routes and the demo catalog remain independent. Do not reset the database, drop shared data, edit an applied migration, or mark it unapplied merely to back out the UI. Export/back up review history and prepare a separately reviewed dependency-ordered removal migration if destructive cleanup is ever required.

## Connect, messages and alerts

- **`/connect`** is an opt-in professional directory with People, Beats, Briefs and Services. Search by role, genre, working language, location, maximum budget/rate, availability and service type. Rates and budgets currently use **USD**; rate units and scope should be agreed in the introduction. Saved-only results, dismiss/restore, block/unblock, removable filters and empty states are supported. Each card explains its published facts and missing information. Missing fields never satisfy a selected constraint, and no similarity percentage is invented.
- Signed-out visitors see **fictional demo listings**, clearly separated from live accounts. Demo save/dismiss/block choices last only for that mounted visit. Signing in switches to real approved listings; it does not merge sample people into the live directory or fabricate messages.
- **Create a listing** submits or edits one listing of each type per account. This is a deliberate opt-in; new submissions and every edit reset approval. Only a trusted database administrator can approve a specific listing after review. Hidden listings remain undiscoverable. Cleared beats require the publisher’s rights affirmation; this is not a licensing contract or automated rights verification. Engineers can filter opted-in briefs by role/service type; producers can publish cleared-beat descriptions to find vocalists. Listings and attachments are **text-only**, not audio publishing.
- **`/messages`** separates incoming/outgoing introduction requests from accepted threads. Requests carry role, scope, date, optional budget and an optional approved excerpt. The sender can cancel; the recipient can accept or decline; requests expire after seven days. Acceptance opens a direct thread but **never grants project access**. Use the existing, separate project membership workflow for collaboration access.
- Threads support replies, unread counts, server-confirmed delivery/read state, stable retry keys, mute, block and persisted reports. Attachments are limited to short, rights-cleared text from the sender’s currently approved, visible listings. There are no file uploads, private-project locators or arbitrary attachment URLs. Membership and blocks are checked on every fetch and write. Visible pages poll every 10 seconds and on focus; there is no unauthorised realtime subscription. Previously received content cannot be recalled; background scheduling can delay the next check.
- **`/alerts`** and the header bell replace sample project notifications with real deduplicated events and read state. Introduction/response/message events are transactional. If review tables exist at setup time, member invitations/role assignments, replies, explicit `@[member-account-UUID]` comment mentions, version deliveries and decisions generate generic alerts. Repeated mentions and reply-plus-mention in the same comment deduplicate per recipient. Notifications never copy private comment text or project names. Opening an alert calls the server to recheck current thread/project access before returning a constrained destination.
- Email opt-in is persisted, **but there is no email transport, queue or email delivery yet**; the UI states this explicitly. The DNA handoff is [`lib/connect-recommendations.ts`](lib/connect-recommendations.ts): supply ordered approved Connect **listing IDs** and factual reasons from a trusted server-side provider. It currently returns no candidates. Visibility/block constraints and user-selected rate, language and availability filters always take precedence. No private recordings are sent to an external provider.

### Connect database setup

Connect uses the existing Supabase account connection and caller JWT, not a privileged Prisma connection. Review [`prisma/setup-connect.sql`](prisma/setup-connect.sql), complete the current Auth/profile setup, then explicitly run against the intended database:

```sh
npm run db:connect:setup
```

This is **one-time additive setup**, not a Prisma migration or repair script. It installs private RLS tables, an authenticated-only `hub_connect` RPC, durable transactional limits and optional review event triggers. Existing or partially installed Connect objects cause refusal; inspect them rather than deleting data or rerunning setup. It changes no Auth, Storage, profile or migration-history objects. Install the review workspace **before** Connect if review-event alerts are wanted. Adding those triggers to an already installed Connect deployment requires a separately reviewed upgrade, not replaying the setup. Approval is intentionally an administrator moderation operation; no client action can approve a listing.

Default durable limits are 10 introductions/day, 30 messages/minute, 10 reports/day, 30 listing submissions/hour and 240 total RPC calls/minute per account. Retries reuse the original request key and do not duplicate accepted introductions or messages. Collections return the newest 300 records, and thread messages are returned chronologically; pagination and moderator/report-management UI remain follow-up work. No payment, licensing, subscription billing or revenue-stream implementation is implied by displayed rates.

### Populate the Connect demo

The configured demo database can be populated with fictional accounts and actual persisted conversations:

```sh
npm run db:connect:demo                 # read-only preview
npm run db:connect:demo -- --apply      # insert, then verify caller-scoped access
```

With exactly one active non-demo profile, that account is used as the inbox owner. Otherwise select it explicitly with `--account-id UUID`. The script uses the existing `DIRECT_URL`/`DATABASE_URL` and requires the trusted database administrator; it does not create a database, apply schema setup, or guess between multiple accounts.

The initial seed adds **12 fictional professionals, 23 approved public listings, 4 conversations with 32 messages, 10 introductions, 12 alerts and 3 saved listings**. Six messages and eight alerts start unread. Introduction examples include incoming/outgoing pending, accepted, declined, cancelled and expired states. A separate hidden demo brief anchors incoming requests without publishing the existing account’s identity; an already-existing brief is reused without modification.

Demo profiles/descriptions and conversation openings are explicitly labeled. Reserved `@demo.hackstage.invalid` addresses, deterministic IDs and the `hackstage-connect-demo-v1` Auth metadata marker distinguish fixtures from real accounts. These users have **no password, Auth login identity or sessions**. The script sends no email, starts no bot/autoreply service and grants no project/Storage access. Existing credentials, profiles, RLS and memberships are unchanged.

All inserts run in one transaction, after collision checks. Reruns insert only missing records; they do not update existing content, introduction states, read receipts or timestamps. Existing blocks and conflicting pending requests are respected. Removing a fixture/save and then rerunning can recreate that missing fixture/save; this is not a demo-reset command. To use a different inbox, pass its account UUID explicitly. Unit tests cover fixture consistency, safe targeting, read-only previews, collision refusal and rollback.

### Connect verification

`npm test` includes directory/validation and real-route/mock-transport tests. For database authorization, run `psql -X -v ON_ERROR_STOP=1 -f tests/connect-rls.sql` **only against a disposable local Supabase-shaped database**, after Auth and Connect setup (review optional). It rolls all fixtures back. The isolated PostgreSQL 17 validation passed 179 assertions with review, including mention deduplication and revoked deep-link access, and 157 without review. Parallel acceptance, pending-pair uniqueness, message limits and block/fetch races were also exercised locally. These are not hosted Supabase HTTP or browser-verification results.

To verify a deployment, use two browser profiles: publish and administratively approve an opt-in listing for B; send A’s introduction; confirm A cannot fetch a thread before acceptance; accept as B; exchange messages and check unread/read state; block, then confirm new fetches and alert deep links fail. Separately confirm that accepting never makes either account a project member. No hosted database setup is performed automatically by the build.

## Hackstage Studio plugin connection

The Hackstage Studio plugin (separate C++ repository) connects to a project. The artist sends a mix with any stems and the vocal-chain presets from their DAW as a new review version. Engineers who are project members listen, then send chain **recommendations** that the artist auditions, applies or declines in the plugin.

### Setup

1. Run the additive database setup **after** Auth, media and review setup, as the trusted database administrator. Review the SQL first.

   ```sh
   npm run db:plugin:setup
   ```

   It creates the private `hub-plugin-uploads` bucket (WAV only, 200 MiB per file), five tables with RLS and no client grants, ten service-only device RPCs and nine account RPCs. It also replaces `hub_review_media`, so playback signs the object in the bucket it actually lives in (the result gains a `bucket` key).
2. Set server-only `SUPABASE_SECRET_KEY` (the same key review playback uses). The plugin routes call device RPCs with it after hashing the device token, and sign exact Storage objects.
3. Optional: set `CRON_SECRET` (16+ characters) and schedule `GET /api/plugin/cleanup` hourly with `Authorization: Bearer $CRON_SECRET` (for example a Vercel Cron job). It deletes files from uploads that were never finished.

### Flow

| Who | What |
|---|---|
| Artist, in the plugin | **Connect to Hackstage** shows a code such as `GLD3-ZFWS` and opens `/plugin?code=…`. |
| Artist, on `/plugin` | Signs in, picks one of the projects they **own**, approves. The plugin receives a 90-day device token scoped to that project. Devices are listed there and can be disconnected at once. |
| Artist, in the plugin | **Send to Hackstage**: exactly one mix WAV, up to 32 stems, up to 16 presets. The server hashes and measures every stored file before it creates the version, atomically, with its stems and presets. |
| Engineer, in the project | Plays the mix and each stem (owner, editor and reviewer; not listener), copies presets, and sends a recommendation: title, note and preset JSON (from the plugin's **Copy JSON**, or started from an uploaded preset). |
| Artist, in the plugin | Sees recommendations, auditions with A/B against their own chain, applies or declines. The engineer sees the status. The owner can also mark it on the web. |

Connecting an engineer to an artist uses the existing tools: they meet through Connect, then the owner adds the engineer to the project as a **reviewer**. Recommending never grants project access.

### Security

- Pairing codes, poll secrets and device tokens are random. Only their SHA-256 hashes are stored. A code lasts 10 minutes and can be approved once, by a verified account, for a project it owns. At most 100 pairings can be pending.
- Device RPCs are executable by `service_role` only. Every call re-checks that the device isn't revoked or expired, that the owner is still verified, and that the owner still owns the project.
- Uploads: one mix + up to 32 stems, 200 MiB per file, 5 unfinished uploads per device, 4 GiB per owner per rolling 24 hours. Signed upload URLs only for server-generated names. A 2-hour transfer window, renewable for 24 hours. Commit is idempotent per request key and rejects stale parents, size, type or checksum mismatches, and objects in the wrong bucket.
- Presets are validated JSON (schema 1, a chain of at most 32 modules, 64 KiB) stored in the database, never in an audio bucket.
- Plugin routes reject browser requests (no CORS); account routes require the same origin and the signed-in account.

### Verification

`npm test` includes `tests/plugin-api.test.mjs` (real routes with mocked Supabase: hashing, signing, tamper and non-WAV rejection, idempotency, permission mapping, credential non-disclosure) and `tests/setup-plugin.test.mjs` (static SQL checks). Run `psql -X -v ON_ERROR_STOP=1 -f tests/plugin-rls.sql` **only against a disposable local Supabase-shaped database** after all four setups. It rolls back. A local PostgreSQL 16 run with Auth/Storage stand-ins passed 184 plugin assertions, with review (172), connect (179) and auth (73) still passing. The plugin repository's end-to-end test drove this app's production build against that database: pair, send, play, recommend, audition, apply, revoke. It passed. Hosted Supabase Storage and a real DAW still need checking on your deployment.

## Checks

```sh
npm test
npm run lint
npm run build
npm start
```

The test suite checks signup/profile validation, secure cookies, PKCE, session refresh/logout, account isolation, role-view persistence, catalog files, playback order, repeat, shuffle, search, playlist changes, preview persistence, review request validation, waveform peaks, A/B transitions, split rules, and the review API/media authorization boundary using mocked upstream services. `npm run build -- --webpack` is also available when the default Turbopack build cannot bind its CSS worker port in a restricted environment. The Inter typeface is distributed under the license in [public/inter-LICENSE.txt](public/inter-LICENSE.txt).
