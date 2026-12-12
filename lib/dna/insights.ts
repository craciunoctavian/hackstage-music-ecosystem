import type { Dna, Slice, Span } from "./signal"
import type { Track } from "../music"

export type Reading = {
  genres: string[]
  moods: string[]
  vocal: string
  topics?: string[]
  theme: string
  production: string
  sections: { start: number; end: number; name: string }[]
}
export type Recording = {
  track: Track
  dna: Dna
  role: "Song" | "Reference" | "Beat" | "Demo"
  voice?: Span & {
    hz: number
    low: number
    high: number
    attacks: number
    activity: number
    span: number
    level: number
    upper: number
    upperAt: number
    curves?: [number[], number[]]
  }
  method?: "REPET" | "Demucs"
  preferences?: { like?: string; skip: string[] }
  original?: Dna
  reading?: Reading
}
export type Note = { title: string; text: string; at: number }
export const fmt = (n: number) => Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0")
export const pct = (n: number) => Math.round(n * 100) + "%"
export const db = (n: number) => n.toFixed(1) + " dBFS"
export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
export const clamp = (n: number) => Math.min(1, Math.max(0, n))
export const range = (r: Span) => fmt(r.start) + " – " + fmt(r.end)

export function advice(d: Dna): Note[] {
  const loudest = d.slices.reduce((a, b) => (a.rms >= b.rms ? a : b))
  const bass =
    d.slices.filter((s) => s.rms > d.rms - 8 && s.end - s.start > 1).sort((a, b) => b.bass - a.bass)[0] ??
    loudest
  const headroom =
    d.meters.truePeak >= -0.2
      ? "Try lowering the output by " +
        Math.ceil(d.meters.truePeak + 1) +
        " dB before rendering. Check the loudest hit for distortion."
      : "Leave this margin while mixing. Check the master separately with a true-peak meter."
  return [
    {
      title: "Peak headroom",
      at: d.peakAt,
      text:
        "Highest sample at " +
        fmt(d.peakAt) +
        " reaches " +
        db(d.peak) +
        ". Estimated true peak is " +
        d.meters.truePeak.toFixed(1) +
        " dBTP at " +
        fmt(d.meters.truePeakAt) +
        ". " +
        headroom,
    },
    {
      title: "Low end",
      at: bass.start,
      text:
        pct(bass.bass) +
        " of the measured energy sits below 150 Hz here. If the kick disappears, try trimming the bass by 1 dB during the hit and compare at equal volume.",
    },
    {
      title: "Stereo image",
      at: loudest.start,
      text:
        d.width === null
          ? "Mono source. Stereo width cannot be measured. Use the original stereo bounce to check imaging."
          : "Side / total RMS is " +
            pct(d.width) +
            ". " +
            (d.width > 0.55
              ? "Check for parts that disappear in mono before adding width."
              : "Check the busiest passage in mono before widening the backing layers."),
    },
  ]
}

export function clip(d: Dna, seconds: number, len = 15): Span {
  const start = Math.max(0, Math.min(seconds, d.duration - len))
  return { start, end: Math.min(d.duration, start + len) }
}

export function rhythm(a: number | null, b: number | null) {
  if (!a || !b) return null
  const distance = Math.abs(Math.log2(a / b))
  return clamp(1 - Math.min(distance, Math.abs(distance - 1)) * 2.5)
}

const modes = ["Similar", "Complementary", "Creative contrast"] as const
export type Match = {
  mode: (typeof modes)[number]
  score: number
  item: Recording
  why: string
  at: number
  dimensions: { label: string; value: number; weight: number }[]
}
const tone = (a: Slice, b: Slice) =>
  clamp(1 - a.bands.reduce((n, x, i) => n + Math.abs(x - b.bands[i]), 0) / 2)
const movement = (a: Slice, b: Slice) =>
  clamp(1 - Math.abs(a.motion - b.motion) / Math.max(1, a.motion, b.motion))

// Local recordings often have the artist and title in a single filename.
function titleWords(text: string) {
  return norm(text).replace(/[^\p{L}\p{N}]+/gu, " ").trim()
}
export function titleMatches(title: string, query: string) {
  const words = titleWords(query)
  const name = titleWords(title)
  return !!words && words.split(" ").every((word) => name.includes(word))
}

// Intent is local. Only an explicit "like ..." uses a name to pick an audio anchor.
export function parseIntent(query: string, pool: Recording[]) {
  const q = norm(query).trim()
  const tempo = /(\d{2,3}(?:[.,]\d+)?)\s*bpm\b/.exec(q)
  const target = tempo ? Number(tempo[1].replace(",", ".")) : 0
  const names = q
    .match(/\b(?:ca|precum|gen|like|similar(?:a|e)? (?:cu|to)|stilul(?: lui)?)\s+([^,.;?!]+)/)?.[1]
    ?.trim()
  const anchors = names
    ? pool.filter((item) => {
        const artist = norm(item.track.title).split(" - ")[0].trim()
        return (
          artist.length >= 3 &&
          /^[a-z0-9 ]+$/.test(artist) &&
          (names === artist || names.startsWith(artist + " "))
        )
      })
    : []
  const low =
    /voce.{0,14}grav|grav.{0,10}voce|deep(er)? (voice|vocal)|lower (voice|vocal)|low pitch|timbru.{0,12}grav/.test(
      q
    )
  const high = /voce.{0,14}inalt|high(er)? (voice|vocal|pitch)/.test(q)
  const voice = low || high || /\b(vocal[as]?|voice|voce|vocea|flow|melodic|cantat)\b/.test(q)
  const bright = /\bbright|\blumino|\baerisit|\bclar|\binalte/.test(q)
  const lean = /less bass|mai putin bas|fara bas/.test(q)
  const bass = !lean && /bass|\bbas(?:ul|ului)?\b|dark|intunec|warm|cald|808/.test(q)
  const slow = /\bslow|\blent|\bcalm|\bspati|\brelax|\brar\b|more space/.test(q)
  const fast = !slow && /fast|rapid|agres|energ|attack|dens/.test(q)
  const melodic = /melodic|cantat|singing/.test(q)
  const labels = [
    ...(anchors.length ? ["Like " + anchors[0].track.title.split(" - ")[0]] : []),
    ...(target >= 30 && target <= 320 ? [target + " BPM"] : []),
    ...(low ? ["Lower pitch"] : high ? ["Higher pitch"] : []),
    ...(melodic ? ["Pitch movement"] : []),
    ...(voice && !melodic && !low && !high ? ["Vocal passage"] : []),
    ...(bright ? ["Brighter"] : []),
    ...(lean ? ["Less bass"] : bass ? ["More bass"] : []),
    ...(slow ? ["More space"] : fast ? ["More attack"] : []),
  ]
  // A bare name finds that recording. "Like <name>" uses it as a sound
  // reference instead. Quick filters can follow a name after a comma.
  const first = query.split(/[,;]/)[0].trim()
  let title = ""
  if (!labels.length && !isReferenceQuestion(q)) title = query.trim()
  else if (!anchors.length && first && first !== query.trim() &&
    pool.some((x) => titleMatches(x.track.title, first)) && !parseIntent(first, []).labels.length) {
    title = first
  }
  return {
    title,
    anchors,
    labels,
    target: target >= 30 && target <= 320 ? target : null,
    low,
    high,
    bright,
    bass,
    lean,
    slow,
    fast,
    melodic,
    voice,
  }
}

const tokens = (tags: string[]) =>
  new Set(
    norm(tags.join(" "))
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 4)
  )
function overlap(a: string[], b: string[]) {
  const x = tokens(a),
    y = tokens(b)
  if (!x.size || !y.size) return null
  return [...x].filter((t) => y.has(t)).length / Math.min(x.size, y.size)
}

export function matchTracks(source: Recording, pool: Recording[], part: Slice, query = ""): Match[] {
  const intent = parseIntent(query, pool)
  const favorite = pool.find((x) => x.dna.fingerprint === source.preferences?.like)
  const seen = new Set([
    source.dna.fingerprint,
    ...intent.anchors.map((x) => x.dna.fingerprint),
    ...(source.preferences?.skip ?? []),
  ])
  if (favorite) seen.add(favorite.dna.fingerprint)
  const candidates = pool.filter((x) => {
    if (seen.has(x.dna.fingerprint)) return false
    if (intent.title && !titleMatches(x.track.title, intent.title)) return false
    seen.add(x.dna.fingerprint)
    return true
  })
  const chosen = new Set<string>()
  const results: Match[] = []
  for (const mode of modes) {
    const choices: Match[] = []
    for (const item of candidates) {
      if (chosen.has(item.dna.fingerprint)) continue
      const d = item.dna,
        beat = rhythm(source.dna.tempo, d.tempo)
      const a = source.voice,
        v = item.voice
      const demucs = source.method === "Demucs" && item.method === "Demucs"
      const vocalFit =
        a && v && source.method === item.method
          ? 0.45 * clamp(1 - Math.abs(Math.log2(a.hz / v.hz))) +
            0.3 * clamp(1 - Math.abs(a.attacks - v.attacks) / 4) +
            0.25 * clamp(1 - Math.abs(a.span - v.span) / 14)
          : null
      const mood = overlap(source.reading?.moods ?? [], item.reading?.moods ?? [])
      const themes = overlap(source.reading?.topics ?? [], item.reading?.topics ?? [])
      const sections = d.slices.filter((s) => s.rms > d.rms - 6 && s.end - s.start >= 3)
      let best: Match | undefined
      for (const b of sections.length ? sections : [d.summary]) {
        const color = tone(part, b),
          motion = movement(part, b)
        const timing = beat === null ? motion : 0.65 * beat + 0.35 * motion
        const space = clamp(0.5 + ((part.motion - b.motion) / Math.max(1, part.motion + b.motion)) * 2)
        const tilt = clamp(0.5 + (part.bass - b.bass) * (part.bass > 0.45 ? 1 : -1))
        const localVoice =
          v && Math.min(b.end, v.end) - Math.max(b.start, v.start) >= Math.min(3, b.end - b.start) ? v : null
        // Use the excerpt that actually supplied the vocal measurements.
        const useVoice = intent.voice || (demucs && vocalFit !== null)
        if (useVoice && !localVoice) continue
        if (
          a &&
          localVoice &&
          source.method === item.method &&
          ((intent.low && localVoice.hz >= a.hz) || (intent.high && localVoice.hz <= a.hz))
        )
          continue
        const pref: number[] = []
        if (intent.anchors.length) {
          const fits = intent.anchors.map(
            (x) =>
              0.6 * tone(x.dna.summary, b) +
              0.4 * (rhythm(x.dna.tempo, d.tempo) ?? movement(x.dna.summary, b))
          )
          pref.push(fits.reduce((a, b) => a + b) / fits.length)
        }
        if (intent.target)
          pref.push(
            d.tempo
              ? clamp(
                  1 -
                    Math.min(
                      ...[d.tempo, d.alternate]
                        .filter((n): n is number => !!n)
                        .map((n) => Math.abs(n - intent.target!))
                    ) /
                      18
                )
              : 0
          )
        if (intent.bright) pref.push(clamp(b.air * 12))
        if (intent.bass || intent.lean) pref.push(intent.lean ? 1 - b.bass : b.bass)
        if (intent.low || intent.high || intent.melodic) {
          if (!localVoice) continue
          if (intent.low || intent.high) {
            const pitch = clamp(0.5 + Math.log2(localVoice.hz / (a?.hz ?? 190)))
            pref.push(intent.low ? 1 - pitch : pitch)
          }
          if (intent.melodic) pref.push(clamp(localVoice.span / 16))
        }
        if (intent.fast || intent.slow) {
          const density = intent.voice && localVoice ? clamp(localVoice.attacks / 6) : clamp(b.motion / 45)
          pref.push(intent.slow ? 1 - density : density)
        }
        const dimensions: Match["dimensions"] = []
        const add = (label: string, value: number | null, weight: number) => {
          if (value !== null) dimensions.push({ label, value: clamp(value), weight })
        }
        add("Rhythm", timing, 20)
        add(
          mode === "Similar" ? "Tone" : mode === "Complementary" ? "Space" : "Contrast",
          mode === "Similar" ? color : mode === "Complementary" ? 0.6 * tilt + 0.4 * space : 1 - color,
          20
        )
        add("Energy", clamp(1 - Math.abs(part.rms - source.dna.rms - (b.rms - d.rms)) / 10), 10)
        if (localVoice && vocalFit !== null) {
          add(
            demucs ? "Vocal fit" : "Foreground",
            mode === "Similar"
              ? vocalFit
              : mode === "Creative contrast"
                ? 1 - vocalFit
                : 1 - Math.abs(vocalFit - 0.65),
            demucs ? 25 : 7
          )
        }
        if (favorite) {
          const ref = favorite.dna
          add(
            "Your pick",
            0.6 * tone(ref.summary, b) + 0.4 * (rhythm(ref.tempo, d.tempo) ?? movement(ref.summary, b)),
            28
          )
        }
        add("Mood", mood, 15)
        add("Topics", themes, 10)
        if (pref.length) add("Request", pref.reduce((x, y) => x + y) / pref.length, 32)
        const sum = dimensions.reduce((n, m) => n + m.weight, 0)
        const score = dimensions.reduce((n, m) => n + m.weight * m.value, 0) / sum
        if (best && score <= best.score) continue
        let why =
          mode === "Similar"
            ? "Tonal overlap is " +
              pct(color) +
              ". " +
              (beat === null
                ? "Timing uses the attack pattern."
                : beat > 0.85
                  ? "The pulse fits at full or half time."
                  : "Check the tempo difference by ear.")
            : mode === "Complementary"
              ? "Bass energy is " +
                pct(b.bass) +
                " versus " +
                pct(part.bass) +
                ". Listen for space between phrases."
              : "The frequency mix differs by " +
                pct(1 - color) +
                ". Try this tone over your original rhythm."
        if (localVoice && useVoice)
          why +=
            " " +
            (item.method === "Demucs" ? "Vocal" : "Foreground") +
            " estimate · " +
            localVoice.hz +
            " Hz, " +
            localVoice.attacks.toFixed(1) +
            " attacks/s."
        best = {
          mode,
          item,
          score,
          why,
          at: useVoice && localVoice ? Math.max(b.start, localVoice.start) : b.start,
          dimensions,
        }
      }
      if (best) choices.push(best)
    }
    const winner = choices.sort((a, b) => b.score - a.score)[0]
    if (winner) {
      chosen.add(winner.item.dna.fingerprint)
      results.push({ ...winner, score: Math.round(winner.score * 100) })
    }
  }
  return results
}

export function isReferenceQuestion(raw: string) {
  const q = norm(raw)
  if (/preview|tiktok|highlight|refren|clip de/.test(q)) return false
  return (
    /\b(caut|vreau un artist|gaseste|recomanda|sugereaza|similar[a-z]*|feat|featuring|feature|colaborare|cine|like|matches|match|collab|reference|referinta|looking for)\b/.test(
      q
    ) || /\bfind (?:me )?(?:a |an )?(?:track|artist|voice|vocal|rapper|beat)/.test(q)
  )
}

export function localReply(question: string, d: Dna, selection: Slice, matches: Match[], song?: Recording) {
  const q = norm(question)
  const ro =
    /\b(ce|care|unde|cum|vreau|caut|recomanda|piesa|as|imi|cat|voce|refren|suna|tonalitate|vocea|vocile|timbru|bas|basul|basului|cine|mixul|de|gaseste|strof[a-z]*)\b/.test(
      q
    ) || /[ăâîșț]/i.test(question)
  const make = (at: number, en: string, romanian: string) => ({ text: ro ? romanian : en, at })
  if (isReferenceQuestion(question) || /match|similar|collab|artist|featur|cine|colab|referin/.test(q)) {
    const m = matches[0]
    return make(
      selection.start,
      m
        ? "Start with " + m.item.track.title + ". " + m.why
        : "No match for these filters. Try a wider reference pool.",
      m
        ? "Încearcă " +
            m.item.track.title +
            " la " +
            fmt(m.at) +
            ". Compară ritmul și distribuția frecvențelor cu pasajul selectat."
        : "Nicio potrivire pentru filtrele alese. Încearcă un grup mai mare de piese."
    )
  }
  if (/hook|highlight|\bclip\b|refren|tiktok|reel|preview|postez/.test(q))
    return make(
      d.preview.start,
      "Audition " +
        range(d.preview) +
        ". It has the highest average signal energy for this window. Check the phrase ending before cutting.",
      "Încearcă " +
        range(d.preview) +
        ". Are cea mai mare energie medie pe acest interval. Verifică dacă fraza se încheie natural."
    )
  if (/tempo|bpm|key|tonalitat|ritm/.test(q)) {
    const v = [d.tempo, d.alternate].filter(Boolean).join(" / ") || "?"
    return make(
      selection.start,
      v + " BPM · " + (d.key ?? "Uncertain key") + ". Tap along to verify the pulse.",
      v + " BPM · " + (d.key ?? "Tonalitate incertă") + ". Verifică pulsul pe ritm."
    )
  }
  if (/lufs|loudness|sonoritate|dinamic|dynamic|true peak/.test(q)) {
    const m = d.meters
    const values = [
      m.integrated === null ? "" : m.integrated.toFixed(1) + " LUFS",
      m.truePeak.toFixed(1) + " dBTP",
    ]
      .filter(Boolean)
      .join(" · ")
    return make(
      m.shortAt,
      values + ". Check the loudest three seconds at " + fmt(m.shortAt) + " and A/B at equal level.",
      values + ". Ascultă cele mai tari trei secunde la " + fmt(m.shortAt) + " și compară la același volum."
    )
  }
  if (song?.voice && /vocal|voice|voce|vocea|flow|pitch|timbru/.test(q)) {
    const v = song.voice,
      stem = song.method === "Demucs"
    return make(
      v.start,
      (stem ? "Estimated vocal" : "Foreground including instruments") +
        " · " +
        range(v) +
        ". Median pitch " +
        v.hz +
        " Hz, " +
        v.attacks +
        " attacks/s. Check bright consonants at " +
        fmt(v.upperAt) +
        ".",
      (stem ? "Voce estimată" : "Prim-plan, inclusiv instrumente") +
        " · " +
        range(v) +
        ". Frecvența mediană este " +
        v.hz +
        " Hz, cu " +
        v.attacks +
        " atacuri/s. Verifică frecvențele înalte la " +
        fmt(v.upperAt) +
        "."
    )
  }
  if (/vocal|voice|voce|vocea|versuri|lyrics|cant/.test(q))
    return make(
      selection.start,
      "The mix alone cannot confirm an isolated vocal level. Listen to the center preview or add a vocal stem.",
      "Din mix nu pot măsura separat vocea. Ascultă canalul central sau adaugă pista vocală."
    )
  if (/bass|\bbas(?:ul|ului)?\b|joas|mud|kick|808|low end/.test(q))
    return make(
      selection.start,
      "Bass occupies " +
        pct(selection.bass) +
        " here, versus " +
        pct(d.summary.bass) +
        " overall. If the kick is masked, try a 1 dB bass cut and listen again.",
      "Basul ocupă " +
        pct(selection.bass) +
        " aici, față de " +
        pct(d.summary.bass) +
        " în piesă. Dacă acoperă toba, încearcă o reducere de 1 dB pe bas."
    )
  if (/peak|mix|tare|imbunatat|master|clip|volum|loud|distort|headroom|nivel/.test(q))
    return make(
      d.peakAt,
      advice(d)[0].text,
      "Vârful maxim este " +
        db(d.peak) +
        " la " +
        fmt(d.peakAt) +
        ". " +
        (d.meters.truePeak >= -0.2
          ? "Redu nivelul de ieșire cu " + Math.ceil(d.meters.truePeak + 1) + " dB și verifică din nou."
          : "Verifică și cu un indicator true peak.")
    )
  return make(
    selection.start,
    "This passage measures " +
      db(selection.rms) +
      " RMS. Local guidance covers bass, peak level, tempo, matches and preview cuts. Enable AI for an open question.",
    "Pasajul măsoară " +
      db(selection.rms) +
      " RMS. Poți întreba despre bas, nivel, tempo, piese similare sau un clip. Pentru alte întrebări activează AI."
  )
}

export function comparisonGains(a: number | null, b: number | null) {
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return [1, 1]
  const lower = Math.min(a, b)
  return [a, b].map((lufs) => 10 ** ((lower - lufs) / 20))
}
