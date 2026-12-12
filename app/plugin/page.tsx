import { PluginConnect } from "@/components/plugin-connect"
import { normalizePairingCode } from "@/lib/studio"

export const metadata = { title: "Plugin & Devices — Hackstage" }

export default async function PluginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { code } = await searchParams
  return <PluginConnect initialCode={normalizePairingCode(typeof code === "string" ? code : "") ?? ""} />
}
