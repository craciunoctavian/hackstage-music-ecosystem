import { notFound } from "next/navigation"
import { ReviewWorkspaceView } from "@/components/review-workspace"
import { isUuid } from "@/lib/review"

export default async function ReviewProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isUuid(id)) notFound()
  return <ReviewWorkspaceView projectId={id} />
}
