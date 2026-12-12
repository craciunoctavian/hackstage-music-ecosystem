import { Suspense } from "react"
import { Studio } from "@/components/dna/studio"
import "./studio.css"

export const metadata = { title: "Music DNA · Hackstage" }

export default function MusicDnaPage() {
  return (
    <Suspense fallback={<p>Loading Music DNA…</p>}>
      <Studio />
    </Suspense>
  )
}
