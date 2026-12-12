import test from "node:test"
import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import { lyricMetrics, markLyric } from "../lib/dna/lyrics.ts"

const hooks = registerHooks({
  resolve(name, context, next) {
    return next(name === "./signal" ? "./signal.ts" : name, context)
  },
})
const { vocalFeatures, rhythmDetail, beatOrigin, vocalRate: sr } = await import("../lib/dna/vocal.ts")
hooks.deregister()

function take(seconds, spans, frequency = 190) {
  const x = new Float32Array(seconds*sr)
  for (const [start,end] of spans)
    for (let i=Math.round(sr*start); i<Math.round(sr*end); i++)
      x[i] = .45*Math.sin(2*Math.PI*frequency*i/sr)
  return x
}

test("reference phase comes from the backing and distinguishes early, late and on-beat vocals", () => {
  const beats = Array.from({length:16}, (_,i)=>.18+i*.5)
  const bed = take(8, beats.map(t=>[t,t+.1]),90)
  for (const [shift,label] of [[-.05,"Ahead"],[0,"On beat"],[.06,"Behind"]]) {
    const result = vocalFeatures(take(8,beats.map(t=>[t+shift,t+shift+.18])),bed)
    const phase = beatOrigin(result.beatEvents,.5)
    assert.ok(phase !== null && Math.abs(phase-.18)<.011)
    const {alignment} = rhythmDetail(result.events,120,phase)
    assert.equal(alignment.label,label)
    assert.ok(Math.abs(alignment.ms-shift*1000)<=11)
  }
  assert.equal(beatOrigin([0,.5,1],.5),null)
  assert.equal(beatOrigin(Array.from({length:20},(_,i)=>i*.25),.5),null)
  assert.equal(rhythmDetail(beats,120,null).alignment,null)
})

test("triplet runs require more than a single pair and reject straight subdivisions", () => {
  const triplets = Array.from({length:10},(_,i)=>2+i/6)
  assert.deepEqual(rhythmDetail(triplets,120,0).triplets,[{start:2,end:3.5}])
  assert.deepEqual(rhythmDetail(triplets.slice(0,3),120,0).triplets,[])
  assert.deepEqual(rhythmDetail(triplets,null,0).triplets,[])
  assert.deepEqual(rhythmDetail(triplets.map((_,i)=>i/8),120,0).triplets,[])
})

test("flow changes require sustained cadence changes, not a single gap", () => {
  const events = [0,.5,1,1.5,2,2.25,2.5,2.75,3,3.25,3.5]
  const [change] = rhythmDetail(events,120,0).switches
  assert.ok(Math.abs(change-2)<=.5)
  assert.deepEqual(rhythmDetail([0,.25,.5,.75,1,2.5,2.75,3,3.25,3.5],120,0).switches,[])
})

test("pauses exclude outer silence, ad-libs come only from the secondary stem", () => {
  const x=take(6,[[.5,2],[2.5,3],[4,5]])
  const extra=take(6,[[1,1.3],[1.35,1.5],[3.4,3.6]])
  const v=vocalFeatures(x,undefined,extra)
  assert.deepEqual(v.pauses,[{start:2,end:2.5},{start:3,end:4}])
  assert.equal(v.interventions.length,2)
  assert.equal(vocalFeatures(x).interventions,null)
  assert.ok(v.texture.sustained>.9)
  assert.ok(v.texture.roughness<.1)
  assert.ok(v.texture.breathiness<.02)
  assert.ok(Math.abs(v.texture.brightness-190)<10)
  assert.throws(()=>vocalFeatures(x,extra.slice(sr)),/same start/)
  assert.throws(()=>vocalFeatures(new Float32Array(sr*5)),/voiced/)
})

test("Romanian lyric cues separate ad-libs and hook repeats from spelling-based rhymes", () => {
  const v=lyricMetrics("Dor de tine, vine (hei)\nDor de tine, bine\nDor de tine, bine",10)
  assert.equal(v.adlibs,1)
  assert.equal(v.ends,3)
  assert.ok(v.internal>=2)
  assert.ok(v.repeated.some(p=>p.text==="dor de tine" && p.times===3))
  assert.equal(v.rate,null)
  assert.equal(v.adlibRate,null)
  assert.equal(lyricMetrics("Dor de tine\nDor de tine",10).ends,0)
})

test("timed delivery uses explicit counts and elapsed line time, excluding untimed tails", () => {
  const v=lyricMetrics("[00:01.50] Primul vers (hey) | 6\n[00:03,50] Al doilea | 9\n[00:05.50]\nEnding",8)
  assert.equal(v.rate,15/4)
  assert.equal(v.estimated,false)
  assert.deepEqual(v.timed.map(t=>t.rate),[3,4.5])
  assert.equal(v.adlibRate,15)
  assert.equal(v.clean,"Primul vers\nAl doilea\nEnding")
  const inferred=lyricMetrics("[00:00] Mama vine\n[00:02]",5)
  assert.equal(inferred.estimated,true)
  assert.equal(inferred.rate,2)
  for (const end of ["00:01","00:00","00:10","00:63"]) {
    const bad=lyricMetrics("[00:01] Text\n["+end+"]",5)
    assert.equal(bad.invalid,true)
    assert.equal(bad.rate,null)
  }
})

test("live lyric taps skip section headers, close the final line and reject duplicate marks", () => {
  const text = "[Refren]\nVin pe beat (hei) | 3\nNu mă opresc | 4"
  const first = markLyric(text, 59.9)
  assert.match(first,/\[00:59.900\] Vin pe beat/)
  assert.throws(()=>markLyric(first,59.9),/later/)
  const last = markLyric(markLyric(first,61.4),62.9)
  const metrics = lyricMetrics(last,65)
  assert.equal(metrics.lineCount,2)
  assert.equal(metrics.timed.length,2)
  assert.ok(Math.abs(metrics.rate-7/3)<1e-6)
  assert.throws(()=>markLyric(last,64),/already/)
})

test("conflicting early and late attacks leave alignment undecided", () => {
  const events = Array.from({length:16}, (_,i)=>.5+i*.5+(i%2 ? .05 : -.05))
  assert.equal(rhythmDetail(events,120,0).alignment,null)
  assert.equal(rhythmDetail(events.slice(0,15),120,0).alignment,null)
})

test("texture responds to extra harmonics, pitch movement and aperiodic energy", () => {
  const clear = take(4,[[0,4]],200)
  const base = vocalFeatures(clear).texture
  let seed = 41
  const noisy = clear.map(x=>{
    seed = (1664525*seed+1013904223)>>>0
    return x+.28*(seed/2**32-.5)
  })
  const bright = clear.map((x,i)=>x+.28*Math.sin(2*Math.PI*1800*i/sr))
  const moving = clear.map((_,i)=>.45*Math.sin(2*Math.PI*200*i/sr+2*Math.sin(2*Math.PI*5*i/sr)))
  assert.ok(vocalFeatures(noisy).texture.breathiness>base.breathiness+.02)
  assert.ok(vocalFeatures(bright).texture.brightness>base.brightness+250)
  const variation = vocalFeatures(moving).texture
  assert.ok(variation.roughness>base.roughness+.1)
  assert.ok(variation.span>1)
})

test("section headings preserve timed intervals and ad-lib-only cues stay out of lead speed", () => {
  const metrics = lyricMetrics("[00:00] Vin acasă | 4\n[Refren]\n[00:02] (hei)\n[00:03]",4)
  assert.equal(metrics.rate,2)
  assert.equal(metrics.adlibRate,20)
  assert.equal(metrics.lineCount,1)
})
