import test from "node:test"
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { cloudTrack } from "../lib/cloud.ts"
import { reviewTrack } from "../lib/review-client.ts"
import {
  tracks, advance, shuffled, clock, artists, initialPlaylists,
  byline, catalogPreferences, searchMusic, toggleTrack, trackSource,
} from "../lib/music.ts"

test("demo catalog has every recording, cover, artist and playlist entry", () => {
  for (const [i, track] of tracks.entries()) {
    assert.equal(track.id, i)
    for (const file of [track.cover, track.src]) assert.ok(existsSync("public" + file), file)
    for (const id of track.credits) {
      assert.ok(artists[id])
      assert.ok(existsSync("public/art/artist-" + id + ".webp"))
    }
  }
  for (const { ids } of initialPlaylists) for (const id of ids) assert.ok(tracks[id])
})

test("manual skip wraps, automatic playback respects repeat settings", () => {
  const first = tracks[0], last = tracks.at(-1)
  assert.equal(advance(tracks, first, -1, "off", false), last)
  assert.equal(advance(tracks, last, 1, "off", false), first)
  assert.equal(advance(tracks, last, 1, "off", true), undefined)
  assert.equal(advance(tracks, last, 1, "all", true), first)
  assert.equal(advance(tracks, last, 1, "one", true), last)
  assert.equal(advance(tracks, first, 1, "one", false), tracks[1])
})

test("shuffle keeps the playing song first and preserves every track once", () => {
  const queue = shuffled(tracks, tracks[3])
  assert.equal(queue[0], tracks[3])
  assert.deepEqual(new Set(queue), new Set(tracks))
  assert.equal(queue.length, tracks.length)
  assert.equal(clock(65.9), "1:05")
})

test("search finds songs, artist credits and projects and accepts Nova for NØVA", () => {
  assert.deepEqual(searchMusic(tracks, "  NEON  "), { songs: [tracks[3]], people: [], work: [1] })
  assert.deepEqual(searchMusic(tracks, "Nova"), { songs: [tracks[2]], people: [4], work: [] })
  assert.deepEqual(searchMusic(tracks, "Kairo"), { songs: [tracks[1]], people: [2], work: [] })
  assert.deepEqual(searchMusic(tracks, "no such song"), { songs: [], people: [], work: [] })
})

test("adding and removing a track preserves playlist order and the original list", () => {
  const original = Object.freeze([1, 0])
  const added = toggleTrack(original, 3)
  assert.deepEqual(added, [1, 0, 3])
  assert.deepEqual(toggleTrack(added, 1), [0, 3])
  assert.deepEqual(toggleTrack(added, 3), original)
})

test("local previews are searchable in the tab and excluded from saved likes and playlists", () => {
  const preview = { ...tracks[0], id: tracks.length, title: "Private demo", src: "blob:local" }
  assert.deepEqual(searchMusic([preview, ...tracks], "private").songs, [preview])
  const session = [{ name: "Mixes", ids: [3, preview.id, 0] }]
  const saved = catalogPreferences([preview.id, 1], session)
  assert.deepEqual(saved, { likes: [1], playlists: [{ name: "Mixes", ids: [3, 0] }] })
  assert.deepEqual(session[0].ids, [3, preview.id, 0])
})

test("incomplete or stale preferences cannot break the library on reload", () => {
  assert.deepEqual(catalogPreferences(null, undefined), { likes: [], playlists: initialPlaylists })
  const lists = [null, { name: "Draft" }, { name: "Mix", ids: [2, 2, -1, 55, "3", 1] }]
  assert.deepEqual(catalogPreferences([0, null, 2.5, 0], lists), {
    likes: [0], playlists: [{ name: "Draft", ids: [] }, { name: "Mix", ids: [2, 1] }],
  })
})

test("audio labels distinguish tab previews, account uploads and members-only versions", () => {
  const upload = cloudTrack({ file: "a7a5bc52-6b3f-4dee-8386-c6add2ab4fa0.wav", title: "Demo", duration: 60 })
  const local = { ...upload, id: "blob:local", src: "blob:local" }
  const mix = reviewTrack({ id: "workspace", title: "Demo" }, { id: "v1", version_no: 1, duration_ms: 60000 })
  const stem = { ...mix, id: "stem:vocal", src: "/api/review/stem/vocal" }
  const items = [tracks[0], local, upload, mix, stem]

  assert.deepEqual(items.map(trackSource), ["catalog", "local", "private", "mix", "stem"])
  assert.deepEqual(items.map(byline), [
    "Octi, Luna Rae", "Local preview", "Private upload",
    "Shared mix · members only", "Shared stem · members only",
  ])
  assert.deepEqual(searchMusic(items, "private upload").songs, [upload])
  assert.deepEqual(searchMusic(items, "local preview").songs, [local])
})
