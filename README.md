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

The sample artist profiles, sample projects and catalog music metadata are demo data. The audio files are original synthesized instrumentals. Private review projects on `/projects` are separate, persisted records. Music DNA is available at `/music-dna`. Connect and Content Studio remain upcoming tools. Authentication, private cloud uploads and review workspaces require the backend setup below.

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

Use the waveform to select a passage. Search locally with Romanian or English phrases such as *voce gravă, flow rapid, ca RAVA* or *more space, 140 BPM*. The chips and search summary show which preferences the local parser recognized. A named reference uses audio from matching artist prefixes in the filenames. Open **How this scored** for each weighted contribution. **More like this** uses the chosen track as a new sound reference and **Hide** excludes it. These choices are scoped to this song and tab. **Reset preferences** clears both. Search requests in the assistant run locally and link to the matching recording. The three modes select distinct recordings in order. Scores describe musical fit. They do not predict an artist’s interest in collaborating.

The analyzer estimates tempo, key, K-weighted gated loudness, fourfold interpolated true peak and stereo correlation. Vocal pitch is a median across periodic frames. Attack density counts changes in amplitude, which can include breaths and production effects. **Compare mixes** plays short excerpts and attenuates the louder mix according to integrated loudness. Check final masters with calibrated meters.

### Optional AI

Set `GEMINI_API_KEY` server-side and restart the local server. `DNA_MODEL` overrides the model name. The audio button asks before sending the selected song as a full mono recording, up to 440 seconds. The separate chat checkbox shares the question, recent turns and selected recording’s measurements and available AI interpretation. Local matching never needs a cloud request. To enable hosted inference, set `DNA_CLOUD_ENABLED=true` and configure authentication, the correct origin and provider spending limits. The in-memory throttle resets on restart and applies per process.

## Cloud database setup

The database tooling uses Prisma 7. Configure the Supabase URL and publishable key, plus `DIRECT_URL` for migrations, in the root `.env` file. The optional server-side Prisma client also needs `DATABASE_URL`. Never commit credentials.

```sh
npm run db:push
npm run db:status
```

The initial migration creates `hub_profiles`, the `hub_audio` view, the private `hub-audio` bucket and owner-only policies. Missing application tables or views produce a setup error, not an empty library.

If the initial deployment reports `P3005` because this Hackstage schema already contains manually created tables, review the migration before reconciling it. The initial SQL is re-runnable; execute it first, and mark it applied only after execution succeeds:

```sh
npm exec -- prisma db execute --file prisma/migrations/20261212000000_initial_hub/migration.sql
npm exec -- prisma migrate resolve --applied 20261212000000_initial_hub
npm run db:status
```

Do not use this recovery procedure for an unrelated database, mark missing objects as installed, or reset a database to resolve this error.

## Private mix review

Apply the additive review migration with `npm run db:push` after reviewing the SQL. It creates seven review tables, member-scoped row-level policies, and transactional RPCs. Review data is deliberately SQL-managed; do not use `prisma db push` to reconcile it with the smaller Prisma model.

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
- The existing Prisma configuration still requires `DIRECT_URL` when generating the client, including during installation/build. This review feature does not change that bootstrap requirement.

### Database tests and rollback

`npm test` runs offline domain, playback-transition, real-route/mock-transport and Supabase helper tests. The separate [`tests/review-rls.sql`](tests/review-rls.sql) fixture must be run with `psql -X -v ON_ERROR_STOP=1 -f tests/review-rls.sql` **only against a disposable local Supabase/test database**, after applying both migrations. It inserts synthetic Auth/Storage metadata inside a transaction and rolls everything back. It checks owner/editor/reviewer/listener/outsider/anonymous access, immutable history, version retries/conflicts, timed notes, approvals, split consent and revocation. It does not upload actual audio or test Storage HTTP/signing. A local PostgreSQL run with minimal Auth/Storage stand-ins passed 172 assertions; the fixture is not automatically run by `npm test`. Production HTTP smoke checks with dummy cloud configuration also verified the projects routes, invalid-ID 404, signed-out media 404, missing-session 401, and cross-origin POST rejection. These checks do not replace the hosted two-account browser demo.

For a production backout, roll back the application first and leave the additive review tables/history in place. Existing owner-only audio routes and the demo catalog remain independent. Do not reset the database, drop shared data, edit an applied migration, or mark it unapplied merely to back out the UI. Export/back up review history and prepare a separately reviewed dependency-ordered removal migration if destructive cleanup is ever required.

## Checks

```sh
npm test
npm run lint
npm run build
npm start
```

The test suite checks catalog files, playback order, repeat, shuffle, search, playlist changes, preview persistence, review request validation, waveform peaks, A/B transitions, split rules, and the review API/media authorization boundary using mocked upstream services. `npm run build -- --webpack` is also available when the default Turbopack build cannot bind its CSS worker port in a restricted environment. The Inter typeface is distributed under the license in [public/inter-LICENSE.txt](public/inter-LICENSE.txt).
