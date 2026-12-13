# Hackstage Music Hub

A music discovery and collaboration prototype built with Next.js 16, React 19, TypeScript and Tailwind CSS 4. Optional backend features use Supabase Auth/Storage, PostgreSQL and Prisma 7 tooling.

## Features

- **Explore Catalog** (`/explore`) lets you browse demo artists and play full tracks in the shared player.
- **My Library** (`/library`) separates local previews, which last only in the current tab, from private uploads, which only you can access across devices.
- **Projects** (`/projects`) includes read-only sample projects and private review workspaces. Sharing a mix makes a version playable by workspace members.
- **Plugin & Devices** (`/plugin`) lets you pair the Hackstage Studio plugin with a workspace you own and disconnect devices.
- **Music DNA** (`/music-dna`): browser-based tempo, key, loudness and stereo analysis, reference matching, mix comparison and PDF reports.
- **Fan Discovery** (`/discover`): automatically selected hooks, playable recommendations, mood search, saves, challenges and a browser-local Fan Passport.
- **Connect** (`/connect`): opt-in, administrator-approved professional listings, introduction requests, accepted conversations (`/messages`) and in-app alerts (`/alerts`).
- **Accounts:** eight professional/fan roles with personalized home views. Roles never grant access to another user's projects.

## Run locally

Requires **Node.js 24+** and npm.

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). The listening demo needs no API keys or external services. The nine original catalog tracks are synthesized. The separate demo dataset contains actual recordings. Likes, playlists and discovery activity stay in this browser; local audio previews disappear on reload.

## Fan Discovery analysis

The public feed uses Music DNA to compare pulse, spectral balance, rhythmic activity and average level. Saves and completed previews boost similar tracks. Dismissals reduce their rank. A preview start alone has no effect, and repeat listening is capped at two completions per song. Mood and genre filters use editorial tags.

The detector scores 15–30 second windows using sustained energy, repeated spectral patterns, rhythmic activity and nearby section changes. It favors lengths close to eight-beat multiples and refines the start near a transient. The result is a highlight estimate and can differ from a sung chorus. The waveform comes from that excerpt.

`npm run dev` and `npm run build` check the public MP3s and analysis code against `lib/discovery-index.json`. The checked-in index lets unchanged builds run without Python. After adding or replacing public audio, run `npm run dna:discovery` and commit the updated index. Regeneration uses `.venv-dna/bin/python` or `DNA_PYTHON` with NumPy, SoundFile (0.12 or newer) and soxr. Add new public tracks to `lib/music.ts` and their editorial tags to `lib/discovery.ts`. Private recordings, uploads and review mixes stay out of this index.

## Private mix review

`/projects` provides member-only workspaces with numbered mix versions, waveform-timed comments, A/B playback, approvals, master/composition split revisions and individual sign-offs. Requires the backend below. Approvals and sign-offs do not grant publication or licensing rights.

## Optional backend

Use a root `.env` file; never commit credentials:

- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`: account and caller-authorized API access.
- `HACKSTAGE_ORIGIN`: exact app origin, such as `http://localhost:3000`.
- `DIRECT_URL`: administrator database connection for setup; falls back to `DATABASE_URL`.
- `SUPABASE_SECRET_KEY`: **server-only**, required for shared review playback signing. Never prefix it with `NEXT_PUBLIC_`.

**Setup assumes an existing Supabase project and enum-backed `hub_profiles` table matching [the Prisma schema](prisma/schema.prisma). It does not bootstrap an empty database.** Review the prerequisites in the [SQL setup files](prisma/) and run only the needed setups, in order:

```sh
npm run db:auth:setup
npm run db:media:setup
npm run db:review:setup
npm run db:connect:setup
```

Auth/media setup is repeatable; review/Connect setup is **one-time**, not a repair command. Install review before Connect to include review-event alerts. Migration history is not bundled, so `db:push` does not provision this backend. Never use `prisma db push` with the intentionally partial schema.

For prototype signup, enable email/password Auth, turn **Confirm email off**, and allow your origin's `/auth/callback` URL in Supabase. This is not production email verification. Google sign-in needs separate provider setup and `SUPABASE_GOOGLE_ENABLED=true`.

Connect listings require administrator approval. Messages are text-only; accepting an introduction does not grant project access. Email delivery, payments and licensing are not implemented.

## Demo dataset and private uploads

Music DNA loads the repository dataset automatically. In Fan Discovery, choose **Demo dataset** or visit [the dataset feed](http://localhost:3000/discover?dataset=demo). Existing links with `?dataset=local` still work. Saves in this feed last until reload.

**Everything in `dataset/` ships with the prototype.** Only put recordings there that you intend to share with everyone who can reach the app. Each dev start and build generates static audio and two catalogs under `public/__dna/`. Git tracks the source recordings and `dataset/index.json`, which stores DNA, hooks and available vocal measurements keyed by audio content. The generated copies, model files and separated stems stay out of Git.

To add demo recordings, put supported files in the top level of `dataset/` and restart the dev server or rebuild. Unindexed files are analyzed in the browser. Run `npm run dna:index` to precompute MP3, WAV, FLAC and OGG analysis and commit the updated index with the recordings. This needs the Python environment described above. For optional Demucs profiles, install [the full dependencies](scripts/requirements-dna.txt) in `.venv-dna` and run `npm run dna:prepare`. The optional `npm run dna:local` launcher after a build provides live folder refresh and separated stem playback on localhost port 3037.

**User uploads are separate.** With Auth and media storage configured, sign in and choose **Upload** to save a recording to your private My Library (50 MiB maximum). Music DNA opens automatically unless you uncheck that option. Analysis supports 3 seconds to 10 minutes of mono or stereo audio. To analyze audio without saving it, choose **Local files** in Music DNA. Neither path adds files to the repository or Discovery.

Optional Gemini analysis uses server-only `GEMINI_API_KEY` (`DNA_MODEL` overrides the model). Audio/chat data is shared only with explicit consent; provider charges may apply. Hosted use also requires `DNA_CLOUD_ENABLED=true`, authentication and provider spending limits.

### Advanced vocal DNA

Open a song in Music DNA and select **Advanced vocal DNA**. Choose the prepared Demucs vocals, add an isolated lead, or identify an a cappella track. Export stems from the same start and end as the song. A separate ad-lib stem enables a count of vocal bursts per minute. This analysis runs locally on demand.

Check BPM in **Edit** before interpreting triplet runs and timing. If the backing or mix has no clear pulse, enter a known beat time in seconds. Use the playback buttons to check candidate flow switches, triplets and pauses. Pitch stability, periodicity and spectral brightness are acoustic clues. Effects and overlapping voices can change these estimates.

Under **Lyrics & emotion**, paste Romanian lyrics and tap **Mark next line** at each line start and once more at the end. You can also paste timed lyrics like the example below. Parentheses mark ad-libs. The optional count after the vertical bar overrides the spelling estimate with performed lead syllables. The rate includes time until the next timestamp. Rhyme candidates use spelling and repeated phrases count distinct lines.

```text
[00:12.00] Vin pe beat (hei) | 3
[00:13.50] Nu mă opresc | 4
[00:15.00]
```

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

### Voice assistant (optional)

Artists can talk to the plugin: they hold **Talk** and speak into the mic on their vocal track. Speech recognition (Whisper) runs on their computer, and the recording never leaves it. Simple commands such as "more reverb", "turn off the de-esser", "less harsh", "delay on dotted eighth notes" or "undo" work offline. When the plugin is connected, anything else ("make it darker and more intimate, like a late-night ballad") goes to `POST /api/plugin/assistant` as **text** with the current chain. The server asks an AI model for chain changes, checks every change against the plugin's parameter catalog (`lib/studio-params.ts`, generated from the plugin), and returns them with a short reply that the plugin speaks. The plugin validates the changes again before applying them, and the artist can undo any change.

To turn it on:

1. Run the additive setup after `db:plugin:setup`: `npm run db:plugin:assistant:setup`. It adds a usage table (RLS, no grants) and one service-only RPC that checks the device and enforces fair use: 40 requests per hour and 200 per 24 hours per owner, across their devices.
2. Set server-only `ANTHROPIC_API_KEY`. Optional: `ANTHROPIC_MODEL` (default `claude-haiku-5-5`).

Without these, the route answers 503 with a plain message and the plugin keeps working offline. The AI provider receives only the artist's words and chain settings, never device tokens or account details. Tests: `tests/plugin-assistant.test.mjs` (route with mocked Supabase and AI: validation, clamping, limits, provider failures, no credential leaks) and `tests/plugin-assistant-rls.sql` (27 assertions: limits per owner across devices, daily window, cleanup, revoked devices, no browser access).

## Checks

```sh
npm test
npm run lint
npm run build
npm start
```

`npm test` runs offline tests with mocked services, not hosted integration checks. Run SQL authorization fixtures in `tests/` only against a disposable local Supabase-compatible database.
