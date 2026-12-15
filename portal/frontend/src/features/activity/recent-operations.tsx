import { useQuery } from "@tanstack/react-query"
import { Link, useSearchParams } from "react-router"
import { OperationSheet } from "@/components/operations/operation-sheet"
import { operations } from "@/components/operations/api"
import { StatusBadge } from "@/components/common/status-badge"
import { Card, CardTitle } from "@/components/ui/card"
import { ErrorState, LoadingState } from "@/components/common/feedback"

export function RecentOperations({ project }: { project?: string }) {
  const [url] = useSearchParams()
  const params = project ? "project=" + encodeURIComponent(project) : "page=1"
  const query = useQuery(operations(params))
  const items = query.data?.items.slice(0, 5)
  return (
    <Card className="min-w-0 gap-3 p-5 shadow-none">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Recent activity</CardTitle>
        <Link className="text-sm text-primary hover:underline" to={"/activity?" + params}>
          View all
        </Link>
      </div>
      {query.isPending && <LoadingState />}
      {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
      {items?.length === 0 && <p className="text-sm text-muted-foreground">No project changes recorded.</p>}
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
