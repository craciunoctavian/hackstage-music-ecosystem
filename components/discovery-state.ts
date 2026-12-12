"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { discoveryStorageKey, emptyDiscoveryState, parseDiscoveryState, type DiscoveryState } from "@/lib/discovery"

// Write from user/media actions, not a persistence effect: mounting or changing
// accounts must never overwrite a passport before its stored value is loaded.
export function useDiscoveryState(accountId?: string) {
  const key = discoveryStorageKey(accountId)
  const latest = useRef(emptyDiscoveryState())
  const ready = useRef(false)
  const [state, setState] = useState<DiscoveryState | null>(null)
  const [storageError, setStorageError] = useState("")

  useEffect(() => {
    function restore() {
      try {
        const saved = localStorage.getItem(key)
        latest.current = parseDiscoveryState(saved ? JSON.parse(saved) : null)
        setStorageError("")
      } catch {
        latest.current = emptyDiscoveryState()
        setStorageError("Couldn’t read your local discovery records. New changes may only last for this session.")
      }
      ready.current = true
      setState(latest.current)
    }
    const frame = requestAnimationFrame(restore)
    const changed = (event: StorageEvent) => {
      if (event.key === key || event.key === null) restore()
    }
    window.addEventListener("storage", changed)
    return () => {
      ready.current = false
      cancelAnimationFrame(frame)
      window.removeEventListener("storage", changed)
    }
  }, [key])

  const change = useCallback((update: (old: DiscoveryState) => DiscoveryState) => {
    if (!ready.current) return
    const next = update(latest.current)
    if (next === latest.current) return
    latest.current = next
    setState(next)
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setStorageError("")
    } catch {
      setStorageError("Storage is unavailable or full. These discovery changes only last for this session.")
    }
  }, [key])

  return { state, change, storageError }
}
