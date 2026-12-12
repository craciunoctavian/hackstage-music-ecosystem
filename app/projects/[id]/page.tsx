import { notFound } from "next/navigation"
import { ReviewWorkspaceView } from "@/components/review-workspace"
import { isUuid } from "@/lib/review"

export const metadata = { title: "Private review workspace — Hackstage" }

export default async function ReviewProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  return <ReviewWorkspaceView projectId={id} />
}
