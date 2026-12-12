import type { Track } from "./music"
import { comparisonPosition } from "./review"

export type ReviewPlaybackOptions = {
  at?: number
  end?: number
  preservePosition?: boolean
  autoplay?: boolean
  previewGain?: number
}

// Operates on the Hub's one audio element; decoding a waveform never plays a second stream.
export function switchReviewAudio(
  audio: HTMLAudioElement,
  track: Pick<Track, "src" | "duration">,
  options: ReviewPlaybackOptions = {},
  onError: (message: string) => void = () => {},
) {
  let position =
    options.at ?? (options.preservePosition ? audio.currentTime : 0)
  let resume =
    options.autoplay ?? (options.preservePosition ? !audio.paused : true)
  let end =
    options.end !== undefined && Number.isFinite(options.end)
      ? Math.max(0, Math.min(options.end, track.duration))
      : null
  const sameSource = audio.getAttribute("src") === track.src
  let cancelled = false
  let loaded = false
  let failed = false
  let request = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const ownsSource = () =>
    !cancelled && audio.getAttribute("src") === track.src
  function cleanupMetadata() {
    clearTimeout(timer)
    audio.removeEventListener("loadedmetadata", ready)
    audio.removeEventListener("error", mediaError)
  }
  function cleanup() {
    cleanupMetadata()
    audio.removeEventListener("timeupdate", bound)
  }
  function cancel() {
    cancelled = true
    request++
    cleanup()
  }
  function fail(
    message = "This mix is unavailable. Refresh the project to check access, then retry playback.",
  ) {
    if (!ownsSource() || failed) return
    failed = true
    resume = false
    request++
    cleanup()
    audio.pause()
    onError(message)
  }
  function mediaError() {
    if (audio.error) fail()
  }
  function seek(time: number) {
    const duration = Number.isFinite(audio.duration)
      ? Math.min(audio.duration, track.duration)
      : track.duration
    try {
      audio.currentTime = comparisonPosition(time, duration * 1000)
      return true
    } catch {
      fail("Could not seek to the selected passage. Retry playback.")
      return false
    }
  }
  function play() {
    const attempt = ++request
    void audio.play().catch((error) => {
      if (
        ownsSource() &&
        attempt === request &&
        error?.name !== "AbortError"
      ) {
        resume = false
        audio.pause()
        onError("Playback failed. Try playing the mix again.")
      }
    })
  }
  function bound() {
    if (!ownsSource() || !loaded || end === null || audio.currentTime < end)
      return
    const endpoint = end
    end = null
    resume = false
    request++
    audio.pause()
    seek(endpoint)
    audio.removeEventListener("timeupdate", bound)
  }
  function ready() {
    if (!ownsSource() || loaded || failed || audio.readyState < 1) return
    cleanupMetadata()
    loaded = true
    if (!seek(position)) return
    if (end !== null && audio.currentTime >= end) bound()
    else if (resume) play()
  }
  function load() {
    if (end !== null) audio.addEventListener("timeupdate", bound)
    audio.addEventListener("loadedmetadata", ready)
    audio.addEventListener("error", mediaError)
    timer = setTimeout(() => fail(), 20000)
    audio.src = track.src
    audio.load()
  }

  // Pending metadata temporarily pauses/resets the element, not the user's intent.
  cancel.position = () => (loaded ? audio.currentTime : position)
  cancel.paused = () => (loaded ? audio.paused : !resume)
  cancel.toggle = () => {
    if (!ownsSource()) return
    if (failed) {
      position = cancel.position()
      failed = loaded = false
      resume = true
      load()
    } else if (!loaded) resume = !resume
    else if (!audio.paused) {
      resume = false
      request++
      audio.pause()
    } else {
      resume = true
      play()
    }
  }
  cancel.seek = (time: number) => {
    if (!ownsSource() || failed || !Number.isFinite(time)) return
    position = comparisonPosition(time, track.duration * 1000)
    if (loaded && seek(position)) bound()
  }

  audio.pause()
  if (end !== null) audio.addEventListener("timeupdate", bound)
  if (sameSource && !audio.error && audio.readyState >= 1) ready()
  else load()
  return cancel
}
