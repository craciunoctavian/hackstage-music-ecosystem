import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { extname } from "node:path"
import {
  isUuid, canReview, canDeliver, canResolve, validMarker, comparisonPosition,
  validSplit, splitAccepted, latestSplit, waveformPeaks, readReviewRequest,
} from "../lib/review.ts"

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    try { return nextResolve(specifier, context) }
    catch (error) {
      if (error.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && !extname(specifier))
        return nextResolve(specifier + ".ts", context)
      throw error
    }
  },
})
const { switchReviewAudio } = await import("../lib/review-playback.ts")
hooks.deregister()

const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const c = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const entries = [
  { user_id: a, name: "Artist", role: "Performer", basis_points: 6000 },
  { user_id: b, name: "Engineer", role: "Mixing", basis_points: 4000 },
]
const revision = { id: c, project_id: a, kind: "master", revision_no: 1, entries, created_by: a, created_at: "2026-12-12T12:00:00Z", signoffs: [] }

test("review controls distinguish owner/editor/reviewer/listener; profile labels do not grant capabilities", () => {
  for (const role of ["owner", "editor", "reviewer", "listener"]) {
    assert.equal(canDeliver(role), ["owner", "editor"].includes(role))
    assert.equal(canReview(role), role !== "listener")
  }
  assert.equal(canResolve("reviewer", a, b), false)
  assert.equal(canResolve("reviewer", a, a), true)
  assert.equal(canResolve("editor", a, b), true)
  assert.equal(canResolve("listener", a, a), false)
})

test("UUID input excludes suffixes, whitespace, traversal and non-string coercion", () => {
  assert.equal(isUuid(a), true)
  assert.equal(isUuid(a.toUpperCase()), true)
  for (const value of [a + "\n", " " + a, a + "/x", null, { toString: () => a }]) assert.equal(isUuid(value), false)
})

test("markers are integer milliseconds on the exact version, with optional valid ranges", () => {
  assert.equal(validMarker(53000, null, 60000), true)
  assert.equal(validMarker(42000, 62000, 63000), true)
  assert.equal(validMarker(53000, null, 30000), false)
  for (const [at, end, duration] of [[-1, null, 100], [0.5, null, 100], [0, 0, 100], [100, 101, 100], [0, null, NaN], [0, null, 0]])
    assert.equal(validMarker(at, end, duration), false)
  assert.equal(validMarker(60000, null, 60000), true)
})

test("A/B positions clamp to a shorter recording without changing historical note timestamps", () => {
  const note = Object.freeze({ version_id: a, at_ms: 53000 })
  assert.equal(comparisonPosition(53, 30000), 30)
  assert.equal(comparisonPosition(12.345, 60000), 12.345)
  assert.equal(comparisonPosition(-1, 30000), 0)
  assert.equal(comparisonPosition(NaN, 30000), 0)
  assert.equal(note.at_ms, 53000)
})

test("split sheets require unique named parties and exactly 10000 integer basis points", () => {
  assert.equal(validSplit(entries), true)
  for (const invalid of [
    [], null,
    entries.map((entry, i) => ({ ...entry, basis_points: i ? 3900 : 6000 })),
    entries.map((entry, i) => ({ ...entry, basis_points: i ? 4000.1 : 5999.9 })),
    entries.map(entry => ({ ...entry, user_id: a })),
    entries.map(entry => ({ ...entry, user_id: a.toUpperCase() })),
    [{ ...entries[0], name: " ", basis_points: 10000 }],
    [{ ...entries[0], basis_points: 10000, approved: true }],
    [{ ...entries[0], basis_points: -1 }, { ...entries[1], basis_points: 10001 }],
  ]) assert.equal(validSplit(invalid), false, JSON.stringify(invalid))
})

test("only signatures of all named parties accept the exact split revision", () => {
  assert.equal(splitAccepted(revision), false)
  const first = { ...revision, signoffs: [{ user_id: a, created_at: revision.created_at }] }
  assert.equal(splitAccepted(first), false)
  const accepted = { ...first, signoffs: [...first.signoffs, { user_id: b, created_at: revision.created_at }] }
  assert.equal(splitAccepted(accepted), true)
  const edited = { ...revision, id: b, revision_no: 2, entries: entries.map(entry => ({ ...entry })) }
  assert.equal(splitAccepted(edited), false)
  assert.equal(splitAccepted(accepted), true)
})

test("master and composition latest revisions are independent and selected by revision number", () => {
  const master2 = { ...revision, id: b, revision_no: 2 }
  const composition = { ...revision, id: a, kind: "composition", revision_no: 3 }
  assert.equal(latestSplit([master2, composition, revision], "master"), master2)
  assert.equal(latestSplit([master2, composition, revision], "composition"), composition)
  assert.equal(latestSplit([], "master"), undefined)
})

test("waveform peaks come from actual samples across channels and preserve silence", () => {
  assert.deepEqual(waveformPeaks([new Float32Array([0, .5, -.25, 0])], 2), [.5, .25])
  assert.deepEqual(waveformPeaks([new Float32Array([0, 0]), new Float32Array([-1, .5])], 2), [1, .5])
  assert.deepEqual(waveformPeaks([new Float32Array(4)], 2), [0, 0])
  assert.deepEqual(waveformPeaks([], 2), [])
  assert.deepEqual(waveformPeaks([new Float32Array([.5])], 0), [])
  assert.equal(waveformPeaks([new Float32Array(2)], 240).length, 2)
})

test("review request parsing drops untrusted identity/grant fields and validates the expected revision", () => {
  assert.deepEqual(readReviewRequest({ accountId: a, action: "decide", versionId: b, decision: "approved", revision: 0, owner: true, actorId: c }),
    { accountId: a, action: "decide", versionId: b, decision: "approved", revision: 0 })
  assert.equal(readReviewRequest({ accountId: a, action: "decide", versionId: b, decision: "approved", revision: -1 }), null)
  assert.equal(readReviewRequest({ accountId: a, action: "member", projectId: b, userId: c, role: "owner", remove: false }), null)
})

test("delivery requests require a canonical own-upload filename and preserve retry/parent identity", () => {
  const input = { accountId: a, action: "version", projectId: b, file: c + ".wav", parentVersionId: null, summary: " first mix ", requestKey: a }
  assert.deepEqual(readReviewRequest(input), { ...input, summary: "first mix" })
  for (const file of [c + ".wav\n", "../" + c + ".wav", c + ".json", "blob:local", "user/" + c + ".wav"])
    assert.equal(readReviewRequest({ ...input, file }), null)
})

class AudioDouble extends EventTarget {
  src = "/v1"
  duration = 60
  currentTime = 53
  readyState = 1
  paused = false
  error = null
  volume = .37
  muted = true
  calls = []
  getAttribute(name) { return name === "src" ? this.src : null }
  pause() { this.calls.push("pause"); this.paused = true }
  load() { this.calls.push("load"); this.readyState = 0; this.currentTime = 0 }
  play() { this.calls.push("play"); this.paused = false; return Promise.resolve() }
  metadata(duration = this.duration) { this.duration = duration; this.readyState = 1; this.dispatchEvent(new Event("loadedmetadata")) }
}

test("A/B pauses the old source before loading, waits for metadata, keeps volume and clamps playback", () => {
  const audio = new AudioDouble()
  const cancel = switchReviewAudio(audio, { src: "/v2", duration: 30 }, { preservePosition: true })
  assert.deepEqual(audio.calls, ["pause", "load"])
  assert.equal(audio.src, "/v2")
  audio.metadata(30)
  assert.equal(audio.currentTime, 30)
  assert.deepEqual(audio.calls, ["pause", "load", "play"])
  assert.equal(audio.volume, .37)
  assert.equal(audio.muted, true)
  cancel()
})

test("A/B retains paused state rather than unexpectedly starting a mix", () => {
  const audio = new AudioDouble()
  audio.paused = true
  const cancel = switchReviewAudio(audio, { src: "/v2", duration: 90 }, { preservePosition: true })
  audio.metadata(90)
  assert.equal(audio.currentTime, 53)
  assert.equal(audio.paused, true)
  assert.equal(audio.calls.includes("play"), false)
  cancel()
})

test("jump-to-note uses its exact time and explicitly starts playback", () => {
  const audio = new AudioDouble()
  audio.paused = true
  const cancel = switchReviewAudio(audio, { src: "/v2", duration: 80 }, { at: 42.123, autoplay: true })
  audio.metadata(80)
  assert.equal(audio.currentTime, 42.123)
  assert.equal(audio.paused, false)
  cancel()
})

test("switching versions cancels stale metadata callbacks and cannot play the earlier pending source", () => {
  const audio = new AudioDouble()
  const first = switchReviewAudio(audio, { src: "/v2", duration: 90 }, { at: 20 })
  first()
  const second = switchReviewAudio(audio, { src: "/v3", duration: 70 }, { at: 10 })
  audio.metadata(70)
  assert.equal(audio.currentTime, 10)
  assert.equal(audio.calls.filter(call => call === "play").length, 1)
  second()
})

test("revoking a pending source prevents a late metadata event from resuming playback", () => {
  const audio = new AudioDouble()
  const cancel = switchReviewAudio(audio, { src: "/v2", duration: 90 })
  cancel()
  audio.metadata(90)
  assert.equal(audio.calls.includes("play"), false)
  assert.equal(audio.paused, true)
})

test("an already loaded selected version seeks without reloading or resetting output", () => {
  const audio = new AudioDouble()
  const cancel = switchReviewAudio(audio, { src: "/v1", duration: 60 }, { at: 10.5, autoplay: false })
  assert.equal(audio.currentTime, 10.5)
  assert.deepEqual(audio.calls, ["pause"])
  assert.equal(audio.volume, .37)
  cancel()
})

test("actual decoded media duration also limits seek positions", () => {
  const audio = new AudioDouble()
  const cancel = switchReviewAudio(audio, { src: "/v2", duration: 90 }, { at: 53 })
  audio.metadata(20)
  assert.equal(audio.currentTime, 20)
  cancel()
})

test("unavailable sources report a recovery action and do not autoplay", () => {
  const audio = new AudioDouble()
  const errors = []
  const cancel = switchReviewAudio(audio, { src: "/v2", duration: 90 }, {}, message => errors.push(message))
  audio.error = new Error("media unavailable")
  audio.dispatchEvent(new Event("error"))
  audio.metadata(90)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /check access/)
  assert.equal(audio.calls.includes("play"), false)
  cancel()
})

test("an autoplay rejection reports failure but a cancelled transition does not publish stale errors", async () => {
  const audio = new AudioDouble()
  let reject
  audio.play = () => new Promise((_, fail) => { reject = fail })
  const errors = []
  const first = switchReviewAudio(audio, { src: "/v1", duration: 60 }, {}, message => errors.push(message))
  first()
  reject(new Error("stale"))
  await Promise.resolve()
  assert.deepEqual(errors, [])
  const second = switchReviewAudio(audio, { src: "/v1", duration: 60 }, {}, message => errors.push(message))
  reject(new Error("blocked"))
  await Promise.resolve()
  assert.equal(errors.length, 1)
  second()
})
