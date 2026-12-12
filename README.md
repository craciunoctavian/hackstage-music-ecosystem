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

The artist profiles, project activity and music metadata are demo data. The audio files are original synthesized instrumentals. Music DNA, Connect and Content Studio are upcoming tools. There is no authentication or cloud storage in this version.

## Checks

```sh
npm test
npm run lint
npm run build
npm start
```

The test suite checks catalog files, playback order, repeat, shuffle, search, playlist changes, and which tracks persist after reload. The Inter typeface is distributed under the license in [public/inter-LICENSE.txt](public/inter-LICENSE.txt).
