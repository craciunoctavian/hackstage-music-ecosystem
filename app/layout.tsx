import type { Metadata } from "next"
import { MusicHub } from "@/components/music-hub"
import { AccountProvider } from "@/components/account"
import "./globals.css"

export const metadata: Metadata = {
  title: "Hackstage — Music Hub",
  description: "Listen to tracks, discover artists and revisit your music projects.",
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><AccountProvider><MusicHub>{children}</MusicHub></AccountProvider></body></html>
}
