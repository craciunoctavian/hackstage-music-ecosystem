"use client"

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"
import type { Recording } from "@/lib/dna/insights"
import type { Track } from "@/lib/music"

export type Entry = Recording & { stems?: { center: Track; backing: Track; separated?: boolean } }
function useSessionState() {
  const [entries, setEntries] = useState<Entry[]>([])
  const [active, setActive] = useState("")
  const urls = useRef(new Set<string>())
  useEffect(() => {
    const owned = urls.current
    return () => {
      owned.forEach((url) => URL.revokeObjectURL(url))
      owned.clear()
    }
  }, [])
  return {
    entries,
    setEntries,
    active,
    setActive,
    objectUrl: (file: Blob) => {
      const url = URL.createObjectURL(file)
      urls.current.add(url)
      return url
    },
    discard: (url: string) => {
      if (urls.current.delete(url)) URL.revokeObjectURL(url)
    },
  }
}
const Session = createContext<ReturnType<typeof useSessionState> | null>(null)
export function DnaSession({ children }: { children: ReactNode }) {
  const value = useSessionState()
  return <Session.Provider value={value}>{children}</Session.Provider>
}
export function useDna() {
  const session = useContext(Session)
  if (!session) throw new Error("Missing DNA session")
  return session
}
