import { ConnectError, connectRequest } from "./connect-client"
import type { ConnectAlerts, ConnectInbox } from "./connect"

type Resources = { inbox: ConnectInbox; alerts: ConnectAlerts }
type Resource = keyof Resources
type Handlers = {
  [K in Resource]?: (value: Resources[K], signal: AbortSignal) => void
}
type Listener = Handlers & {
  failed: (resource: Resource, error: unknown, denied: boolean) => void
}

const accounts = new Map<string, ReturnType<typeof createFeed>>()
const resources = ["inbox", "alerts"] as const

// Only live subscribers share reads. Never replay a protected response to a
// new screen, even for the same account. Writes go directly to the API.
function createFeed(accountId: string) {
  const listeners = new Set<Listener>()
  let batch: AbortController | null = null
  const pending = new Set<Resource>()
  const wanted = new Set<Resource>()
  let start: number | undefined
  let waking = false

  function cancel() {
    clearTimeout(start)
    start = undefined
    wanted.clear()
    batch?.abort()
    batch = null
    pending.clear()
    waking = false
  }

  async function read<K extends Resource>(resource: K, task: AbortController) {
    pending.add(resource)
    try {
      const result = await connectRequest<Resources[K]>(accountId, resource, {}, task.signal)
      if (task.signal.aborted) return
      for (const listener of listeners) {
        const handlers: Handlers = listener
        handlers[resource]?.(result, task.signal)
      }
    } catch (error) {
      if (task.signal.aborted) return
      const denied = error instanceof ConnectError && [401, 403, 404].includes(error.status)
      // A late sibling must never restore data after loss of access.
      if (denied) cancel()
      for (const listener of listeners) {
        if (denied || listener[resource]) listener.failed(resource, error, denied)
      }
    } finally {
      if (batch === task) {
        pending.delete(resource)
        if (!pending.size) {
          batch = null
          waking = false
        }
      }
    }
  }

  function load(keys: readonly Resource[]) {
    if (document.hidden) return
    for (const key of keys) {
      wanted.delete(key)
      if (pending.has(key) || !Array.from(listeners).some(listener => listener[key])) continue
      batch ??= new AbortController()
      void read(key, batch)
    }
  }

  function schedule() {
    if (!wanted.size || start !== undefined) return
    start = window.setTimeout(() => {
      start = undefined
      load([...wanted])
    }, 0)
  }

  function subscribe(listener: Listener) {
    listeners.add(listener)
    for (const key of resources) {
      if (listener[key] && !pending.has(key)) wanted.add(key)
    }
    // Batch mounts in the same commit, including the Strict Mode probe.
    schedule()
    return () => {
      listeners.delete(listener)
      if (listeners.size) return
      cancel()
      clearInterval(timer)
      window.removeEventListener("focus", wake)
      window.removeEventListener("connect-changed", invalidate)
      document.removeEventListener("visibilitychange", wake)
      accounts.delete(accountId)
    }
  }

  function wake() {
    if (document.hidden) return cancel()
    if (waking) return
    cancel()
    waking = true
    load(resources)
  }

  function changed() {
    // Drop all pre-write reads immediately, then issue one refresh for a
    // burst of completed writes and any screens mounted by the navigation.
    cancel()
    for (const key of resources) wanted.add(key)
    schedule()
  }

  function invalidate(event: Event) {
    const owner = (event as CustomEvent<string>).detail
    if (owner && owner !== accountId) return
    cancel()
    load(resources)
  }

  const timer = window.setInterval(() => {
    if (!pending.size) load(resources)
  }, 10000)
  window.addEventListener("focus", wake)
  window.addEventListener("connect-changed", invalidate)
  document.addEventListener("visibilitychange", wake)
  return { subscribe, load, changed }
}

export function watchConnect(accountId: string, listener: Listener) {
  let feed = accounts.get(accountId)
  if (!feed) {
    feed = createFeed(accountId)
    accounts.set(accountId, feed)
  }
  return feed.subscribe(listener)
}

export function refreshConnect(accountId: string, resource: Resource) {
  accounts.get(accountId)?.load([resource])
}

export function connectChanged(accountId: string) {
  accounts.get(accountId)?.changed()
}
