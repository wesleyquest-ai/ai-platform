import { formatDateTime } from "@/lib/datetime"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Link } from "react-router"
import { operationStatus,operationLabels } from "@/components/operations/labels"
import { activityQuery } from "@/components/operations/api"
import { StatusBadge } from "@/components/common/status-badge"
import { Card, CardTitle } from "@/components/ui/card"

export function RecentOperations({ project }: { project?: string }) {
  const params = "q=&page=1" + (project ? "&project=" + encodeURIComponent(project) : "")
  const route=project?"/projects/"+project+"/activity?":"/activity?"
  const query = useDashboardQuery(activityQuery(params))
  const items = query.data?.items.slice(0, 5)
  return (
    <Card className="min-w-0 gap-3 p-5 shadow-none">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Recent activity</CardTitle>
        <Link className="text-sm text-primary hover:underline" to={route + params}>
          View all
        </Link>
      </div>
      <QueryFeedback query={query} />
      {items?.length === 0 && <EmptyState message="No activity recorded." />}
      <div className="divide-y">
        {items?.map((o) => (
          <Link
            key={o.id}
            to={route + params + "&operation=" + encodeURIComponent(o.id)}
            className="flex items-center justify-between gap-2 py-3 text-sm hover:underline"
          >
            <div className="min-w-0 break-all">
              <strong>{operationLabels(o).title}</strong> · {operationLabels(o).target}
              {!project && o.kind!=="registry" && (o.workspace || o.service) && " · " + o.project}
              <div className="text-xs text-muted-foreground">
                {o.username} · {formatDateTime(o.started_at)}
              </div>
            </div>
            <StatusBadge status={operationStatus(o)} />
          </Link>
        ))}
      </div>
    </Card>
  )
}
