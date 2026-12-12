// Transparent lexical cues for Romanian and code-switched drafts. No external requests.
const cues = [
  ["Dor", "iubire și despărțire", "dor lipsesti amintiri amintesc plecat pleci pleaca despartire uitat uit iubesc iubire dragoste suflet inima inimii miss love heart"],
  ["Melancolie", "singurătate și pierdere", "singur singura singuratate lacrimi plang plans trist trista doare durere pierdut gol tristete intuneric lonely alone pain crying sad broken"],
  ["Tensiune", "presiune și conflict", "frica frici stres stress dusman dusmani ura nervi furie tradat tradare minciuni presiune pericol panica lupta razboi fake hate anxiety"],
  ["Încredere", "ambiție și reușită", "reusesc reusit succes varf castig castigat campion primul rege putere inving ambitia ambitie vis vise tinta grind boss win winning top flex"],
  ["Entuziasm", "petrecere și libertate", "party club dans dansez dansam liber libera libertate fericit fericire bucurie distractie zambesc zambet vibe happy dance lit"],
  ["Mândrie", "statut și bani", "bani banii cash lei euro lant aur lux scump scumpe milioane bancnote money racks rich diamonds drip"],
  ["Apropiere", "familie și comunitate", "mama tata familie familia frate fratii frati gasca cartier bloc strada strazi acasa loial loialitate crew home hood"],
] as const

const words = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9]+/g) ?? []
const lookup = new Map(cues.flatMap(([emotion, topic, terms]) =>
  terms.split(" ").map((word) => [word, { emotion, topic }] as const)
))

export function lyricReading(raw: string) {
  const lines = raw.slice(0, 12000).split(/\r?\n/).map(words).filter(x => x.length)
  const sizes: number[] = []
  const repeats = new Map<string, number>()
  const total = new Map<string, number>()
  let mixed = 0
  const linesWithCues = lines.map((line) => {
    const key = line.join(" ")
    if (line.length >= 3) repeats.set(key, (repeats.get(key) ?? 0) + 1)
    sizes.push(line.length)
    const evidence = new Set<string>()
    line.forEach((word, i) => {
      if (!lookup.has(word)) return
      if (line.slice(Math.max(0, i-2), i).some(w => ["nu","nici","fara","not","no","n"].includes(w))) {
        mixed++
        return
      }
      evidence.add(word)
    })
    for (const word of evidence) total.set(word, (total.get(word) ?? 0) + 1)
    return [...evidence]
  })
  const groups = cues.map(([emotion, topic]) => {
    const evidence = [...total.keys()].filter(w => lookup.get(w)?.emotion === emotion)
    return { emotion, topic, evidence, count: evidence.reduce((n, w) => n + total.get(w)!, 0) }
  }).filter(x => x.count).sort((a,b) => b.count-a.count)
  const count = Math.min(3, lines.length)
  const arc = Array.from({length: count}, (_, i) => {
    const from = Math.floor(i * lines.length/count)
    const to = Math.floor((i+1)*lines.length/count)
    const tokens = linesWithCues.slice(from, to).flat()
    const ranked = groups.map(group => ({emotion: group.emotion, hits: tokens.filter(w => group.evidence.includes(w)).length}))
      .filter(x => x.hits).sort((a,b) => b.hits-a.hits)
    return {from:from+1, to, mood:ranked.filter(x => x.hits === ranked[0]?.hits).slice(0,2).map(x=>x.emotion).join(" / ") || "Neclar"}
  })
  return { lines: lines.length, words: sizes.reduce((n,k) => n+k, 0), mixed,
    repeated: [...repeats.values()].filter(n => n > 1).length,
    groups, arc }
}

// A cue ends at the next timestamp, including a timestamp on an empty line.
// Explicit counts (| 8) let the performer account for elisions and code switching.
const stamp = /^\[(\d{1,2}):([0-5]\d(?:[.,]\d{1,3})?)\]\s*/
const countSuffix = /\s*\|\s*(\d{1,3})\s*$/
const aside = /\([^()\n]+\)/g
const tokens = (s: string) => s.normalize("NFC").toLowerCase().replaceAll("ş", "ș").replaceAll("ţ", "ț")
  .match(/[a-zăâîșț]+/g) ?? []

function syllables(word: string) {
  // Romanian vowel nuclei, including common glides and a final palatalizing i.
  const stem = /[^aăâeioîu]i$/.test(word) && /[aăâeioîu]/.test(word.slice(0,-2))
    ? word.slice(0,-1) : word
  const text = stem.replace(/([cg])h([ei])/g, "$1$2")
    .replace(/ea|oa|ia|ie|iu|ai|ei|oi|ăi|au|eu|ou/g, "a")
  return text.match(/[aăâeioîu]/g)?.length ?? 0
}

function ending(word: string) {
  // Approximate a rhyme from the final vowel and coda, or the last two
  // vowels for an open ending. Stress is unknown. A lone vowel is too weak.
  const normalized = word.replaceAll("â", "î")
  const tail = normalized.match(/[aăeioîu][^aăeioîu]*[aăeioîu]$|[aăeioîu][^aăeioîu]+$/)?.[0]
  return tail && word.length >= 3 ? tail : null
}

export function lyricMetrics(raw: string, duration: number) {
  const cues = raw.slice(0, 12000).split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
    const match = line.match(stamp)
    const start = match ? Number(match[1]) * 60 + Number(match[2].replace(",", ".")) : null
    const text = line.replace(stamp, "")
    const explicit = Number(text.match(countSuffix)?.[1])
    const adlibs = (text.match(aside) ?? []).filter(a => tokens(a).length).length
    const clean = text.replace(countSuffix, "").replace(aside, " ").replace(/\[[^\]]*\]/g, " ").trim()
    const lineWords = tokens(clean)
    const count = explicit || lineWords.reduce((sum, word) => sum + syllables(word), 0)
    return { start, clean, lineWords, count, manual: !!explicit, adlibs, malformed: /^\[\d+:/.test(line) && !match }
  }).filter(cue => cue.start !== null || cue.malformed || cue.clean || cue.adlibs)
  const lines = cues.filter(c => c.lineWords.length)
  const internal = new Set<string>(), ends = new Set<number>()
  const pairs = new Set<string>()
  const phrases = new Map<string, number>()
  let wordCount = 0
  lines.forEach(({lineWords}, i) => {
    const seen = new Map<string, {word: string; index: number}>()
    wordCount += lineWords.length
    lineWords.forEach((word, j) => {
      const key = ending(word)
      if (!key) return
      const prior = seen.get(key)
      if (prior && prior.word !== word) {
        internal.add(i + "/" + prior.index)
        internal.add(i + "/" + j)
        if (pairs.size < 4) pairs.add(prior.word + " / " + word)
      } else if (!prior) seen.set(key, {word, index:j})
    })
    const last = lineWords.at(-1)!
    const suffix = ending(last)
    if (suffix) for (let k = Math.max(0, i - 4); k < i; k++) {
      const previous = lines[k].lineWords.at(-1)!
      if (last !== previous && suffix === ending(previous)) {
        ends.add(i)
        ends.add(k)
        if (pairs.size < 4) pairs.add(previous + " / " + last)
      }
    }
    // Count each phrase at most once per line. Prefer longer repeated hooks.
    const distinct = new Set<string>()
    for (let n = 2; n <= Math.min(8, lineWords.length); n++)
      for (let j = 0; j + n <= lineWords.length; j++)
        distinct.add(lineWords.slice(j, j+n).join(" "))
    for (const phrase of distinct) phrases.set(phrase, (phrases.get(phrase) ?? 0) + 1)
  })
  const repeated: {text:string; times:number}[] = []
  const ranked = [...phrases].filter(([,n]) => n > 1)
    .sort(([a,x],[b,y]) => y-x || b.split(" ").length-a.split(" ").length)
  for (const [text,times] of ranked) {
    if (!repeated.some(p => (" "+p.text+" ").includes(" "+text+" "))) repeated.push({text,times})
    if (repeated.length === 3) break
  }
  let previous = -1
  const invalid = cues.some(cue => {
    if (cue.malformed) return true
    if (cue.start === null) return false
    const bad = cue.start <= previous || cue.start > duration
    previous = cue.start
    return bad
  })
  const timed = invalid ? [] : cues.flatMap((cue,i) => {
    const start = cue.start, end = cues[i+1]?.start
    if (start === null || end == null || (!cue.count && !cue.adlibs)) return []
    return [{ start, end, rate:cue.count/(end-start), count:cue.count, manual:cue.manual, adlibs:cue.adlibs }]
  })
  const lead = timed.filter(c => c.count > 0)
  const seconds = (list: typeof timed) => list.reduce((s,c) => s+c.end-c.start,0)
  const count = lead.reduce((s,c) => s+c.count,0)
  const adlibs = timed.reduce((s,c) => s+c.adlibs,0)
  return {
    clean: lines.map(c => c.clean).join("\n"),
    wordCount, lineCount: lines.length, internal: internal.size, ends: ends.size, pairs:[...pairs], repeated,
    timed:lead, invalid, estimated:lead.some(c => !c.manual),
    rate: lead.length ? count / seconds(lead) : null,
    adlibRate: adlibs ? 60*adlibs / seconds(timed) : null,
    adlibs: cues.reduce((s,c) => s+c.adlibs,0),
  }
}

// A tap marks the next lead/ad-lib line. One last tap closes the final cue.
// Keep the original text so a performer can undo a mistimed tap.
export function markLyric(raw: string, time: number) {
  if (!Number.isFinite(time) || time < 0) throw new Error("Choose a time in this track.")
  const lines = raw.split("\n")
  const index = lines.findIndex(line => {
    const text = line.trim()
    return text && !stamp.test(text) && !/^\[[^\]]+\]$/.test(text)
  })
  const last = lines.filter(line => line.trim()).at(-1)?.trim() ?? ""
  if (index < 0 && (!last || !last.replace(stamp,"").trim()))
    throw new Error("All lines already have times. Edit a timestamp to adjust it.")
  const ms = Math.floor(time*1000)
  const minutes = Math.floor(ms/60000).toString().padStart(2,"0")
  const seconds = ((ms%60000)/1000).toFixed(3).padStart(6,"0")
  const label = "["+minutes+":"+seconds+"]"
  if (index < 0) lines.push(label)
  else lines[index] = label + " " + lines[index]
  const next = lines.join("\n")
  if (next.length > 12000) throw new Error("Shorten the lyrics to make room for timestamps.")
  if (lyricMetrics(next,Infinity).invalid) throw new Error("Choose a later time or edit the existing timestamps.")
  return next
}
