"use client"

import { useId, useState } from "react"
import { Activity, BarChart3, Download, ShieldCheck } from "lucide-react"
import { discoveryCatalog, discoveryInsights, parseDiscoveryState, type DiscoveryEvent, type DiscoveryState } from "@/lib/discovery"
import { artists } from "@/lib/music"
import { Cover } from "./tracks"
import { Button } from "./ui/button"

const eventLabels: Record<DiscoveryEvent["type"], string> = {
  hook_start: "Preview started",
  hook_complete: "Preview completed",
  save: "Save action",
  share: "Share action",
  full_song: "Full song clicked",
  follow: "Follow action",
  skip: "Skip action",
  vote: "Vote action",
}

function eventTime(value: string) {
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium", timeStyle: "short", timeZone: "UTC",
  }).format(new Date(value)) + " UTC"
}

export function DiscoveryInsights({ state }: { state: DiscoveryState }) {
  const id = useId()
  const [exportError, setExportError] = useState("")
  // Use the same validated, latest-1,000-event window for counts, activity, and export.
  const local = parseDiscoveryState(state)
  const insights = discoveryInsights(local)
  const rows = insights.flatMap(insight => {
    const song = discoveryCatalog.find(item => item.track.id === insight.trackId)
    return song ? [{ song, insight }] : []
  })
  const totals = insights.reduce((sum, insight) => ({
    starts: sum.starts + insight.starts,
    completions: sum.completions + insight.completions,
    saves: sum.saves + insight.saves,
    shares: sum.shares + insight.shares,
    fullSongClicks: sum.fullSongClicks + insight.fullSongClicks,
    follows: sum.follows + insight.follows,
    skips: sum.skips + insight.skips,
    votes: sum.votes + insight.votes,
  }), { starts: 0, completions: 0, saves: 0, shares: 0, fullSongClicks: 0, follows: 0, skips: 0, votes: 0 })
  const completionRate = totals.starts ? Math.min(1, totals.completions / totals.starts) : 0
  const recentEvents = local.events.slice(-8).reverse()
  const summaries = [
    ["Preview starts", totals.starts],
    ["Completions", totals.completions],
    ["Completion rate", totals.starts ? `${Math.round(completionRate * 100)}%` : "—"],
    ["Save actions", totals.saves],
    ["Share actions", totals.shares],
    ["Full song clicks", totals.fullSongClicks],
    ["Vote events", totals.votes],
    ["Events retained", `${local.events.length} / 1,000`],
  ] as const

  function exportEvents() {
    setExportError("")
    try {
      const payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        scope: "This browser's sample telemetry for synthetic public demos only. Not a community aggregate, unique audience count, or artist dashboard.",
        retention: { maxEvents: 1000, retainedEvents: local.events.length },
        completionRateDefinition: "min(1, preview completions / preview starts); 0 when no starts. Event counts, not verified listening sessions.",
        totals: { ...totals, completionRate },
        tracks: rows.map(({ song, insight }) => ({
          ...insight, title: song.track.title, primaryArtist: artists[song.track.credits[0]].name,
        })),
        events: local.events.map(({ id, trackId, type, at }) => ({ id, trackId, type, at })),
      }
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }))
      const link = document.createElement("a")
      link.href = url
      link.download = "hackstage-discovery-events.json"
      document.body.appendChild(link)
      try { link.click() }
      finally {
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } catch {
      setExportError("Could not download the event export. Please try again in this browser.")
    }
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="min-w-0 space-y-5 rounded-2xl border border-white/10 bg-gradient-to-br from-primary/10 to-white/[0.02] p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <h2 id={`${id}-heading`} className="flex items-center gap-2 text-xl font-semibold tracking-tight"><BarChart3 aria-hidden="true" className="size-5 text-primary-light" />Discovery insights</h2>
          <p className="max-w-2xl text-sm text-muted-foreground">Only this browser’s sample telemetry. Not real community aggregates or an artist dashboard.</p>
        </div>
        <Button type="button" variant="outline" onClick={exportEvents}><Download aria-hidden="true" size={16} />Export events</Button>
      </div>
      <p className="flex items-start gap-2 rounded-xl border border-primary-light/20 bg-primary/10 p-3 text-xs text-muted-foreground"><ShieldCheck aria-hidden="true" size={16} className="mt-0.5 text-primary-light" /><span>Public demo activity only. No private tracks, account details, or concert notes are shown or exported here. No external analytics.</span></p>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {summaries.map(([label, value]) => <div key={label} className="min-w-0 rounded-xl border border-white/10 bg-black/15 p-3">
          <dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words text-xl font-semibold tabular-nums text-primary-light">{value}</dd>
        </div>)}
      </dl>
      <p id={`${id}-metrics-help`} className="text-xs text-muted-foreground">Latest 1,000 valid local events only. Completion rate = preview completions ÷ starts, capped at 100%; — means no starts. Counts are actions, not unique listeners or verified listening sessions. Shares and full song clicks do not confirm delivery or a full listen.</p>
      {exportError && <p role="alert" className="text-sm text-rose-300">{exportError}</p>}
      {!local.events.length && <p className="rounded-xl border border-dashed border-white/15 p-4 text-sm text-muted-foreground">No sample activity recorded yet. Start a preview or take a discovery action to see local events here.</p>}

      <div className="space-y-3">
        <h3 id={`${id}-tracks-heading`} className="font-semibold">Per-track activity</h3>
        <div role="region" aria-labelledby={`${id}-tracks-heading`} tabIndex={0} className="max-w-full overflow-x-auto rounded-xl border border-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-light">
          <table className="w-full min-w-[860px] text-left text-xs tabular-nums" aria-describedby={`${id}-metrics-help`}>
            <caption className="sr-only">Public demo activity in this browser’s retained event window. Scroll horizontally to view all metrics.</caption>
            <thead className="border-b border-white/10 bg-white/5 text-muted-foreground">
              <tr>{["Track / primary artist", "Starts", "Completions", "Saves", "Shares", "Full clicks", "Votes", "Completion rate"].map((heading, index) => <th key={heading} scope="col" className={`px-3 py-3 font-medium ${index ? "text-right" : "text-left"}`}>{heading}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {rows.map(({ song, insight }) => <tr key={insight.trackId} className="bg-black/10">
                <th scope="row" className="px-3 py-3 font-normal">
                  <span className="flex items-center gap-3"><span className="block size-9 shrink-0"><Cover track={song.track} /></span><span><span className="block font-medium text-white">{song.track.title}</span><span className="block text-muted-foreground">{artists[song.track.credits[0]].name}</span></span></span>
                </th>
                {[insight.starts, insight.completions, insight.saves, insight.shares, insight.fullSongClicks, insight.votes, insight.starts ? `${Math.round(insight.completionRate * 100)}%` : "—"].map((value, index) => <td key={index} className="px-3 py-3 text-right text-muted-foreground">{value}</td>)}
              </tr>)}
            </tbody>
            <tfoot className="border-t border-white/15 bg-primary/10 font-semibold">
              <tr><th scope="row" className="px-3 py-3">Local totals</th>{[totals.starts, totals.completions, totals.saves, totals.shares, totals.fullSongClicks, totals.votes, totals.starts ? `${Math.round(completionRate * 100)}%` : "—"].map((value, index) => <td key={index} className="px-3 py-3 text-right text-primary-light">{value}</td>)}</tr>
            </tfoot>
          </table>
        </div>
        <p className="text-xs text-muted-foreground">Scroll the table for all metrics. Also retained: {totals.follows} follow events and {totals.skips} skip events. Vote counts reflect telemetry events, not poll standings.</p>
      </div>

      <div className="space-y-3 border-t border-white/10 pt-4">
        <h3 className="flex items-center gap-2 font-semibold"><Activity aria-hidden="true" size={17} className="text-primary-light" />Recent local events</h3>
        {recentEvents.length ? <ol className="space-y-2">
          {recentEvents.map(event => {
            const song = discoveryCatalog.find(item => item.track.id === event.trackId)
            if (!song) return null
            return <li key={event.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-lg bg-white/[0.03] px-3 py-2">
              <p className="min-w-0 break-words text-xs"><span className="font-medium text-primary-light">{eventLabels[event.type]}</span> · {song.track.title}</p>
              <time dateTime={event.at} className="text-xs text-muted-foreground">{eventTime(event.at)}</time>
            </li>
          })}
        </ol> : <p className="text-sm text-muted-foreground">Your recent local events will appear here.</p>}
        <p className="text-xs text-muted-foreground">Showing the latest {recentEvents.length} retained events. JSON exports include the full retained window, without sending it anywhere.</p>
      </div>
    </section>
  )
}
