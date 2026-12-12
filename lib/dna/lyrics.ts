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
