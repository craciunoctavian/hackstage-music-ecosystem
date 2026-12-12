import { test } from "node:test"
import assert from "node:assert/strict"
import { analyze, summarize } from "../lib/dna/signal.ts"
import { clip, localReply, matchTracks, rhythm, advice } from "../lib/dna/insights.ts"
import { readAnalysis, readAnswer } from "../lib/dna/ai.ts"

const sr = 16000
function tone(hz, seconds = 5) {
  return Float32Array.from({ length: sr * seconds }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sr))
}

test("unusable audio is rejected before matching", () => {
  assert.throws(() => analyze(tone(220, 2), undefined, sr), /3 seconds/)
  assert.throws(() => analyze(new Float32Array(sr * 5), undefined, sr), /No usable signal/)
  assert.throws(() => analyze(tone(220), tone(220, 4), sr), /mono or stereo/)
})

test("sample peak, RMS, polarity and gain reflect the waveform", () => {
  const x = tone(440)
  const mono = analyze(x, undefined, sr)
  assert.equal(mono.width, null)
  assert.ok(Math.abs(mono.rms + 9.03) < 0.01)
  assert.ok(Math.abs(mono.peak + 6.02) < 0.01)
  assert.equal(analyze(x, x, sr).width, 0)
  assert.equal(
    analyze(
      x,
      x.map((y) => -y),
      sr
    ).width,
    1
  )
  const half = analyze(
    x.map((y) => y / 2),
    undefined,
    sr
  )
  assert.ok(Math.abs(mono.rms - half.rms - 6.02) < 0.01)
  x[3 * sr] = 1.25
  const loud = analyze(x, undefined, sr)
  assert.ok(loud.peak > 0)
  assert.equal(advice(loud)[0].at, 3)
})

test("120 BPM pulse is independent of the file name and accepts half time", () => {
  const x = tone(440, 24)
  for (let i = 0; i < x.length; i++) x[i] *= Math.exp(-(i % (sr / 2)) / 200)
  const a = analyze(x, undefined, sr)
  assert.ok(Math.abs(a.tempo - 120) < 0.3, String(a.tempo))
  assert.equal(rhythm(a.tempo, 60), 1)
  assert.equal(rhythm(null, 120), null)
  assert.equal(a.fingerprint, analyze(x.slice(), undefined, sr).fingerprint)
})

test("Romanian bass and preview answers refer to measured passages", () => {
  const x = tone(440, 20)
  x.set(
    tone(80, 15).map((y) => y * 1.6),
    sr * 5
  )
  const d = analyze(x, undefined, sr)
  assert.deepEqual(clip(d, 19), { start: 5, end: 20 })
  assert.deepEqual(d.preview, { start: 5, end: 20 })
  const part = summarize(d.slices, d.preview)
  assert.ok(part.bass > 0.99 && d.summary.bass < 0.8)
  const reply = localReply("Cum e basul aici?", d, part, [])
  assert.match(reply.text, /Basul ocupă 100%/)
  assert.equal(reply.at, 5)
  assert.equal(localReply("Unde e refrenul?", d, part, []).at, 5)
  assert.match(localReply("Check for clipping", d, part, []).text, /Highest sample/)
})

test("matches use distinct signals, stay bounded, and ignore title changes", () => {
  const items = [440, 442, 90, 6000].map((hz, i) => ({
    track: { title: "Track " + i },
    dna: analyze(tone(hz), undefined, sr),
  }))
  const [source] = items
  const rank = (pool) => matchTracks(source, pool, source.dna.summary)
  const matches = rank([...items, ...items])
  assert.deepEqual(
    matches.map((m) => m.mode),
    ["Similar", "Complementary", "Creative contrast"]
  )
  assert.equal(new Set(matches.map((m) => m.item.dna.fingerprint)).size, 3)
  assert.ok(matches.every((m) => m.item !== source && m.score >= 0 && m.score <= 100))
  assert.deepEqual(
    rank(items.map((item) => ({ ...item, track: { title: "152 BPM aggressive trap" } }))).map((m) => m.score),
    matches.map((m) => m.score)
  )
  assert.deepEqual(rank([source]), [])
})

test("AI results cannot seek past the song or inject unusable fields", () => {
  assert.throws(() => readAnalysis({ sections: [{ start: -5, end: 2, name: "invalid" }] }, 20))
  const data = readAnalysis(
    {
      genres: ["rap", false],
      sections: [
        { name: "hook", start: 10, end: 20.1 },
        { name: "invalid", start: 20, end: 23 },
      ],
    },
    20
  )
  assert.deepEqual(data.sections, [{ name: "hook", start: 10, end: 20 }])
  assert.deepEqual(data.genres, ["rap"])
  assert.equal(readAnswer({ text: "Check here", at: 25 }, 20).at, null)
  assert.throws(() => readAnswer({ text: " " }, 20))
})

test("K-weighted loudness tracks gain, stereo power and correlation", () => {
  const x = tone(1000)
  const mono = analyze(x, undefined, sr)
  const same = analyze(x, x, sr)
  const inverted = analyze(
    x,
    x.map((y) => -y),
    sr
  )
  assert.ok(Math.abs(mono.meters.integrated + 9.02) < 0.16)
  assert.ok(Math.abs(same.meters.integrated - mono.meters.integrated - 3.01) < 0.02)
  assert.equal(same.correlation, 1)
  assert.equal(inverted.correlation, -1)
  assert.equal(mono.correlation, null)
  assert.equal(same.meters.short.length, 3)
  assert.equal(
    analyze(
      x.map((y) => y * 0.0001),
      undefined,
      sr
    ).meters.integrated,
    null
  )
})

test("intersample overload is distinguished from sample peak", () => {
  const x = Float32Array.from({ length: sr * 4 }, (_, i) => 1.15 * Math.sin(Math.PI * (i / 2 + 0.25)))
  const d = analyze(x, undefined, sr)
  assert.ok(d.peak < 0)
  assert.ok(d.meters.truePeak > 1)
  assert.match(advice(d)[0].text, /dBTP/)
})

test("Romanian and English search honors lower pitch, anchors and missing evidence", async () => {
  const { parseIntent } = await import("../lib/dna/insights.ts")
  const d = analyze(tone(220, 20), undefined, sr)
  const item = (title, hz) => ({
    track: { title },
    dna: { ...d, fingerprint: title },
    method: "Demucs",
    voice: hz ? { hz, attacks: 3, span: 9, start: 5, end: 15 } : undefined,
  })
  const me = item("me", 170)
  const candidates = [
    item("RAVA - Example", 125),
    item("Lower", 120),
    item("Higher", 190),
    item("Unknown", null),
  ]
  const query = "Caut o voce mai gravă, flow rapid, ca RAVA"
  const i = parseIntent(query, candidates)
  assert.deepEqual(i.labels, ["Like RAVA", "Lower pitch", "More attack"])
  assert.equal(parseIntent("brighter, less bass, 140 BPM", candidates).target, 140)
  for (const q of [query, "deeper voice like Rava"]) {
    const ranked = matchTracks(me, candidates, d.summary, q)
    assert.equal(ranked.length, 1)
    assert.equal(ranked[0].item.track.title, "Lower")
    assert.ok(ranked[0].at >= 5 && ranked[0].at < 15)
    assert.ok(ranked[0].dimensions.some((x) => x.label === "Vocal fit"))
    assert.ok(!ranked[0].dimensions.some((x) => ["Topics", "Mood"].includes(x.label)))
  }
  const unknown = matchTracks(me, [candidates[3]], d.summary)[0]
  assert.ok(!unknown.dimensions.some((x) => x.label === "Vocal fit"))
})

test("level matching attenuates only the louder track", async () => {
  const { comparisonGains } = await import("../lib/dna/insights.ts")
  const [a, b] = comparisonGains(-10, -16)
  assert.ok(Math.abs(a - 0.5012) < 0.0001)
  assert.equal(b, 1)
  assert.deepEqual(comparisonGains(-16, -10), [1, a])
  assert.deepEqual(comparisonGains(null, -10), [1, 1])
})

test("preference feedback excludes the selected examples and is reversible", () => {
  const items = [440, 442, 90, 6000, 880, 2000].map((hz, i) => ({
    track: { title: "Track " + i },
    dna: analyze(tone(hz), undefined, sr),
  }))
  const [source] = items
  const apply = (preferences) => matchTracks({ ...source, preferences }, items, source.dna.summary)
  const before = apply()
  const [like, skip] = before.map((m) => m.item.dna.fingerprint)
  const ranked = apply({ like, skip: [skip] })
  assert.equal(ranked.length, 3)
  for (const m of ranked) {
    assert.ok(![like, skip].includes(m.item.dna.fingerprint))
    assert.ok(m.dimensions.some((x) => x.label === "Your pick"))
  }
  assert.deepEqual(apply(), before)
})

test("periodic tones with identical samples every 64 frames remain distinct", () => {
  assert.notEqual(
    analyze(tone(2000), undefined, sr).fingerprint,
    analyze(tone(6000), undefined, sr).fingerprint
  )
})

test("the assistant distinguishes search from questions about the selected song", async () => {
  const { parseIntent, isReferenceQuestion, featureRequest } = await import("../lib/dna/insights.ts")
  const q =
    "Caut un artist cu voce mai gravă, flow agresiv și energie similară cu RAVA, pentru al doilea verse."
  assert.equal(isReferenceQuestion(q), true)
  assert.equal(isReferenceQuestion("Caut un clip de 15 secunde"), false)
  assert.equal(isReferenceQuestion("Cum e vocea?"), false)
  assert.equal(isReferenceQuestion("Find a preview"), false)
  assert.equal(featureRequest("Unde e refrenul?"), null)
  assert.equal(featureRequest("Caut un artist pentru refren"), "Hook")
  assert.equal(featureRequest("Find a guest with a different voice"), "Contrast")
  assert.equal(featureRequest(q), "Verse")
  assert.equal(isReferenceQuestion("Caut o voce pentru refren"), true)
  const anchor = { track: { title: "RAVA - Song" } }
  assert.deepEqual(parseIntent(q, [anchor]).anchors, [anchor])
})

test("Romanian lyric cues respect diacritics, negation, repeats and line order", async () => {
  const { lyricReading } = await import("../lib/dna/lyrics.ts")
  const reading = lyricReading("Mi-e dor de tine\nMi-e dor de tine!\nNu sunt trist\nCâștig și urc în vârf")
  assert.equal(reading.repeated, 1)
  assert.equal(reading.mixed, 1)
  assert.deepEqual(reading.groups.map(g => g.emotion), ["Dor", "Încredere"])
  assert.deepEqual(reading.arc.map(a => a.mood), ["Dor", "Dor", "Încredere"])
  assert.deepEqual(lyricReading("castig si urc in varf").groups, [reading.groups[1]])
  assert.deepEqual(lyricReading("...").arc, [])
})

test("audio interpretation only offers seekable emotional passages with evidence", () => {
  const cue = { start: 5, end: 9, mood: "dor", evidence: "voce în surdină" }
  const arc = [cue, { ...cue, start: 0, end: 4 }, { ...cue, end: 11 },
    { ...cue, start: -1 }, { ...cue, start: 9 }, { ...cue, evidence: "" }, null]
  const reading = readAnalysis({ language: "Română", arc, emotion: "Tensiune" }, 10)
  assert.equal(reading.emotion, "Tensiune")
  assert.deepEqual(reading.arc, [arc[1], cue])
})

test("features group credits, change with the guest role and honor hidden references", async () => {
  const { featureMatches, artistCredit } = await import("../lib/dna/insights.ts")
  const dna = analyze(tone(220, 10), undefined, sr)
  const ref = (title, attacks = 3, span = 3, hz = 150) => ({
    track: { title }, role: "Reference", method: "Demucs", dna: { ...dna, fingerprint: title },
    voice: { hz, attacks, span, start: 0, end: 10 }
  })
  const me = ref("Lead - Home")
  const pool = [
    ref("Alpha - Day"), ref("ALPHA - Night"), ref("Beta - Sky", 5, 16, 200),
    ref("Lead - Away"), ref("Gamma x Delta - Song"), ref("Echo - Song ft. Guest"),
    { ...ref("No - Stem"), voice: undefined }, { ...ref("Weak - Stem"), method: "REPET" },
    { ...ref("Other - Beat"), role: "Beat" }, ref("Hidden - Track"), ref("Like - Track")
  ]
  me.preferences = { skip: ["Hidden - Track"], like: "Like - Track" }
  const rank = goal => featureMatches(me, pool, dna.summary, "", goal)
  assert.equal(artistCredit("@unlabeled"), null)
  assert.deepEqual(rank("Verse").map(x => x.count), [2, 1])
  assert.equal(rank("Hook")[0].artist, "Beta")
  assert.equal(rank("Contrast")[0].artist, "Beta")
})

test("engineering notes use the selected phrase and reference, with safe seek points", async () => {
  const { studioNotes, vocalSummary } = await import("../lib/dna/insights.ts")
  const dna = analyze(tone(220, 10), undefined, sr)
  const windows = [
    { start: 0, end: 5, attacks: 2, activity: 0.6 },
    { start: 5, end: 10, attacks: 5, activity: 0.8 }
  ]
  const voice = { start: 0, end: 10, upperAt: 7, upper: 0.3, span: 13,
    detail: { dynamics: 15, centroid: 1900, presence: 0.2, windows } }
  const song = { dna, voice, method: "Demucs" }
  assert.equal(vocalSummary(voice).busiest.start, 5)
  assert.equal(localReply("Cum e flow-ul?", dna, dna.summary, [], song).at, 5)
  assert.match(localReply("Ce timbru am?", dna, dna.summary, [], song).text, /1900 Hz/)
  const notes = studioNotes(song, { ...dna.summary, start: 1, end: 5 }, { track: { title: "Test mix" }, dna })
  assert.ok(notes.every(n => n.at >= 0 && n.at < dna.duration))
  assert.equal(notes.find(n => n.title === "Vocal delivery").at, 1)
  assert.match(notes.find(n => n.title === "Reference balance").text, /Test mix/)
  assert.ok(!notes.some(n => n.title === "Brightest consonants"))
  assert.equal(studioNotes(song).find(n => n.title === "Brightest consonants").at, 7)
  assert.ok(!studioNotes({ ...song, method: "REPET" }).some(n => n.title === "Vocal delivery"))
})
