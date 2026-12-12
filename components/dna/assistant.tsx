"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowUp, Play, Sparkles, LockKeyhole, X } from "lucide-react"
import { fmt, isReferenceQuestion, localReply, range, type Match, type Reading } from "@/lib/dna/insights"
import type { Slice } from "@/lib/dna/signal"
import { monoAudio } from "@/lib/dna/browser"
import type { Entry } from "./session"

type Props = {
  song: Entry
  part: Slice
  matches: Match[]
  search: (query: string) => Match[]
  listen: (match: Match) => void
  jump: (at: number) => void
  save: (value: Reading | undefined) => void
}
type Turn = { question: string; text: string; at: number | null; source: string; match?: Match }
async function request(body: ArrayBuffer | string, signal: AbortSignal) {
  const audio = typeof body !== "string"
  const res = await fetch("/api/music-dna", {
    method: "POST",
    signal,
    body,
    headers: {
      "Content-Type": audio ? "audio/wav" : "application/json",
      "x-dna-consent": audio ? "audio" : "question",
    },
  })
  if (!res.ok) {
    const error = await res.json().catch(() => ({}))
    throw new Error(error.error || "AI service unavailable. Try a shorter recording.")
  }
  return res.json()
}

export function Assistant({ song, part, matches, search, listen, jump, save }: Props) {
  const [enabled, setEnabled] = useState(false)
  const [chat, setChat] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState("")
  const [question, setQuestion] = useState("")
  const [turns, setTurns] = useState<Turn[]>([])
  const [error, setError] = useState("")
  const pending = useRef<AbortController | null>(null)
  const d = song.dna
  useEffect(() => {
    const t = new AbortController()
    fetch("/api/music-dna", { signal: t.signal, cache: "no-store" })
      .then((r) => r.json())
      .then((x) => {
        if (!t.signal.aborted) setEnabled(!!x.enabled)
      })
      .catch(() => {})
    return () => {
      t.abort()
      pending.current?.abort()
    }
  }, [])
  function cancel() {
    pending.current?.abort()
    pending.current = null
    setBusy("")
    setConfirm(false)
  }
  async function enrich() {
    const t = new AbortController()
    pending.current = t
    setBusy("Interpreting the recording…")
    setConfirm(false)
    setError("")
    try {
      const data: Reading = await request(await monoAudio(song.track, t.signal), t.signal)
      if (!t.signal.aborted) save(data)
    } catch (e) {
      if (!t.signal.aborted) setError((e as Error).message)
    } finally {
      if (!t.signal.aborted) setBusy("")
    }
  }
  async function ask(raw: string) {
    const q = raw.trim()
    if (!q || busy) return
    setQuestion("")
    setError("")
    if (isReferenceQuestion(q)) {
      const ranked = search(q)
      const reply = localReply(q, d, part, ranked, song)
      const hit = ranked[0]
      const turn: Turn = {
        question: q,
        source: "Local search",
        text: reply.text,
        at: hit?.at ?? null,
        match: hit,
      }
      setTurns((old) => [...old.slice(-11), turn])
      return
    }
    let answer: Turn = { question: q, source: "Local guide", ...localReply(q, d, part, matches, song) }
    const t = new AbortController()
    pending.current = t
    if (chat) {
      setBusy("Checking your analysis…")
      try {
        const context = {
          question: q,
          duration: d.duration,
          tempo: d.tempo,
          alternate: d.alternate,
          key: d.key,
          rmsDbfs: d.rms,
          peakDbfs: d.peak,
          peakAt: d.peakAt,
          sideRatio: d.width,
          stereoCorrelation: d.correlation,
          integratedLUFS: d.meters.integrated,
          estimatedTruePeakDBTP: d.meters.truePeak,
          truePeakAt: d.meters.truePeakAt,
          loudest3sAt: d.meters.shortAt,
          separationMethod: song.method,
          estimatedStem: song.voice ? { ...song.voice, curves: undefined, detail: { ...song.voice.detail, windows: undefined } } : undefined,
          preview: d.preview,
          section: part,
          summary: d.summary,
          changes: d.changes,
          reading: song.reading,
          previous: turns
            .filter((x) => x.source !== "Local search")
            .slice(-2)
            .map(({ question, text }) => ({ question, text: text.slice(0, 350) })),
        }
        const data = await request(JSON.stringify(context), t.signal)
        const times = [
          0,
          part.start,
          d.preview.start,
          d.peakAt,
          d.meters.truePeakAt,
          d.meters.shortAt,
          song.voice?.upperAt,
          ...d.changes,
          ...(song.reading?.sections.map((s) => s.start) ?? []),
        ]
        answer = {
          question: q,
          source: "Gemini",
          text: data.text,
          at: times.includes(data.at) ? data.at : null,
        }
      } catch (e) {
        if (!t.signal.aborted) setError((e as Error).message + " Showing the local guide.")
      } finally {
        if (!t.signal.aborted) setBusy("")
      }
    }
    if (!t.signal.aborted) setTurns((old) => [...old.slice(-11), answer])
  }
  return (
    <div className="dn-box dn-assistant" id="dn-assistant">
      <div className="dn-row">
        <h2>
          <Sparkles />
          Ask Music DNA
        </h2>
        <small>{range(part)}</small>
      </div>
      <p>
        {chat
          ? "AI chat uses this version’s results. Audio stays local unless you send the recording separately."
          : "Local guide · Ask about tempo, peaks, bass, matches or a 15-second cut in Romanian or English."}
      </p>
      <div className="dn-actions">
        {["Cum e basul aici?", "Cum e vocea?", "Caut un flow rapid", "Caut un artist pentru refren", "Find a preview", "Check my mix"].map(
          (q) => (
            <button key={q} className="dn-chip" disabled={!!busy} onClick={() => ask(q)}>
              {q}
            </button>
          )
        )}
      </div>
      <div aria-live="polite">
        {turns.map((t, i) => (
          <div className="dn-turn" key={i}>
            <b>{t.question}</b>
            <p>{t.text}</p>
            <div className="dn-actions">
              <small>{t.source}</small>
              {t.at !== null && (
                <button className="dn-link" onClick={() => (t.match ? listen(t.match) : jump(t.at!))}>
                  <Play />
                  {fmt(t.at)}
                </button>
              )}
            </div>
          </div>
        ))}
        {busy && (
          <div className="dn-actions">
            {busy}
            <button onClick={cancel} className="dn-link">
              <X />
              Cancel
            </button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <form
        className="dn-input"
        onSubmit={(e) => {
          e.preventDefault()
          void ask(question)
        }}
      >
        <input
          aria-label="Ask about this track"
          placeholder="Ask about this recording…"
          value={question}
          maxLength={600}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button aria-label="Send question" disabled={!question.trim() || !!busy}>
          <ArrowUp />
        </button>
      </form>
      {enabled ? (
        <div className="dn-cloud">
          <label>
            <input
              type="checkbox"
              checked={chat}
              onChange={(e) => {
                cancel()
                setTurns([])
                setChat(e.target.checked)
              }}
            />{" "}
            Send questions, recent chat, measurements and this song’s existing AI notes to Gemini
          </label>
          {song.reading ? (
            <button
              className="dn-link"
              onClick={() => {
                cancel()
                save(undefined)
                setChat(false)
                setTurns([])
              }}
            >
              Clear AI results and stop sharing
            </button>
          ) : !confirm ? (
            <button className="dn-link" disabled={!!busy} onClick={() => setConfirm(true)}>
              Analyze vocals, lyrics & emotion with Gemini…
            </button>
          ) : (
            <div>
              <p>
                Send the full mono recording of “{song.track.title}” to Gemini for this analysis only? Only
                send recordings you can share. A request already sent cannot be recalled.
              </p>
              <div className="dn-actions">
                <button className="dn-btn primary" onClick={enrich}>
                  Send this version
                </button>
                <button className="dn-btn" onClick={cancel}>
                  Keep local
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <small className="dn-safe">
          <LockKeyhole />
          Offline guidance · Set a server Gemini key for optional AI interpretation.
        </small>
      )}
    </div>
  )
}
