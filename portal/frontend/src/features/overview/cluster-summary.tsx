import { Link } from "react-router"
import { ArrowUpRight } from "lucide-react"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Card } from "@/components/ui/card"
import { metrics, Utilization } from "../infrastructure/utilization"
import { useDashboardQuery, dashboardRefreshMs } from "@/lib/dashboard-query"
import { healthQuery, serviceHealth } from "../infrastructure/platform"
import { StatusBadge } from "@/components/common/status-badge"
import { CardTitle } from "@/components/ui/card"
import type { OverviewUsage } from "./api"
import type { UseQueryResult } from "@tanstack/react-query"

export function UsageTimestamp({ time }: { time: string }) {
  return (
    <p className="text-xs text-muted-foreground">
      CPU 5m average · Memory working set · Evaluated {new Date(time).toLocaleString("en")}
    </p>
  )
}

export function ClusterSummary({ usage }: { usage: UseQueryResult<OverviewUsage> }) {
  const data = usage.data?.status === "live" ? usage.data : null
  return (
    <>
      <QueryFeedback query={usage} />
      <section aria-label="Cluster overview" className="grid items-start gap-4 @4xl/main:grid-cols-2">
        {data ? (
          <Card className="gap-4 p-5">
            <h2>
              <Link className="flex items-center justify-between hover:underline" to="/infrastructure">
                Cluster usage <ArrowUpRight className="size-4 text-muted-foreground" />
              </Link>
            </h2>
            <p className="text-sm text-muted-foreground">Usage / allocatable</p>
            {metrics.map((metric) => (
              <Utilization key={metric.key} metric={metric} usage={data.usage} limit={data.allocatable} />
            ))}
            <UsageTimestamp time={data.evaluated_at} />
          </Card>
        ) : (
          usage.data?.status === "disabled" && <EmptyState message="Live usage metrics are disabled." />
        )}
        <ServiceSummary />
      </section>
    </>
  )
}

function ServiceSummary() {
  const query = useDashboardQuery({
    ...healthQuery,
    refetchInterval: (q) => (q.state.data?.status === "disabled" ? false : dashboardRefreshMs),
  })
  const live = query.data?.status === "live" ? query.data : null
  const rows = live ? serviceHealth(live.services) : []
  const issuesOnly = rows.filter((r) => r.status === "Needs attention" || r.status === "Unknown")
  const nodes = live?.nodes ?? []
  const issues = [
    nodes.some((node) => node.ready == null) && "Readiness unknown",
    nodes.some((node) => node.ready === false) && "Not ready",
    nodes.some((node) => node.memory_pressure) && "Memory pressure",
    nodes.some((node) => node.disk_pressure) && "Disk pressure",
  ].filter(Boolean)
  return (
    <Card className="gap-3 p-5 shadow-none">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Platform services</CardTitle>
        <Link className="text-sm text-primary hover:underline" to="/infrastructure/services">
          View all
        </Link>
      </div>
      {nodes.length > 0 && (
        <Link
          to="/infrastructure/nodes"
          className="flex flex-wrap justify-between gap-2 text-sm hover:underline"
        >
          <span>
            {nodes.filter((node) => node.ready).length} / {nodes.length} nodes ready
          </span>
          {!!issues.length && <span className="font-medium text-warning">{issues.join(" · ")}</span>}
        </Link>
      )}
      <p className="text-xs text-muted-foreground">
        {query.data?.status === "live" && query.data.running_pods != null && (
          <strong className="text-foreground">
            {query.data.running_pods} running pods across the cluster ·{" "}
          </strong>
        )}
        {rows.length > 0 && (
          <>
            {rows.filter((r) => r.status === "Ready").length} of {rows.length} services ready
          </>
        )}
      </p>
      <QueryFeedback query={query} />
      {query.data && !rows.length && (
        <p className="text-sm text-muted-foreground">Service metrics unavailable.</p>
      )}
      <div className="divide-y">
        {issuesOnly.slice(0, 3).map(({ row, status, env }) => (
          <Link
            key={row.namespace}
            to={"/infrastructure/services?service=" + row.namespace}
            className="flex items-center justify-between gap-2 py-2 text-sm hover:underline"
          >
            <span>
              {row.service} · {env.toUpperCase()}
            </span>
            <StatusBadge status={status} />
          </Link>
        ))}
      </div>
    </Card>
  )
}
