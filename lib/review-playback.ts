import type { Track } from "./music"
import { comparisonPosition } from "./review"

export type ReviewPlaybackOptions = { at?: number; preservePosition?: boolean; autoplay?: boolean; previewGain?: number }

// Operates on the Hub's one audio element; decoding a waveform never plays a second stream.
export function switchReviewAudio(
  audio: HTMLAudioElement,
  track: Pick<Track, "src" | "duration">,
  options: ReviewPlaybackOptions = {},
  onError: (message: string) => void = () => {},
) {
  const position = options.at ?? (options.preservePosition ? audio.currentTime : 0)
  const resume = options.autoplay ?? (options.preservePosition ? !audio.paused : true)
  const sameSource = audio.getAttribute("src") === track.src
  let cancelled = false
  let timer: ReturnType<typeof setTimeout> | undefined
  function cleanup() {
    clearTimeout(timer)
    audio.removeEventListener("loadedmetadata", ready)
    audio.removeEventListener("error", failed)
  }
  function cancel() {
    cancelled = true
    cleanup()
  }
  function failed() {
    cleanup()
    if (!cancelled) onError("This mix is unavailable. Refresh the project to check access, then retry playback.")
  }
  function ready() {
    cleanup()
    if (cancelled) return
    const duration = Number.isFinite(audio.duration) ? Math.min(audio.duration, track.duration) : track.duration
    audio.currentTime = comparisonPosition(position, duration * 1000)
    if (resume) void audio.play().catch(error => {
      if (!cancelled && error?.name !== "AbortError") onError("Playback failed. Try playing the mix again.")
    })
  }
  audio.pause()
  if (sameSource && audio.readyState >= 1) ready()
  else {
    audio.addEventListener("loadedmetadata", ready, { once: true })
    audio.addEventListener("error", failed, { once: true })
    timer = setTimeout(failed, 20000)
    audio.src = track.src
    audio.load()
  }
  return cancel
}
