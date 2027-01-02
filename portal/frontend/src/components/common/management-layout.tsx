import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"

export const panel = "min-w-0 space-y-3 rounded-xl border bg-card p-4 text-sm [overflow-wrap:anywhere]"
export const row = "flex flex-wrap items-center gap-3"
export function Heading({ title, updated }: { title: string; updated: number }) {
  return <PageHeading demo={false} title={title} action={<Refresh updated={updated} />} />
}
