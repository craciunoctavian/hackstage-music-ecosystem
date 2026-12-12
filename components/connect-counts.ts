"use client"

import { useEffect, useState } from "react"
import { watchConnect } from "@/lib/connect-poll"

const emptyCounts = { messages: 0, alerts: 0 }

export function useConnectCounts(accountId?: string) {
  const [counts, setCounts] = useState({ accountId: accountId || "", ...emptyCounts })
  if (counts.accountId !== (accountId || "")) {
    setCounts({ accountId: accountId || "", ...emptyCounts })
  }
  useEffect(() => {
    if (!accountId) return
    let active = true
    function update(key: "messages" | "alerts", unread: number, signal: AbortSignal) {
      if (!Number.isSafeInteger(unread) || unread < 0) return
      setCounts(previous => {
        if (!active || signal.aborted || previous[key] === unread) return previous
        return { ...previous, [key]: unread }
      })
    }
    const unsubscribe = watchConnect(accountId, {
      inbox: (data, signal) => update("messages", data?.unread, signal),
      alerts: (data, signal) => update("alerts", data?.unread, signal),
      failed: (_, __, denied) => {
        if (denied) setCounts({ accountId, ...emptyCounts })
      },
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [accountId])
  return accountId && counts.accountId === accountId ? counts : emptyCounts
}
