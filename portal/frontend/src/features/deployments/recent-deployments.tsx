import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { useRecentResource } from "@/hooks/use-recent-resource"
import { usePins } from "@/hooks/use-preference"
import { Link } from "react-router"
import { Card } from "@/components/ui/card"
import { RelativeTime } from "@/components/common/refresh"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { ReleaseStatus } from "./release-status"
import type { UseQueryResult } from "@tanstack/react-query"
import { attention, deploymentQuery, refreshInterval, type Release } from "./api"

export function RecentDeployments({ project }: { project?: string }) {
  const query = useDashboardQuery({ ...deploymentQuery(project), refetchInterval: refreshInterval })
  return <DeploymentSummary query={query} project={project} />
}

export function DeploymentSummary({ query, project }: { query: UseQueryResult<Release[]>; project?: string }) {
  const { pins } = usePins("service-pins")
  const last=useRecentResource("deployment")
  const favorites = (query.data ?? []).filter((r) => pins.has(r.project + "/" + r.service))
  const items = [...(query.data ?? [])]
    .filter((r) => r.history[0]?.deployed && !favorites.includes(r) && (project || r.application!==last))
    .sort((a, b) => Date.parse(b.history[0].deployed!) - Date.parse(a.history[0].deployed!))
    .slice(0, 4)
  const base = project ? "/projects/" + project + "/deployments" : "/deployments"
  if (!project && query.data && !query.error && !items.length && !favorites.length) return <Link className="text-sm text-primary hover:underline" to={base+"?sort=recent"}>Recent deployments</Link>
  return (
    <Card className="min-w-0 gap-3 p-5 text-sm shadow-none">
      <div className="flex justify-between">
        <h2 className="font-semibold">Recent deployments</h2>
        <Link className="font-medium text-foreground hover:text-primary hover:underline" to={base}>
          View all
        </Link>
      </div>
      {project && query.data?.some(attention) && (
        <Link className="text-warning underline" to={base + "?status=attention"}>
          Needs attention · {query.data.filter(attention).length}
        </Link>
      )}
      <QueryFeedback query={query} />
      {!!favorites.length && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span>Pinned</span>
          {favorites.map((r) => (
            <Link
              key={r.application}
              className="focus-ring rounded-md bg-muted px-2 py-1 hover:underline"
              to={base + "?env=" + r.environment + "&release=" + r.application}
            >
              {!project && r.project + " / "}
              {r.service} · {r.environment.toUpperCase()}
            </Link>
          ))}
        </div>
      )}
      {query.data && !items.length && !favorites.length && (
        <EmptyState message={query.data.length ? "No deployment timestamps available." : "No deployments yet."} />
      )}
      {items.map((r) => (
        <Link
          key={r.application}
          className="flex flex-wrap items-center gap-2 border-t pt-3 hover:underline"
          to={base + "?env=" + r.environment + "&release=" + r.application}
        >
          <strong className="break-all">{r.service}</strong>
          {!project && <span className="break-all text-muted-foreground">{r.project}</span>}
          <EnvironmentBadge environment={r.environment} />
          <ReleaseStatus row={r} />
          <span className="ml-auto">
            <RelativeTime time={Date.parse(r.history[0].deployed!)} />
          </span>
        </Link>
      ))}
    </Card>
  )
}
