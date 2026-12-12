"use client"

import { useEffect, useState } from "react"
import { connectRequest } from "@/lib/connect-client"
import type { ConnectAlerts, ConnectInbox } from "@/lib/connect"

const emptyCounts = { messages: 0, alerts: 0 }

export function useConnectCounts(accountId?: string) {
  const [counts, setCounts] = useState({ accountId: "", ...emptyCounts })
  useEffect(() => {
    if (!accountId) return
    let active = true
    let pending: AbortController | null = null
    async function load() {
      if (pending || document.hidden) return
      const task = new AbortController()
      pending = task
      try {
        const [inbox, alerts] = await Promise.all([
          connectRequest<ConnectInbox>(accountId!, "inbox", {}, task.signal),
          connectRequest<ConnectAlerts>(accountId!, "alerts", {}, task.signal),
        ])
        if (active && !task.signal.aborted) setCounts({ accountId: accountId!, messages: inbox.unread, alerts: alerts.unread })
      } catch {
        if (active && !task.signal.aborted) setCounts({ accountId: accountId!, ...emptyCounts })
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
