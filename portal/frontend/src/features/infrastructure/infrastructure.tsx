import { UsageHistory } from "@/components/charts/usage-history"
import { podSummary } from "@/components/common/pod-issue"
import { ConnectionList, useConnections } from "../applications/connections"
import { remainingTotal } from "./pool"
import { FilesystemUsage } from "./filesystem"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { QueryFeedback } from "@/components/common/feedback"
import { StackedBar } from "@/components/charts/stacked-bar"
import { ViewTabs } from "@/components/common/view-tabs"
import { SummaryCards } from "@/components/common/summary-cards"
import { Services } from "./services"
import { ResourcePool } from "./resource-pool"
import { Link, useLocation, useNavigate } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { Refresh } from "@/components/common/refresh"
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card"
import { Namespaces } from "./namespaces"
import { usageGroups } from "./usage-groups"
import { TriangleAlert } from "lucide-react"
import { Nodes } from "./nodes"
import {
  infrastructureQuery,
  type ComputeResources,
  type InfrastructureSnapshot,
  type UsageGroup,
} from "./api"

import { metrics, UsageShare, Utilization } from "./utilization"

const missingResources: ComputeResources = { cpu_cores: null, memory_bytes: null }

function ComputeValue({ value, format }: { value: number | null; format: (amount: number) => string }) {
  if (value === null) return <span className="text-sm font-normal text-muted-foreground">No data</span>
  return <span className="tabular-nums">{format(value)}</span>
}

function Distribution({ groups, total }: { groups: UsageGroup[]; total: ComputeResources }) {
  return (
    <Card className="min-w-0 gap-3 overflow-hidden py-5 shadow-none">
      <div className="px-5">
        <CardTitle>
          <h2>Resource distribution</h2>
        </CardTitle>
        <CardDescription className="mt-1">
          Share of measured cluster usage. Select a group to view its namespaces.
        </CardDescription>
      </div>
      <div className="grid gap-4 px-5 py-2 @2xl/main:grid-cols-2">
        {metrics.map(({ key, title, format }) => {
          const amount = total[key]
          const segments = groups.map(({ name, usage }) => ({
            ...usageGroups[name],
            value: usage[key] ?? 0,
            path: "/infrastructure/namespaces?group=" + name,
          }))
          return (
            <div key={key} className="space-y-2 text-sm">
              <div className="flex justify-between font-medium">
                {title}
                <span>{amount === null ? "No data" : format(amount)}</span>
              </div>
              {amount !== null && amount > 0 && (
                <StackedBar segments={segments} total={amount} format={format} />
              )}
            </div>
          )
        })}
      </div>
      <div className="hidden grid-cols-3 gap-8 px-5 text-xs text-muted-foreground @2xl/main:grid">
        <span>Group</span>
        <span>CPU</span>
        <span>Memory</span>
      </div>
      <div className="divide-y border-t">
        {groups.map(({ name, usage }) => (
          <Link
            key={name}
            to={"/infrastructure/namespaces?group=" + name}
            className="focus-ring grid items-center gap-3 px-5 py-4 hover:bg-muted/40 @2xl/main:grid-cols-3 @2xl/main:gap-8"
          >
            <span className="flex items-center gap-2 text-sm font-medium">
              <span
                aria-hidden
                className="size-3 shrink-0 rounded-sm"
                style={{ backgroundColor: usageGroups[name].backgroundColor }}
              />
              {usageGroups[name].label} <span aria-hidden>→</span>
            </span>
            {metrics.map((metric) => (
              <UsageShare
                key={metric.key}
                metric={metric}
                name={usageGroups[name].label}
                usage={usage}
                total={total}
              />
            ))}
          </Link>
        ))}
      </div>
    </Card>
  )
}

function Summary({ data }: { data: InfrastructureSnapshot }) {
  const requests = data.requests ?? missingResources
  const allocatable = data.allocatable ?? missingResources
  const usage = data.usage ?? missingResources
  return (
    <>
      <section aria-label="Cluster and platform summary" className="grid min-w-0 gap-4 @xl/main:grid-cols-2">
        {metrics.map((metric) => (
          <Card key={metric.key} className="min-w-0 gap-4 p-5 shadow-none">
            <Utilization
              metric={metric}
              label={metric.title + " usage / allocatable"}
              usage={usage}
              limit={allocatable}
              large
            />
            <div className="border-t pt-3">
              <Utilization
                metric={metric}
                label="Requests / allocatable"
                usage={requests}
                limit={allocatable}
              />
            </div>
            <dl className="space-y-2 border-t pt-3 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-muted-foreground">Remaining on eligible nodes</dt>
                <dd>
                  <ComputeValue value={remainingTotal(data.nodes, metric.key)} format={metric.format} />
                </dd>
              </div>
            </dl>
          </Card>
        ))}
        <p className="col-span-full text-xs text-muted-foreground">
          Container CPU averaged over 5 minutes · Current memory working set. Remaining is estimated from
          requests on Ready, uncordoned nodes. Each pod must fit on one node.
        </p>
      </section>
      <ResourcePool data={data} />
      <Distribution groups={data.usage_groups} total={usage} />
      <FilesystemUsage />
      {data.metrics_available !== false && <UsageHistory storage />}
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
      <ViewTabs label="Infrastructure views" value={tab}>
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
  const counts = [
    [
      "Ready nodes",
      data.nodes.length ? `${data.nodes.filter((node) => node.ready).length} / ${data.nodes.length}` : null,
      unhealthy.length > 0,
    ],
    ["Namespaces", data.namespace_count],
    ["Running pods", data.running_pods],
    ["Pending pods", data.pending_pods, (data.pending_pods ?? 0) > 0],
  ] as const
  return (
    <>
      <TabsContent value="overview" className="grid min-w-0 gap-4">
        <SummaryCards items={counts} />
        {unhealthy.length > 0 && (
          <Link
            className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning-subtle p-3 text-sm font-medium text-warning hover:underline [overflow-wrap:anywhere]"
            to="/infrastructure/nodes"
          >
            <TriangleAlert aria-hidden className="size-4 shrink-0" />
            Node readiness or resource pressure needs attention · {unhealthy.map((n) => n.name).join(", ")}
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
