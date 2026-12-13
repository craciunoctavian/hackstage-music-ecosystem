import { Suspense } from "react"
import type { Metadata } from "next"
import { FanDiscovery } from "@/components/fan-discovery"
import "@/components/discovery.css"

export const metadata: Metadata = {
  title: "Fan Discovery — Hackstage",
  description: "Find your next favorite sound. Discover music through short hooks, explore your mood, and keep a fan passport.",
}

export default function DiscoverPage() {
  return <Suspense fallback={<p>Loading Fan Discovery…</p>}><FanDiscovery /></Suspense>
}
