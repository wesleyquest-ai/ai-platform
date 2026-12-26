import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Link, useSearchParams } from "react-router"
import { OperationSheet } from "@/components/operations/operation-sheet"
import { operations } from "@/components/operations/api"
import { StatusBadge } from "@/components/common/status-badge"
import { Card, CardTitle } from "@/components/ui/card"

export function RecentOperations({ project }: { project?: string }) {
  const [url] = useSearchParams()
  const params = project ? "project=" + encodeURIComponent(project) : "page=1"
  const query = useDashboardQuery(operations(params))
  const items = query.data?.items.slice(0, 5)
  return (
    <Card className="min-w-0 gap-3 p-5 shadow-none">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Recent activity</CardTitle>
        <Link className="text-sm text-primary hover:underline" to={"/activity?" + params}>
          View all
        </Link>
      </div>
      <QueryFeedback query={query} />
      {items?.length === 0 && <EmptyState message="No project changes recorded." />}
      <div className="divide-y">
        {items?.map((o) => (
          <Link
            key={o.id}
            to={"?" + new URLSearchParams({ ...Object.fromEntries(url), operation: o.id })}
            className="flex items-center justify-between gap-2 py-3 text-sm hover:underline"
          >
            <div className="min-w-0 break-all">
              <span className="capitalize">{o.kind}</span> {o.project}
              <div className="text-xs text-muted-foreground">
                {o.username} · {new Date(o.started_at).toLocaleString()}
              </div>
            </div>
            <StatusBadge status={o.status} />
          </Link>
        ))}
      </div>
      <OperationSheet />
    </Card>
  )
}
