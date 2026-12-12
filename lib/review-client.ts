import type { Track } from "./music"
import type { ReviewProject, ReviewVersion } from "./review"

export class ReviewError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = "ReviewError"
    this.status = status
  }
}

export async function reviewRequest<T>(accountId: string, action: string, values: object = {}, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/review", {
    method: "POST", cache: "no-store", signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...values, accountId, action }),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    if (response.status === 401 && !signal?.aborted && typeof window !== "undefined") window.dispatchEvent(new Event("hub-session"))
    throw new ReviewError(response.status, typeof data?.error === "string" ? data.error : "Couldn’t load this review.")
  }
  return data as T
}

export function reviewTrack(project: ReviewProject, version: ReviewVersion): Track {
  return {
    id: "review:" + version.id,
    src: "/api/review/audio/" + version.id,
    title: project.title + " · v" + version.version_no,
    duration: version.duration_ms / 1000,
    credits: [], cover: "/art/6.webp",
    reviewProjectId: project.id, reviewVersionId: version.id,
  }
}
