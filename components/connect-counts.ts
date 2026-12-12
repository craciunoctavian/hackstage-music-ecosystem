"use client"

import { useEffect, useState } from "react"
import { ConnectError, connectRequest } from "@/lib/connect-client"
import type { ConnectAlerts, ConnectInbox } from "@/lib/connect"

const emptyCounts = { messages: 0, alerts: 0 }

export function useConnectCounts(accountId?: string) {
  const [counts, setCounts] = useState({ accountId: accountId || "", ...emptyCounts })
  if (counts.accountId !== (accountId || "")) {
    setCounts({ accountId: accountId || "", ...emptyCounts })
  }
  useEffect(() => {
    if (!accountId) return
    let active = true
    let pending: AbortController | null = null
    async function load() {
      if (!active || pending || document.hidden) return
      const task = new AbortController()
      pending = task
      const current = () => active && pending === task && !task.signal.aborted
      async function refresh(action: "inbox" | "alerts", count: "messages" | "alerts") {
        try {
          const data = await connectRequest<ConnectInbox | ConnectAlerts>(accountId!, action, {}, task.signal)
          if (!current() || !Number.isSafeInteger(data?.unread) || data.unread < 0) return
          setCounts(previous => {
            if (!active || task.signal.aborted) return previous
            return { ...(previous.accountId === accountId ? previous : emptyCounts), accountId: accountId!, [count]: data.unread }
          })
        } catch (error) {
          if (current() && error instanceof ConnectError && [401, 403, 404].includes(error.status)) {
            // Invalidate the whole refresh before a late sibling can restore protected counts.
            task.abort()
            pending = null
            setCounts({ accountId: accountId!, ...emptyCounts })
          }
        }
      }
      try {
        await Promise.allSettled([refresh("inbox", "messages"), refresh("alerts", "alerts")])
      } finally { if (pending === task) pending = null }
    }
    const start = window.setTimeout(() => void load(), 0)
    const timer = window.setInterval(() => void load(), 10000)
    const changed = () => { pending?.abort(); pending = null; void load() }
    window.addEventListener("focus", changed)
    window.addEventListener("connect-changed", changed)
    document.addEventListener("visibilitychange", changed)
    return () => {
      active = false
      pending?.abort()
      clearTimeout(start)
      clearInterval(timer)
      window.removeEventListener("focus", changed)
      window.removeEventListener("connect-changed", changed)
      document.removeEventListener("visibilitychange", changed)
    }
  }, [accountId])
  return accountId && counts.accountId === accountId ? counts : emptyCounts
}
