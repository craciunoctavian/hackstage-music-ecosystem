# Hackstage Music Hub

A Next.js App Router prototype for browsing songs, listening across pages and revisiting music projects.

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

The artist profiles, project activity and music metadata are demo data. The audio files are original synthesized instrumentals. Music DNA, Connect and Content Studio are upcoming tools. Authentication and private cloud uploads are optional and require the backend setup below.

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

## Checks

```sh
npm test
npm run lint
npm run build
npm start
```

The test suite checks catalog files, playback order, repeat, shuffle, search, playlist changes, and which tracks persist after reload. The Inter typeface is distributed under the license in [public/inter-LICENSE.txt](public/inter-LICENSE.txt).
