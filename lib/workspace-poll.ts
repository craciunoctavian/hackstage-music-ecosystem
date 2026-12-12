import { ReviewError, reviewRequest } from "./review-client"
import type { ReviewWorkspace } from "./review"

type Listener = {
  playback?: boolean
  ready?: (workspace: ReviewWorkspace) => void
  failed: (error: unknown) => void
}

const feeds = new Map<string, ReturnType<typeof createFeed>>()

// One live access check per account/project pair, never a cache of permissions.
// The persistent player can outlive the workspace and must poll even when hidden.
export function watchWorkspace(accountId: string, projectId: string, listener: Listener) {
  const key = JSON.stringify([accountId, projectId])
  let feed = feeds.get(key)
  if (!feed) {
    feed = createFeed(accountId, projectId, () => feeds.delete(key))
    feeds.set(key, feed)
  }
  return feed.subscribe(listener)
}

function createFeed(accountId: string, projectId: string, dispose: () => void) {
  const listeners = new Set<Listener>()
  let initial: number | undefined
  let pending: Promise<void> | undefined
  let controller: AbortController | undefined
  let dirty = false

  async function run(task: AbortController) {
    try {
      do {
        dirty = false
        try {
          const value = await reviewRequest<ReviewWorkspace>(
            accountId, "workspace", { projectId }, task.signal,
          )
          if (task.signal.aborted) return
          if (value?.project?.id !== projectId || !Array.isArray(value.versions))
            throw new ReviewError(502, "Could not verify workspace access.")
          if (!dirty) for (const listener of listeners) listener.ready?.(value)
        } catch (error) {
          if (task.signal.aborted) return
          // Even a read started before a write must still report loss of access.
          for (const listener of listeners) listener.failed(error)
        }
      } while (dirty && !task.signal.aborted)
    } finally {
      if (controller === task) {
        controller = undefined
        pending = undefined
      }
    }
  }

  function refresh(afterWrite = false) {
    if (!listeners.size) return Promise.resolve()
    clearTimeout(initial)
    initial = undefined
    if (pending) {
      // Coalesce writes behind the current check. Its pre-write data is stale.
      if (afterWrite) dirty = true
      return pending
    }
    controller = new AbortController()
    pending = run(controller)
    return pending
  }

  function check() {
    if (!document.hidden || [...listeners].some(listener => listener.playback)) void refresh()
  }

  function visible() {
    if (!document.hidden) void refresh()
  }

  const timer = window.setInterval(check, 10000)
  window.addEventListener("focus", visible)
  document.addEventListener("visibilitychange", visible)

  function subscribe(listener: Listener) {
    listeners.add(listener)
    if (!pending && initial === undefined) initial = window.setTimeout(() => void refresh(), 0)
    return {
      refresh,
      revoke(error: unknown) {
        // Denied writes and waveform requests invalidate any delayed read.
        clearTimeout(initial)
        initial = undefined
        controller?.abort()
        controller = undefined
        pending = undefined
        for (const subscriber of listeners) subscriber.failed(error)
      },
      unsubscribe() {
        listeners.delete(listener)
        if (listeners.size) return
        controller?.abort()
        clearTimeout(initial)
        clearInterval(timer)
        window.removeEventListener("focus", visible)
        document.removeEventListener("visibilitychange", visible)
        dispose()
      },
    }
  }
  return { subscribe }
}
