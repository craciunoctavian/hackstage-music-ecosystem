import { studioNotes, pct, fmt, range, type Recording, type Match } from "@/lib/dna/insights"
import { drawRing } from "./visuals"

// A self-contained, one-page PDF. Embed the rendered page to preserve local fonts and Romanian glyphs.
function imagePdf(jpeg: Uint8Array, w: number, h: number) {
  const bytes = new TextEncoder()
  const pieces: BlobPart[] = [],
    offsets: number[] = [0]
  let length = 0
  function write(text: string) {
    const b = bytes.encode(text)
    pieces.push(b)
    length += b.length
  }
  function object(id: number, text: string) {
    offsets.push(length)
    write(id + " 0 obj\n" + text + "\nendobj\n")
  }
  write("%PDF-1.4\n")
  object(1, "<< /Type /Catalog /Pages 2 0 R >>")
  object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>")
  object(
    3,
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /PageImage 5 0 R >> >> /Contents 4 0 R >>"
  )
  const content = "q 595 0 0 842 0 0 cm /PageImage Do Q\n"
  object(4, "<< /Length " + content.length + " >>\nstream\n" + content + "endstream")
  offsets.push(length)
  write(
    "5 0 obj\n<< /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width " +
      w +
      " /Height " +
      h +
      " /Filter /DCTDecode /Length " +
      jpeg.length +
      " >>\nstream\n"
  )
  pieces.push(jpeg.slice().buffer)
  length += jpeg.length
  write("\nendstream\nendobj\n")
  const start = length
  write("xref\n0 6\n0000000000 65535 f \n")
  for (const off of offsets.slice(1)) write(String(off).padStart(10, "0") + " 00000 n \n")
  write("trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + start + "\n%%EOF")
  return new Blob(pieces, { type: "application/pdf" })
}

export async function exportDna(song: Recording, matches: Match[]) {
  await document.fonts.ready
  const d = song.dna,
    canvas = document.createElement("canvas")
  canvas.width = 1785
  canvas.height = 2526
  const c = canvas.getContext("2d")!
  c.scale(3, 3)
  const ink = "#1a142c",
    purple = "#653ecb",
    muted = "#585365",
    lavender = "#cbb4ff"
  function text(s: string, x: number, y: number, size = 10, color = ink, weight = 500, width = 523) {
    c.fillStyle = color
    c.font = weight + " " + size + "px Inter, Arial, sans-serif"
    if (c.measureText(s).width > width) {
      while (s.length && c.measureText(s + "…").width > width) s = s.slice(0, -1)
      s += "…"
    }
    c.fillText(s, x, y)
  }
  function para(str: string, y: number, lines: number) {
    c.font = "500 10px Inter, Arial, sans-serif"
    const words = str.split(/\s+/)
    for (let j = 0; j < lines && words.length; j++) {
      let row = words.shift()!
      while (words.length && c.measureText(row + " " + words[0]).width < 518) row += " " + words.shift()
      text(row + (j === lines - 1 && words.length ? "…" : ""), 36, y + j * 14, 10, muted)
    }
  }
  c.fillStyle = "white"
  c.fillRect(0, 0, 595, 842)
  c.fillStyle = ink
  c.fillRect(0, 0, 595, 222)
  text("Hackstage   /   MUSIC DNA", 36, 42, 12, lavender, 700)
  text(song.track.title, 36, 95, 24, "white", 700, 317)
  text(
    fmt(d.duration) + "   ·   " + (d.channels === 2 ? "Stereo" : "Mono") + "   ·   " + song.role,
    36,
    120,
    11,
    "#efebff"
  )
  text("Analysis " + d.fingerprint, 36, 158, 10, lavender)
  text(
    new Date().toLocaleDateString("en-GB") + (song.original ? "   ·   Artist corrections included" : ""),
    36,
    177,
    10,
    lavender
  )
  drawRing(c, d, 466, 110, 93)
  text("Measurements & estimates", 36, 254, 16, ink, 700)
  const vals = [
    ["Tempo", d.tempo ? d.tempo + (d.alternate ? " / " + d.alternate : "") + " BPM" : "Uncertain"],
    ["Key", d.key ?? "Uncertain"],
    ["Est. true peak", d.meters.truePeak.toFixed(1) + " dBTP"],
    ["Integrated", d.meters.integrated === null ? "Below gate" : d.meters.integrated.toFixed(1) + " LUFS"],
  ]
  vals.forEach(([k, v], j) => {
    text(k, 36 + 132 * j, 281, 9, purple, 650)
    text(v, 36 + 132 * j, 301, 13, ink, 650, 126)
  })
  d.waveform.forEach((v, j) => {
    const at = (j * d.duration) / d.waveform.length
    c.fillStyle = at >= d.preview.start && at <= d.preview.end ? "#118870" : purple
    c.fillRect(36 + (523 * j) / d.waveform.length, 346 - 25 * v, 1.1, 50 * v)
  })
  text(
    "High-energy preview   " +
      range(d.preview) +
      "     ·     Bass share   " +
      pct(d.summary.bass) +
      "     ·     " +
      (d.runnerUp ? "Alternate key   " + d.runnerUp : "Tempo and key are estimates."),
    36,
    395,
    10,
    muted
  )
  text("Listening notes", 36, 431, 16, ink, 700)
  studioNotes(song).slice(0, 3).forEach((a, j) => {
    text(fmt(a.at) + "     " + a.title, 36, 455 + j * 58, 10, purple, 700)
    para(a.text, 471 + j * 58, 2)
  })
  text("Recording references", 36, 645, 16, ink, 700)
  if (!matches.length) text("No other recordings analyzed in this selection.", 36, 672, 10, muted)
  matches.forEach((m, j) =>
    text(
      m.mode + "   ·   " + m.score + "/100   ·   " + m.item.track.title + "   /   " + fmt(m.at),
      36,
      669 + j * 17,
      10,
      muted
    )
  )
  if (song.voice)
    text(
      (song.method === "Demucs" ? "Vocal estimate" : "Foreground estimate") +
        "   ·   " +
        range(song.voice) +
        "   /   " +
        song.voice.hz +
        " Hz median   /   " +
        song.voice.attacks +
        " attacks per second",
      36,
      721,
      9,
      purple,
      600
    )
  if (song.reading) {
    text("AI interpretation", 36, 740, 12, purple, 700)
    para(
      [...song.reading.genres, ...song.reading.moods, song.reading.vocal, song.reading.theme].join(" · "),
      757,
      3
    )
  } else
    para(
      "Local analysis. The ring follows energy clockwise. The highlighted waveform marks a high-energy passage. Match scores describe audio similarity and creative fit.",
      742,
      3
    )
  text("PRIVATE REPORT     /     HACKSTAGE", 36, 818, 8, purple, 700)
  const jpg = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PDF failed"))), "image/jpeg", 0.96)
  )
  const url = URL.createObjectURL(
    imagePdf(new Uint8Array(await jpg.arrayBuffer()), canvas.width, canvas.height)
  )
  const a = document.createElement("a")
  a.href = url
  a.download = song.track.title.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 70) + " - Music DNA.pdf"
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
