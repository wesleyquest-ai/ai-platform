import { UsageHistory } from "@/components/charts/usage-history"
import { podSummary } from "@/components/common/pod-issue"
import { ConnectionList, useConnections } from "../applications/connections"
import { useHistoryRange } from "@/hooks/use-history-range"
import { FilesystemUsage } from "./filesystem"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { QueryFeedback } from "@/components/common/feedback"

import { ViewTabs } from "@/components/common/view-tabs"
import { Services } from "./services"
import { ResourcePool } from "./resource-pool"
import { Link, useLocation, useNavigate } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { Refresh } from "@/components/common/refresh"
import { Card, CardContent } from "@/components/ui/card"
import { Namespaces } from "./namespaces"
import { TriangleAlert } from "lucide-react"
import { Nodes } from "./nodes"
import { infrastructureQuery, type ComputeResources, type InfrastructureSnapshot } from "./api"

import { metrics, Utilization } from "./utilization"

const missingResources: ComputeResources = { cpu_cores: null, memory_bytes: null }

function Summary({ data }: { data: InfrastructureSnapshot }) {
  const [range] = useHistoryRange()

  const unknown = data.nodes.filter((n) => n.ready == null).length
  const maxPods =
    data.nodes.length && data.nodes.every((n) => n.allocatable_pods != null)
      ? data.nodes.reduce((sum, n) => sum + (n.allocatable_pods ?? 0), 0)
      : null
  const requests = data.requests ?? missingResources
  const allocatable = data.allocatable ?? missingResources
  const usage = data.usage ?? missingResources
  return (
    <>
      <section
        aria-label="Cluster and platform summary"
        className="grid min-w-0 gap-3 @xl/main:grid-cols-2 @5xl/main:grid-cols-[2fr_2fr_1fr]"
      >
        {metrics.map((metric) => (
          <Card key={metric.key} className="min-w-0 gap-2 p-3 shadow-none @xl/main:p-4">
            <Link
              to="/infrastructure/nodes"
              className="focus-ring rounded hover:underline"
              aria-label={metric.title + " by node"}
            >
              <Utilization metric={metric} label={metric.title} usage={usage} limit={allocatable} large />
            </Link>
            <Utilization metric={metric} usage={requests} limit={allocatable} label="Requested" compact />
          </Card>
        ))}
        <Card className="grid grid-cols-2 gap-2 p-3 shadow-none @xl/main:p-4 @xl/main:col-span-2 @5xl/main:col-span-1 @5xl/main:grid-cols-1">
          <div>
            <div className="text-sm text-muted-foreground">Running pods</div>
            <strong className="text-xl tabular-nums">
              {data.running_pods ?? "—"}
              {maxPods != null && " / " + maxPods}
            </strong>
          </div>
          <Link className="hover:underline" to="/infrastructure/nodes">
            <div className="text-sm text-muted-foreground">Ready nodes</div>
            <strong className="text-xl tabular-nums">
              {data.nodes.length ? data.nodes.filter((n) => n.ready).length + " / " + data.nodes.length : "—"}
            </strong>
            {unknown > 0 && <p className="text-xs text-muted-foreground">{unknown} unknown</p>}
          </Link>
        </Card>
      </section>
      {data.metrics_available !== false && <UsageHistory />}
      <section className="grid min-w-0 gap-4 @4xl/main:grid-cols-2">
        <ResourcePool data={data} />
        <FilesystemUsage range={range} />
      </section>
    </>
  )
}

function InfrastructureViews({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate()
  const path = useLocation().pathname
  const tab = path.split("/")[2] || "overview"
  return (
    <Tabs
      value={tab}
      onValueChange={(value) =>
        navigate(value === "overview" ? "/infrastructure" : "/infrastructure/" + value)
      }
      className="min-w-0 gap-4"
    >
      <ViewTabs wrap label="Infrastructure views" value={tab}>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="nodes">Nodes</TabsTrigger>
        <TabsTrigger value="services">Platform services</TabsTrigger>
        <TabsTrigger value="namespaces">Namespaces</TabsTrigger>
        <TabsTrigger value="connections">Connections</TabsTrigger>
      </ViewTabs>
      {children}
    </Tabs>
  )
}

function ClusterMetrics({ data }: { data: InfrastructureSnapshot }) {
  const unhealthy = data.nodes.filter((n) => n.ready === false || n.memory_pressure || n.disk_pressure)
  return (
    <>
      <TabsContent value="overview" className="grid min-w-0 gap-4">
        {unhealthy.length > 0 && (
          <Link
            className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning-subtle p-3 text-sm font-medium text-warning hover:underline [overflow-wrap:anywhere]"
            to="/infrastructure/nodes"
          >
            <TriangleAlert aria-hidden className="size-4 shrink-0" />
            Node readiness or resource pressure needs attention · {unhealthy.map((n) => n.asset_id || n.name).join(", ")}
          </Link>
        )}
        {!!data.pending_pods && (
          <section
            aria-label="Pending pod diagnostics"
            className="space-y-2 rounded-xl border border-warning/40 bg-warning-subtle p-4 text-sm"
          >
            <h2>Pending pods · {data.pending_pods}</h2>
            {Object.entries(data.pending_reasons ?? {}).map(([ns, reasons]) => (
              <div key={ns} className="space-y-1 [overflow-wrap:anywhere]">
                <Link
                  className="font-medium underline"
                  to={"/infrastructure/namespaces?namespace=" + encodeURIComponent(ns)}
                >
                  {ns}
                </Link>
                {Object.entries(reasons).map(([reason, n]) => (
                  <p key={reason}>
                    <strong>
                      {reason} · {n}
                    </strong>{" "}
                    {podSummary(reason)}
                  </p>
                ))}
              </div>
            ))}
            <p className="text-xs">A pod may have multiple reasons. Check pod events for missing details.</p>
          </section>
        )}
        <Summary data={data} />
      </TabsContent>
      <TabsContent value="nodes" className="min-w-0">
        <Nodes nodes={data.nodes} />
      </TabsContent>
      <TabsContent value="services" className="min-w-0">
        <Services data={data} />
      </TabsContent>
      <TabsContent value="namespaces" className="min-w-0">
        <Namespaces total={data.usage} groups={data.usage_groups} />
      </TabsContent>
    </>
  )
}

export function Infrastructure() {
  const connections = useLocation().pathname.split("/")[2] === "connections"
  const query = useDashboardQuery({
    ...infrastructureQuery(),
    enabled: !connections,
    refetchInterval: (query) => (query.state.data?.status === "disabled" ? false : dashboardRefreshMs),
  })
  const data = query.data
  const catalog = useConnections(undefined, connections)
  return (
    <>
      <PageHeading
        title="Infrastructure"
        demo={false}
        action={
          (connections || data?.status !== "disabled") && (
            <Refresh compact updated={connections ? catalog.query.dataUpdatedAt : query.dataUpdatedAt} />
          )
        }
      />
      <InfrastructureViews>
        {connections ? (
          <TabsContent value="connections" className="min-w-0">
            <ConnectionList {...catalog} />
          </TabsContent>
        ) : (
          <>
            <QueryFeedback query={query} />
            {data?.status === "disabled" && (
              <Card className="shadow-none">
                <CardContent>
                  <p className="text-sm text-muted-foreground">
                    Live infrastructure metrics are disabled in this deployment.
                  </p>
                </CardContent>
              </Card>
            )}
            {data?.status === "live" && (
              <>
                {data.metrics_available === false && (
                  <p role="status" className="rounded-lg border p-3 text-sm">
                    Prometheus is unavailable. Kubernetes capacity and project budgets are still available.
                  </p>
                )}
                <ClusterMetrics data={data} />
              </>
            )}
          </>
        )}
      </InfrastructureViews>
    </>
  )
}
