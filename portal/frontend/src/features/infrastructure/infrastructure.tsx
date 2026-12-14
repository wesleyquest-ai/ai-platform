import { Allocation } from "./allocation"
import { useQuery } from "@tanstack/react-query"
import { Navigate, useLocation, useNavigate } from "react-router"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Refresh } from "@/components/common/refresh"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { sessionQuery } from "@/features/auth/api"
import { Namespaces, groupLabels } from "./namespaces"
import { Nodes } from "./nodes"
import {
  infrastructureQuery, type ComputeResources, type InfrastructureMetrics, type UsageGroup,
} from "./api"

import { percentage } from "@/lib/format-compute"
import { metrics, Utilization } from "./utilization"

const timestamp = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "medium" })
const missingResources: ComputeResources = { cpu_cores: null, memory_bytes: null }

function ComputeValue({ value, format }: { value: number | null; format: (amount: number) => string }) {
  if (value === null) return <span className="text-sm font-normal text-muted-foreground">No data</span>
  return <span className="tabular-nums">{format(value)}</span>
}

const groupColors = {
  platform: "bg-blue-500", projects: "bg-teal-500", system: "bg-amber-500", other: "bg-slate-400",
}

function Distribution({ groups }: { groups: UsageGroup[] }) {
  return <Card className="gap-5 p-5 shadow-none">
    <div>
      <CardTitle><h2>Resource distribution</h2></CardTitle>
      <CardDescription className="mt-1">Share of measured container usage by namespace group</CardDescription>
    </div>
    {metrics.map(({ key, title }) => {
      const total = groups.reduce((sum, group) => sum + (group.usage[key] ?? 0), 0)
      return <div key={key} className="space-y-2.5">
        <h3 className="text-sm font-medium">{title}</h3>
        {total > 0 && <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full">
          {groups.map(group => <span key={group.name} className={groupColors[group.name]}
            style={{ width: `${(group.usage[key] ?? 0) / total * 100}%` }} />)}
        </div>}
        <ul className="grid gap-2 text-xs text-muted-foreground @md/main:grid-cols-2 @4xl/main:grid-cols-4">
          {groups.map(({ name, usage }) => <li key={name} className="flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${groupColors[name]}`} />{groupLabels[name]}
            <span className="font-medium text-foreground tabular-nums">
              {usage[key] === null ? "No data" : total ? percentage(usage[key] / total * 100) : "0"}
            </span>
          </li>)}
        </ul>
      </div>
    })}
  </Card>
}

function Summary({ data }: { data: InfrastructureMetrics }) {
  const platformUsage = "platform_usage" in data
    ? data.platform_usage
    : data.usage_groups.find(group => group.name === "platform")?.usage ?? missingResources

  const rows = [
    { name: "Total capacity", value: data.capacity },
    { name: "Allocatable", value: data.allocatable },
    ...("nodes" in data ? [
      { name: "Requests", value: data.requests ?? missingResources },
      { name: "Limits", value: data.limits ?? missingResources },
    ] : []),
    { name: "Cluster usage", value: data.usage },
    { name: "Platform usage", value: platformUsage },
  ]
  return <>
    <section aria-label="Cluster and platform summary" className="grid min-w-0 gap-4 @xl/main:grid-cols-2">
      {metrics.map(metric => <Card key={metric.key} className="p-5 shadow-none">
        <Utilization metric={metric} usage={data.usage} limit={data.allocatable} large />
        {"nodes" in data && <div className="border-t pt-3">
          <Utilization metric={metric} label="Requests / allocatable" usage={data.requests ?? missingResources} limit={data.allocatable} />
        </div>}
      </Card>)}
      <Card className="col-span-full min-w-0 gap-4 overflow-hidden py-5 shadow-none">
        <CardHeader className="px-5">
          <CardTitle><h2>Resource summary</h2></CardTitle>
          <CardDescription>Container usage compared with allocatable capacity · CPU 5m average · Memory working set</CardDescription>
          {"nodes" in data && <CardDescription>Requests and limits sum scheduled regular containers. Limits can exceed allocatable.</CardDescription>}
        </CardHeader>
        <Table aria-label="Resource summary">
          <TableHeader><TableRow><TableHead className="pl-5">Resource</TableHead><TableHead>CPU</TableHead><TableHead>Memory</TableHead></TableRow></TableHeader>
          <TableBody>{rows.map(({ name, value }) => <TableRow key={name}>
            <TableCell className="pl-5 font-medium whitespace-normal">{name}</TableCell>
            {metrics.map(metric => <TableCell key={metric.key}><ComputeValue value={value[metric.key]} format={metric.format} /></TableCell>)}
          </TableRow>)}</TableBody>
        </Table>
      </Card>
    </section>
    {"nodes" in data && <Distribution groups={data.usage_groups} />}
  </>
}

function ClusterMetrics({ data }: { data: InfrastructureMetrics }) {
  const navigate = useNavigate()
  const path = useLocation().pathname
  const tab = path.split("/")[2] || "overview"
  if (!("nodes" in data)) return tab === "overview" ? <Summary data={data} /> : <Navigate replace to="/infrastructure" />
  const counts = [
    ["Ready nodes", data.nodes.length ? `${data.nodes.filter(node => node.ready).length} / ${data.nodes.length}` : null],
    ["Namespaces", data.namespace_count],
    ["Running pods", data.running_pods],
    ["Pending pods", data.pending_pods],
  ] as const
  return <Tabs value={tab} onValueChange={value => navigate(value === "overview" ? "/infrastructure" : "/infrastructure/" + value)} className="min-w-0 gap-4">
    <TabsList variant="line" aria-label="Infrastructure views" className="max-w-full overflow-x-auto">
      <TabsTrigger value="overview">Overview</TabsTrigger>
      <TabsTrigger value="nodes">Nodes</TabsTrigger>
      <TabsTrigger value="namespaces">Namespaces</TabsTrigger>
      <TabsTrigger value="allocation">Allocation</TabsTrigger>
    </TabsList>
    <TabsContent value="overview" className="grid min-w-0 gap-4">
      <dl className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-4">
        {counts.map(([label, count]) => <div key={label} className="rounded-xl border bg-card p-4">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="mt-2 text-2xl font-semibold tabular-nums">{count ?? "No data"}</dd>
        </div>)}
      </dl>
      <Summary data={data} />
    </TabsContent>
    <TabsContent value="nodes" className="min-w-0"><Nodes nodes={data.nodes} /></TabsContent>
    <TabsContent value="namespaces" className="min-w-0"><Namespaces groups={data.usage_groups} /></TabsContent>
    <TabsContent value="allocation" className="min-w-0"><Allocation data={data} /></TabsContent>
  </Tabs>
}

export function Infrastructure() {
  const { data: session } = useQuery(sessionQuery)
  const restricted = session?.status === "authenticated" && !session.user.admin
  const query = useQuery({
    ...infrastructureQuery(restricted),
    refetchInterval: query => query.state.data?.status === "disabled" ? false : 30_000,
    refetchIntervalInBackground: false,
  })
  const data = query.data
  return <>
    <PageHeading title="Infrastructure" description="Cluster capacity and usage across the platform" demo={false}
      action={data?.status !== "disabled" && <Refresh busy={query.isFetching} refresh={() => void query.refetch()} />} />
    {query.isPending && <LoadingState />}
    {query.isError && !data && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {data?.status === "disabled" && <Card className="shadow-none"><CardContent>
      <p className="text-sm text-muted-foreground">Live infrastructure metrics are disabled in this deployment.</p>
    </CardContent></Card>}
    {data?.status === "live" && <>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>Last evaluated <time dateTime={data.evaluated_at}>{timestamp.format(new Date(data.evaluated_at))}</time></span>
        <span>Refreshes every 30 seconds while visible</span>
      </div>
      {query.isRefetchError && <p role="status" className="rounded-lg border border-destructive/40 px-4 py-2.5 text-sm text-destructive">
        Refresh failed. Showing the last successful measurements.
      </p>}
      {"nodes" in data && data.metrics_available === false && <p role="status" className="rounded-lg border p-3 text-sm">
        Prometheus is unavailable. Kubernetes capacity and project budgets are still available.
      </p>}
      <ClusterMetrics data={data} />
    </>}
  </>
}
