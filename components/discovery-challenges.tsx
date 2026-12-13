"use client"

import { useId } from "react"
import { Check, Headphones, LockKeyhole, Pause, Play, Vote } from "lucide-react"
import {
  challenges,
  discoveryCatalog,
  parseDiscoveryState,
  type DiscoverySong,
  type DiscoveryState,
} from "@/lib/discovery"
import { artists } from "@/lib/music"
import { Cover } from "./tracks"
import { Button } from "./ui/button"

export function DiscoveryChallenges({ state, onVote, onPreview, activeTrackId, playing }: {
  state: DiscoveryState
  onVote: (challengeId: string, trackId: number) => void
  onPreview: (song: DiscoverySong) => void
  activeTrackId: number | null
  playing: boolean
}) {
  const id = useId()
  const local = parseDiscoveryState(state)
  const startedIds = new Set(local.events.filter(event => event.type === "hook_start").map(event => event.trackId))

  return (
    <section aria-labelledby={`${id}-heading`} className="min-w-0 space-y-5 rounded-2xl border border-white/10 bg-gradient-to-br from-primary/10 to-white/[0.02] p-4 sm:p-6">
      <div className="space-y-2">
        <h2 id={`${id}-heading`} className="flex items-center gap-2 text-xl font-semibold tracking-tight"><Vote aria-hidden="true" className="size-5 text-primary-light" />Discovery challenges</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">Compare synthetic public demos, then choose a favorite. One immutable browser-local vote per challenge, not a community poll.</p>
        <p className="text-xs text-muted-foreground">A local sample comparison, not an artist release decision or live campaign. No global totals.</p>
      </div>

      {challenges.length ? <div className="space-y-4">
        {challenges.map(challenge => {
          const candidates = challenge.trackIds.flatMap(trackId => {
            const song = discoveryCatalog.find(item => item.track.id === trackId)
            return song ? [song] : []
          })
          const hasVoted = Object.hasOwn(local.votes, challenge.id)
          const selected = candidates.find(song => song.track.id === local.votes[challenge.id])
          const previewedCount = candidates.filter(song => startedIds.has(Number(song.track.id))).length
          const readyToVote = candidates.length >= 2 && candidates.length === challenge.trackIds.length && previewedCount === candidates.length
          const helpId = `${id}-${challenge.id}-help`

          return <article key={challenge.id} aria-labelledby={`${id}-${challenge.id}-title`} className="space-y-4 rounded-xl border border-white/10 bg-black/20 p-3 sm:p-4">
            <div className="space-y-1.5">
              <h3 id={`${id}-${challenge.id}-title`} className="font-semibold">{challenge.title}</h3>
              <p className="text-sm text-muted-foreground">{challenge.description}</p>
            </div>
            {candidates.length ? <ul className="space-y-2">
              {candidates.map((song, index) => {
                const trackId = Number(song.track.id)
                const active = activeTrackId === trackId && playing
                const chosen = hasVoted && local.votes[challenge.id] === trackId
                const started = startedIds.has(trackId)

                return <li key={trackId} className={`space-y-3 rounded-xl border p-3 ${chosen ? "border-primary-light/50 bg-primary/15" : "border-white/10 bg-white/[0.02]"}`}>
                  <div className="flex items-center gap-3">
                    <span className="block size-12 shrink-0"><Cover track={song.track} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-primary-light">Option {index + 1} · {song.genre}</p>
                      <h4 className="break-words text-sm font-semibold">{song.track.title}</h4>
                      <p className="text-xs text-muted-foreground">{artists[song.track.credits[0]].name} · {Math.round(song.hook.duration)}s preview</p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button type="button" variant="outline" className="min-h-11 px-3 text-xs" aria-pressed={active} aria-label={`${active ? "Pause" : "Preview"} ${song.track.title}`} onClick={() => onPreview(song)}>
                      {active ? <Pause aria-hidden="true" size={15} /> : <Play aria-hidden="true" size={15} />}{active ? "Pause" : "Preview"}
                    </Button>
                    <Button type="button" variant={chosen ? "default" : "ghost"} className="min-h-11 px-3 text-xs disabled:opacity-70" disabled={hasVoted || !readyToVote} aria-pressed={chosen} aria-label={`${chosen ? "Your locked vote" : "Vote"}: ${song.track.title}`} aria-describedby={helpId} onClick={() => {
                      if (!hasVoted && readyToVote) onVote(challenge.id, trackId)
                    }}>
                      {chosen ? <Check aria-hidden="true" size={15} /> : <Vote aria-hidden="true" size={15} />}{chosen ? "Your vote" : hasVoted ? "Vote locked" : "Choose this"}
                    </Button>
                  </div>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {started ? <Check aria-hidden="true" size={13} className="text-primary-light" /> : <Headphones aria-hidden="true" size={13} />}{started ? "Preview start recorded locally" : "Preview before choosing"}
                  </p>
                </li>
              })}
            </ul> : <p className="rounded-lg border border-dashed border-white/15 p-3 text-sm text-muted-foreground">No public demo candidates are available for this comparison.</p>}
            <p id={helpId} role="status" className="flex items-start gap-2 text-xs text-muted-foreground">
              {hasVoted ? <LockKeyhole aria-hidden="true" size={14} className="mt-0.5 text-primary-light" /> : <Headphones aria-hidden="true" size={14} className="mt-0.5" />}
              <span>{hasVoted
                ? `Your local choice: ${selected?.track.title ?? "recorded"}. This vote cannot be changed in this browser’s current records.`
                : readyToVote
                  ? "All preview starts recorded. Choose once; your vote cannot be changed."
                  : `Start each preview before voting (${previewedCount}/${candidates.length} recorded). Playback must actually start; pressing preview alone does not count.`}</span>
            </p>
          </article>
        })}
      </div> : <p className="rounded-xl border border-dashed border-white/15 p-4 text-sm text-muted-foreground">No sample challenges are available right now.</p>}
    </section>
  )
}
