# Platform handoff implementation audit

Reviewed: 12 December 2026  
Source: _Hackstage Platform Developer Handoff_, 24 pages, dated 12 December 2026  
Repository baseline: `a046fe7` (`main`); worktree clean before the review.

## Implementation follow-up — private review slice

The report below is the **original baseline audit**, not the status after implementation. A subsequent change adds private review projects and memberships, immutable numbered mix deliveries, waveform time/range notes and replies, A/B playback, owner-only version decisions, separate master/composition split revisions and self-only sign-offs, plus JSON agreement export. See [README: Private mix review](README.md#private-mix-review) for setup, testing, limitations and rollback.

The implementation includes migration `20261212010000_review_workspace` and requires a server-only Supabase media-signing key for review playback. New tables/RPCs enforce permissions and preserve history; collaborators do not receive direct Storage SELECT. The shared player checks ongoing access on a timer/focus, but is not an immediate-cutoff streaming proxy.

Validation after this slice: **127 offline tests**, lint, TypeScript and a Webpack production build passed. A disposable PostgreSQL run with synthetic Auth/Storage fixtures passed **172 database assertions**. Hosted migration, real Storage signing/audio, browser acceptance and production deployment remain unverified. Token invitations, note attachments/mention notifications, supporting documents, full asset/catalog finalization and the rest of the handoff remain outside this slice.

## Original verdict (before this implementation)

**The handoff is not fully implemented. The first delivery—private mix review with two accounts—is not yet supported.**

The repository is a listening prototype with optional basic accounts and an owner-only private audio library. Much of this is the baseline already acknowledged on page 2 of the handoff, rather than completion of its proposed delivery plan.

Preserve the shared player and account-isolation safeguards. The largest missing foundation is a durable track/asset/version model, followed by project membership, invitations, authorization, and review tools. P1, P2, and later features are also missing, but the handoff deliberately schedules them after the private collaboration demo.

### How to read this report

- **Implemented:** source exists; this does not establish that hosted configuration or a browser journey works.
- **Partial:** a usable subset exists, but the specified workflow or enforcement is incomplete.
- **Missing:** no corresponding application implementation was found in the checked-in routes, components, data model, migrations, or tests.
- **Unverified:** requires a live service, deployment, or browser acceptance test not performed here.

This was an audit, not a feature implementation. No application code, database, hosted configuration, credentials, or payment settings were changed. This report is the only intentional tracked addition. No hosted services were contacted, and secret values were not inspected or recorded.

## Validation performed

| Check                                                                                          | Result                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`                                                                                     | **Passed: 11 tests.** Seven music/catalog helper tests and four mocked Supabase tests.                                                                                                                  |
| `npm run lint`                                                                                 | **Passed.**                                                                                                                                                                                             |
| `npm run build`                                                                                | **Blocked in this sandbox.** Turbopack failed while binding a port for CSS processing: `Operation not permitted`. This is not evidence of an application compilation error.                             |
| `npm run build -- --webpack`                                                                   | **Passed**, including Prisma generation, TypeScript, static generation, and production route output.                                                                                                    |
| `npm run db:validate`                                                                          | **Passed.** Validates the Prisma model, not deployed SQL policies or hosted schema.                                                                                                                     |
| `env -u DIRECT_URL DOTENV_CONFIG_PATH=.env.example npm run db:generate`                        | **Reproduced setup failure:** `PrismaConfigEnvError: Cannot resolve environment variable: DIRECT_URL`. This intentionally tests the supplied environment template without using the local database URL. |
| Editor diagnostics                                                                             | **0 errors, 10 warnings:** nine client-entry function-prop warnings and one CSS `@theme` warning. No application changes were made to silence them.                                                     |
| Hosted authentication, uploads, RLS, two-account demo, browser playback, production deployment | **Not run / unverified.**                                                                                                                                                                               |

The PDF's historical test counts are not the current checkout's counts. Current tests do not cover the release demo, real database policies, project permissions, integration contracts, or browser-level account isolation.

## Coverage against the handoff

| PDF pages | Area                                         | Status                   | Current implementation / gap                                                                                                                                                                                       |
| --------- | -------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2         | Existing Hub baseline                        | **Mostly implemented**   | Home, Explore, My Library, Projects, Recently Played, demo catalog, search, local likes/playlists, local preview, and one shared player. Browser continuity still needs observation.                               |
| 3         | Delivery steps 01–05 / first demo            | **Not complete**         | Foundation and identity are partial; durable catalog, live project access, and review are missing.                                                                                                                 |
| 4         | Project capability matrix                    | **Missing**              | Current backend is owner-only. No editor/reviewer/listener semantics, named-file grants, membership revocation, or staff authorization.                                                                            |
| 5–8       | Eight role journeys                          | **Role selection only**  | Eight role choices can be saved. No active-role switcher, role-specific home, or complete role workflow.                                                                                                           |
| 9         | Backend setup, identity, privacy, shell      | **Partial**              | Migration, basic email/optional Google authentication, refresh, logout, and a basic private profile exist. Recovery, richer identity, privacy/account lifecycle, and personalized shell are incomplete or missing. |
| 10        | Library, uploads, playback, distribution     | **Partial**              | Local previews and direct private upload exist, as do basic player controls. No finalize operation, durable versions/assets, cloud collections, waveform, or controlled sharing.                                   |
| 11        | Projects and invitations                     | **Missing**              | `/projects` displays static demo cards, not persisted project workspaces.                                                                                                                                          |
| 12        | Mix review and credits                       | **Missing**              | No immutable revisions, timed feedback, A/B review, mix approvals, or split agreements.                                                                                                                            |
| 13        | Connect, messages, alerts                    | **Missing**              | Connect is a placeholder; notifications are sample project updates.                                                                                                                                                |
| 14        | Fan feed and Release Lab                     | **Missing**              | Demo Explore is not an approved-excerpt feed or private listening-test system.                                                                                                                                     |
| 15        | Roster, delegation, labels, Artist OS        | **Missing**              | No team/delegation/scouting workspaces or scoped roster tools.                                                                                                                                                     |
| 16        | Services, orders, payments, licensing, plans | **Missing**              | No marketplace/order/rights/billing implementation. These are later-priority work.                                                                                                                                 |
| 17        | 
| **Missing**              | Explicit coming-soon navigation, without rendering/export/approval workflows.                                                                                                                                      |
| 18        | Creative extensions and voice preview        | **Missing; later scope** | No platform workflows for these tools. Audio models themselves belong to the other developer.                                                                                                                      |
| 19        | Partners, events, footage, moderation        | **Missing; later scope** | No partner workspaces, quest validation, consent-aware footage, or staff moderation queue.                                                                                                                         |
| 20        | Proposed additive database schema            | **Baseline only**        | Basic `hub_profiles`, a Storage-backed `hub_audio` view, and private bucket policies exist. The proposed application entities do not.                                                                              |
| 21        | Platform endpoints                           | **Baseline only**        | Only `POST /api/account`, `GET /auth/callback`, and `GET /api/audio/[file]` exist. Equivalent endpoints/workflows for the proposed new resources were not found.                                                   |
| 22        | Music DNA platform contract                  | **Missing**              | No jobs, consent, result callback, version-scoped display, or contract fixture.                                                                                                                                    |
| 23        | Plugin platform contract                     | **Implemented (local)**  | prisma/setup-plugin.sql: pairing, scoped devices, bundle upload intents (mix, stems, presets), atomic completion, recommendations; tests/plugin-rls.sql and tests/plugin-api.test.mjs. Hosted verification pending. |
| 24        | Release demo and deployment                  | **Not accepted**         | Local checks partly pass, but the private review workflow cannot be completed. Hosted and production access checks remain unverified.                                                                              |

## P0 / first-delivery blockers

### 1. Fresh setup is inconsistent

**Confirmed failure, not just a documentation concern.**

- [`package.json:9`](package.json#L9) runs `prisma generate` in `postinstall`; the production build also runs it.
- [`prisma.config.ts:10`](prisma.config.ts#L10) requires `env("DIRECT_URL")` as soon as Prisma loads its configuration.
- `.env.example` contains only the four Supabase/origin variables; it does not include `DIRECT_URL`.
- The template-only generation command above fails before generating the client. A fresh install that runs this postinstall without an independently supplied `DIRECT_URL` therefore has the same blocker.
- [`README.md:5–14`](README.md#L5-L14) advertises `npm ci` and a no-service local demo. Its later backend section mentions `DIRECT_URL`, but that does not resolve the earlier installation dependency.
- The PDF references `supabase/schema.sql`, which is absent. The actual equivalent baseline SQL is [`prisma/migrations/20261212000000_initial_hub/migration.sql`](prisma/migrations/20261212000000_initial_hub/migration.sql).

**Required:** make client generation work without a live database configuration, retain explicit URL validation for migration operations, and align the environment template and setup instructions. Next.js `.env.local` instructions also need to account for Prisma's current `dotenv/config` loading behavior.

### 2. Authentication, onboarding, and privacy are incomplete

**Present:** email/password registration and login, PKCE confirmation, optional Google, identity refresh, logout, HttpOnly cookies, same-origin account POST checks, and self-only profile RLS.

Evidence: [`lib/supabase.ts:69–76`](lib/supabase.ts#L69-L76), [`lib/supabase.ts:179–295`](lib/supabase.ts#L179-L295), [`app/api/account/route.ts:9–47`](app/api/account/route.ts#L9-L47).

**Missing requirements:**

- Password reset/change, resend confirmation, and actionable expired-link recovery.
- Unique normalized handles, avatar, links, languages, availability, default role, and optional professional details.
- Public profile preview and an explicitly opted-in public projection.
- Persistent notification/contact/provider preferences, blocking, data export, and account deletion with shared-project review.
- Active-role switching, distinct home views, account switching UI, and invitation inbox.
- Server-side enforcement of completed onboarding if completion is required before use: the upload/library handlers require an identity, but not a completed profile.

Current profile fields are only display name, roles, genre, and bio: [`lib/cloud.ts:3–11`](lib/cloud.ts#L3-L11), [`prisma/schema.prisma:12–19`](prisma/schema.prisma#L12-L19).

Actual email confirmation, provider configuration, callback allowlists, and refresh behavior against Supabase remain **unverified**. Whether signup immediately receives a session depends on hosted confirmation settings.

### 3. Audio storage is not a versioned catalog

**Present:** authenticated signed uploads, server-generated UUID filenames, extension/declared-size checks, a 50 MiB private bucket limit, seven audio MIME types, owner-scoped policies, and browser readability checks. Separate local previews use object URLs and do not upload.

Evidence: [`lib/hub-client.ts:43–66`](lib/hub-client.ts#L43-L66), [`app/api/account/route.ts:49–55`](app/api/account/route.ts#L49-L55), [migration:29–59](prisma/migrations/20261212000000_initial_hub/migration.sql#L29-L59).

**Missing requirements:**

- Stable song records, asset records, exact immutable versions, parent revision, checksums, transactional numbering, and approved-version pointers.
- A finalize operation verifying owner, path, actual stored size, and object existence before committing catalog records.
- Idempotent retries, a unique-storage-path import/backfill, and a finalized-asset boundary.
- Editable contributors, cover, recording type, genre, explicit flag, and project linkage.
- Upload percentage/progress and explicit cancel/retry workflow. Closing the current panel aborts its pending operation; that is not the full requested transfer UI.
- Rename/archive/remove handling that preserves referenced mixes.

The current upload flow PUTs directly to Storage and immediately constructs a client `Track`; it does not finalize a database version: [`lib/hub-client.ts:56–63`](lib/hub-client.ts#L56-L63). `hub_audio` derives library rows directly from Storage metadata rather than a track/version schema.

### 4. Collections remain browser-local

- Likes and playlists use account-scoped `localStorage`, not cloud tables: [`components/music-hub.tsx:15–46`](components/music-hub.tsx#L15-L46), [`components/music-hub.tsx:71–78`](components/music-hub.tsx#L71-L78).
- Recent plays are session state seeded with demo songs: [`components/music-hub.tsx:21`](components/music-hub.tsx#L21), [`components/music-hub.tsx:123–125`](components/music-hub.tsx#L123-L125).
- Playlist creation and track membership toggling exist. User-facing rename, delete/archive, and track reordering do not: [`components/panels.tsx:113–151`](components/panels.tsx#L113-L151).
- No cloud sync for likes, play events, DJ sets, or ordered playlists; no guest-list import confirmation.
- The queue is viewable/playable but has no enqueue/remove/reorder workflow or authorization-driven unavailable-item handling.

### 5. Projects, invitations, and shared authorization do not exist

The three projects are fixed objects in [`lib/music.ts:40–44`](lib/music.ts#L40-L44). Cards open a modal showing a demo mix and demo collaborators: [`components/panels.tsx:97–110`](components/panels.tsx#L97-L110).

**Missing requirements:**

- Persistent project creation with owner membership in one transaction; brief, art, stage, target date, and initial track.
- `/projects/[id]` and Overview, Files, Versions, Feedback, Members, Credits, Activity tabs.
- My/shared/pending/archived lists, filtering, sorting, tasks/assignees/deadlines, activity, and archive edit-freezing.
- Scoped invitations using hashed single-use tokens, verified recipient binding, expiry, acceptance/decline/revocation, and replay prevention.
- Owner/editor/reviewer/listener permissions, assigned-file visibility, explicit stem/download grants, and checks in both server operations and RLS.
- Membership-aware playback and coordinated revocation across files, versions, discussions, events, search, alerts, and the active player.

The existing audio route signs only the current user's namespace: [`app/api/audio/[file]/route.ts:12–15`](app/api/audio/[file]/route.ts#L12-L15). It cannot serve an invited engineer. Profile role selection correctly does not currently unlock another owner's audio, but there is no project sharing model to authorize legitimate collaborators.

### 6. Review, credits, and distribution are absent

**Missing requirements:**

- Waveform and duration-backed markers/ranges; replies, mentions, attachments, resolution, and jump-to-time.
- Immutable version history and notes tied to the exact heard version.
- A/B source switching with retained position/volume and duration clamping.
- Owner-only request-changes/approval decisions with revision concurrency checks and audit history.
- Credits, separate composition/master sheets, 10,000-basis-point validation, revisioned signoffs, and agreement export.
- Separate publication, download, analysis, voice, and licensing consents.
- Separately rendered approved excerpts/releases, revocable unlisted tokens, audience scope, expiry, and withdrawal.

## Eight role journeys: what is still missing

All eight role labels exist in [`lib/cloud.ts:3`](lib/cloud.ts#L3), and multi-selection can be saved. All users receive the same home composition in [`components/dashboard.tsx:73–80`](components/dashboard.tsx#L73-L80).

| Role           | Missing role-specific delivery from pages 5–8                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artist         | Draft/review/release home, richer artist profile, collaborator requests, final-mix acceptance, and independent excerpt withdrawal.                      |
| Producer       | Beat metadata/licensing, open-vocalist discovery, quotes, preview negotiation, and explicit stem delivery grants.                                       |
| Sound engineer | Brief acceptance, assigned-stem checks, due/revision tracking, numbered mix delivery, and preserved timed feedback.                                     |
| Songwriter     | Private versus submitted drafts, version/time-range lyric revisions, guide vocals, credit counterproposals, and separate voice consent.                 |
| DJ             | BPM/key/energy filtering, ordered sets, private cues, edit requests, promos/expiry, and unavailable references that retain set position.                |
| Manager        | Accepted scoped mandates, acting-artist context, calendar/tasks/offers, approval routing, and immediate delegation revocation.                          |
| Label          | Named team accounts, opted-in scouting/submissions, private shortlists/notes, aggregate reporting, and owner-approved full-demo requests.               |
| Music fan      | Approved clip feed, follows/saves/comments, invited one-vote tests, release links, and private fan history. Existing local likes are not this workflow. |

## P1, P2, and later work

These are missing rather than failures of the already working local player. Their priority should follow the handoff, not block all progress on an initial private review demo.

| Priority / page | Missing platform workflows                                                                                                                                                                                                                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1 / 13         | `/connect`, approved professional/beat/brief/service search, factual match reasons and privacy filtering, save/dismiss/block, accepted introductions, member-checked `/messages`, rate limits, mute/report, and real deduplicated notifications with read/email preferences.                                          |
| P1 / 14         | `/discover`, separately rendered 15–30 second cleared clips, audience/expiry/withdrawal, single-audible-player feed, social actions, randomized eligible A/B tests, one vote per fan, closed-result visibility, and deduplicated aggregate metrics. Fan Passport/community additions are later work within this area. |
| P1 / 15         | Teams and staff scopes, accepted artist mandates, acting-artist forms, delegated calendars/pipelines/approvals, A&R submissions and internal notes, and a sourced/currency-aware Artist OS dashboard.                                                                                                                 |
| P2 / 16         | Service listings, revision-frozen quotes, order lifecycle/delivery/disputes, sandbox payments with signed/deduplicated events, entitlements/refunds/payout reconciliation, rights-holder licensing, expiry, and separate configurable plans/usage.                                                                    |
| P2 / 17         | `/studio`, clearance-linked campaigns, manual excerpt selection, queued 9:16 renders, editable templates/timing/levels, retry/cancel/MP4 export, approval invalidation, manual-first distribution, Creator Swarm, and sourced variant metrics.                                                                        |
| Later / 18      | Editable/approved creative-direction and visual tools; authorized archive/trend discovery; Song Doctor/Sound Identity displays; grounded planning/manager tools; and scoped withdrawable voice previews. No model/plugin internals are expected from this platform repository.                                        |
| Later / 19      | Scoped brand/creator/buyer workspaces, approved proposals/terms, short-lived signed QR quests and deduplicated rewards, consent-scoped event footage/edit review, and assigned staff moderation with reason codes, appeals, audit, rate limits, and cost safeguards.                                                  |

The existing “Music DNA,” “Connect,” and “Content Studio” navigation entries are explicitly coming-soon spans: [`components/navigation.tsx:59–63`](components/navigation.tsx#L59-L63). Notifications come from the static project array: [`components/panels.tsx:80–83`](components/panels.tsx#L80-L83). `/explore` lists demo artists/tracks rather than a controlled publication feed.

## Database and route inventory

### Database

The sole application Prisma model is `HubProfile`. The baseline SQL additionally defines `hub_audio`, the private bucket, and owner policies. None of the following proposed entity groups from page 20 are implemented:

- Extended identity/public profiles, follows, blocks, teams, members, mandates.
- Tracks, versions, assets, version-assets.
- Projects, memberships, project-tracks, asset grants, invitations, tasks, timed comments, approvals.
- Cloud likes/play events/playlists/items, conversations/participants/messages, notifications.
- Previews/audiences/cohorts/variants/votes/clip events and permitted aggregates.
- Credits/split revisions/signoffs, services/quotes/orders/licenses/payment events, campaigns/renders/distribution.
- Analysis jobs/results, plugin sessions/devices, upload intents, and request-key uniqueness.

Schema existence is not enough: each group will need appropriate constraints, timestamps/indexes, RLS, allowed/denied tests, and a safe migration/backfill/rollback plan. No hosted migration status or row-count comparison was performed.

### Routes

The successful production build lists only these pages: `/`, `/explore`, `/library`, `/projects`, `/recent`; and the three baseline handlers below.

| Handoff resource / operation                                              | Status                                                                                                        |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `POST /api/account`, `GET /auth/callback`, `GET /api/audio/[file]`        | Present, with limitations described above.                                                                    |
| Public `/u/[handle]`, `/api/people`, current-user PATCH, full `/settings` | Missing. A basic settings modal and profile-save account action exist, but do not deliver these capabilities. |
| Upload finalize, track/version retrieval, authorized playback grants      | Missing; legacy owner-only audio route remains.                                                               |
| Project create/detail, scoped invites, consume invite, member revocation  | Missing.                                                                                                      |
| Version creation, timed comments, owner approval                          | Missing.                                                                                                      |
| Brief search, introductions, accepted-participant messaging               | Missing.                                                                                                      |
| Cursor feed, cleared previews, eligible votes, permitted reports          | Missing.                                                                                                      |
| Renders, teams, orders, licenses                                          | Missing.                                                                                                      |
| Analysis create/status and authenticated DNA results callback             | Missing.                                                                                                      |
| Plugin pairing, scoped upload preparation/completion, device revocation   | Implemented: setup-plugin.sql, /api/plugin/*, /plugin page. Verified locally, not yet on hosted Supabase.     |
| Plugin voice assistant (descriptions → chain changes)                      | Implemented: setup-plugin-assistant.sql, /api/plugin/assistant (text + chain only, per-owner limits). Mocked AI in tests; needs ANTHROPIC_API_KEY. |

The PDF treats new route names as proposals; this finding is about absent capabilities, not insistence on a particular URL spelling. Existing error handling sanitizes upstream failures and hides unavailable audio with 404. Conflict/validation behavior for the new resources cannot be assessed because those resources do not exist.

## Parallel integration contracts are not implemented

### Music DNA — page 22

Missing: per-version owner consent, `POST /api/analysis`, job lifecycle/status, retry/request-key deduplication, expiring read-only worker access, authenticated handoff, signed/timestamped results callback, expected-version validation, duplicate suppression, manual corrections separate from model output, privacy-filtered matching, withdrawal/cancellation, and suppression of late results.

There is no fixture proving that a v2 result leaves selected v3 untouched, that a repeated callback is idempotent, or that an outage preserves manual edits. Demo BPM/key fields in `lib/music.ts` are not an analysis integration.

### AI Studio plugin — page 23

Missing: expiring one-time pairing, named-device approval, revocable project/upload-scoped credentials, manifest/type/quota checks, unique request keys, signed PUT grants, completion-time file/size/checksum checks, reauthorization, stale-parent rejection, atomic version commit, repeat-completion idempotency, orphan cleanup, and settings reconnect/revoke UI.

There is no WAV transfer fixture or test for duplicate completion, revoked devices, expired grants, or separate preset storage. The platform must implement these web boundaries; the DAW host/effects/preset engine remain the other developer's responsibility.

## Authorization and playback hardening notes

1. **Existing signed reads last one hour.** [`lib/supabase.ts:306–322`](lib/supabase.ts#L306-L322) signs with `expiresIn: 3600`, and the audio handler redirects to that bearer URL. This is not membership-aware or immediate-revocation playback. Introduce the requested rechecks and shorter shared grants or a proxy as appropriate before enabling collaboration. Streaming also does not prevent recording/copying.
2. **A failed media request does not evict inaccessible tracks.** Playback rejection displays a generic error, and the shared audio element has no media-error authorization recovery: [`components/music-hub.tsx:85–94`](components/music-hub.tsx#L85-L94), [`components/music-hub.tsx:122–129`](components/music-hub.tsx#L122-L129). Do not equate this with a demonstrated access bypass; it is a missing client invalidation/unavailable-state path.
3. **Cross-account safeguards exist and should be retained.** The account-keyed provider remount, account-specific preferences, stale-response guards, upload cancellation, pause/URL cleanup, `no-store`, and caller-JWT/RLS requests are real protections. However, cross-tab identity updates rely on `BroadcastChannel`, with no focus/storage fallback when it is unavailable: [`components/account.tsx:40–63`](components/account.tsx#L40-L63). Browser isolation tests remain necessary.
4. **Logout failure needs explicit testing.** If a present access token is rejected while a refresh session remains valid, `signOut()` does not refresh/retry revocation before clearing cookies: [`lib/supabase.ts:236–244`](lib/supabase.ts#L236-L244). This is a conditional failure path, not evidence of a live session compromise.
5. **Small-screen volume has no app control.** At widths up to 740px CSS hides `.player .volume`; expanded view does not supply a replacement. See [`app/globals.css:233–246`](app/globals.css#L233-L246) and [`components/player.tsx:69–90`](components/player.tsx#L69-L90). This is a lower-priority usability gap, not a private-review blocker.

No cross-owner server/RLS bypass was demonstrated. Owner-only policy code is not a substitute for the requested live owner/invitee/outsider/anonymous tests.

## Page 24 release checklist

| Acceptance step                                                                                       | Current disposition                                                                                          |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| A registers/verifies, selects Artist + Producer, uploads privately, reloads; local preview disappears | **Partially implemented; hosted/browser observation outstanding.**                                           |
| B and a guest cannot access A's private audio or metadata                                             | **Owner-only checks exist; denied-access evidence against the deployed backend is outstanding.**             |
| B accepts reviewer access, notes v1 at 00:53, cannot upload, then becomes editor and delivers v2      | **Blocked: project permissions, invitations, versions, and comments are missing.**                           |
| A compares/approves v2, revokes B; new streams/comments/downloads denied; public player still works   | **Blocked: review, approvals, and revocation are missing.**                                                  |
| DNA/plugin fixtures handle duplicates, expired upload grants, late results, exact versions            | **Blocked: endpoints, persistence, and fixtures are missing.**                                               |
| Fan hears/votes on only the approved 20-second clip, then loses access on withdrawal                  | **Blocked: audience features are missing. Expected after audience work ships.**                              |
| Production deployment, exact HTTPS origin/callback, separate-session retest                           | **Unverified.** No deployment was performed.                                                                 |
| PR includes migration/rollback, demo, checks, denied-access evidence, contract changes                | **Not established by the current repository.** No checked-in CI workflow or full release evidence was found. |

## Recommended implementation sequence

Follow the handoff's incremental plan; do not treat all later product extensions as the next patch.

1. **Foundation:** resolve environment/bootstrap inconsistency; confirm the dedicated zero-cost backend without modifying unrelated projects; apply/review the baseline migration; collect real A/B/guest upload-denial evidence; agree on UUID/version/request-key contracts and fixtures.
2. **Identity:** recovery flows, handle/default-role/public projection, required onboarding, role switching, and privacy/account settings. Add browser isolation tests.
3. **Catalog:** additive track/asset/version migrations; idempotent verified finalize and legacy import; cloud collections/history; preserve guest/local-preview behavior and persistent player.
4. **Project access:** transactional owner membership, workspace, single-use scoped invites, file grants, authorized playback, and revocation. Add server and database access-matrix tests before enabling sharing.
5. **Review:** waveform feedback, immutable deliveries, A/B review, owner decisions, credits/split revisions, and the two-account demo with AI disconnected.
6. **Integration fixtures:** implement/test the platform's DNA/plugin boundaries with sample payloads, duplicates, late responses, revoked devices, and expired transfers. No model or real plugin is needed for these tests.
7. **Then P1:** Connect/messages/real notifications, controlled excerpts/Release Lab/discovery, teams/delegation/scouting.
8. **Then P2/later:** marketplace/licensing/sandbox billing, Content Studio, creative/event/partner extensions, and their safety/approval controls.

**Do not mark the handoff complete or enable private sharing until the corresponding allowed and denied acceptance cases have been observed.**
