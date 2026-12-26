import { StackedBar } from "@/components/charts/stacked-bar"
import { useEffect, useRef } from "react"
import { Services } from "./services"
import { Allocation } from "./allocation"
import { useQuery } from "@tanstack/react-query"
import { Link, Navigate, useLocation, useNavigate } from "react-router"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Refresh } from "@/components/common/refresh"
import { Card, CardContent, CardDescription, CardTitle } from "@/components/ui/card"
import { sessionQuery } from "@/features/auth/api"
import { Namespaces, groupLabels } from "./namespaces"
import { Nodes } from "./nodes"
import {
  infrastructureQuery, type ComputeResources, type InfrastructureMetrics, type UsageGroup,
} from "./api"

import { metrics, UsageShare, Utilization } from "./utilization"

const timestamp = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "medium" })
const missingResources: ComputeResources = { cpu_cores: null, memory_bytes: null }

function ComputeValue({ value, format }: { value: number | null; format: (amount: number) => string }) {
  if (value === null) return <span className="text-sm font-normal text-muted-foreground">No data</span>
  return <span className="tabular-nums">{format(value)}</span>
}

const groupColors = {platform:"var(--primary)",projects:"var(--chart-cpu)",system:"var(--chart-memory)",other:"var(--muted-foreground)"}

function Distribution({ groups, total }: { groups: UsageGroup[]; total: ComputeResources }) {
  return <Card className="min-w-0 gap-3 overflow-hidden py-5 shadow-none">
    <div className="px-5">
      <CardTitle><h2>Resource distribution</h2></CardTitle>
      <CardDescription className="mt-1">Share of measured cluster usage. Select a group to view its namespaces.</CardDescription>
    </div>
    <div className="grid gap-4 px-5 py-2 @2xl/main:grid-cols-2">
      {metrics.map(({key,title,format})=>{
        const amount=total[key]
        const segments=groups.map(({name,usage})=>({label:groupLabels[name],value:usage[key]??0,backgroundColor:groupColors[name],path:"/infrastructure/namespaces?group="+name}))
        return <div key={key} className="space-y-2 text-sm">
          <div className="flex justify-between font-medium">{title}<span>{amount===null?"No data":format(amount)}</span></div>
          {amount!==null && amount>0 && <StackedBar segments={segments} total={amount} format={format}/>}
        </div>
      })}
    </div>
    <div className="hidden grid-cols-3 gap-8 px-5 text-xs text-muted-foreground @2xl/main:grid">
      <span>Group</span><span>CPU</span><span>Memory</span>
    </div>
    <div className="divide-y border-t">
      {groups.map(({ name, usage }) => <Link key={name} to={"/infrastructure/namespaces?group=" + name}
        className="focus-ring grid items-center gap-3 px-5 py-4 hover:bg-muted/40 @2xl/main:grid-cols-3 @2xl/main:gap-8">
        <span className="flex items-center gap-2 text-sm font-medium"><span className="size-2.5 rounded-sm" style={{backgroundColor:groupColors[name]}}/>{groupLabels[name]} <span aria-hidden>→</span></span>
        {metrics.map(metric => <UsageShare key={metric.key} metric={metric} name={groupLabels[name]} usage={usage} total={total} />)}
      </Link>)}
    </div>
  </Card>
}

function Summary({ data }: { data: InfrastructureMetrics }) {
  const rows = [
    { name: "Total capacity", value: data.capacity },
    ...("nodes" in data ? [{ name: "Limits", value: data.limits ?? missingResources }]
      : [{ name: "Platform usage", value: data.platform_usage }]),
  ]
  return <>
    <section aria-label="Cluster and platform summary" className="grid min-w-0 gap-4 @xl/main:grid-cols-2">
      {metrics.map(metric => <Card key={metric.key} className="min-w-0 gap-4 p-5 shadow-none">
        <Utilization metric={metric} label={metric.title + " usage / allocatable"} usage={data.usage} limit={data.allocatable} large />
        {"nodes" in data && <div className="border-t pt-3">
          <Utilization metric={metric} label="Requests / allocatable" usage={data.requests ?? missingResources} limit={data.allocatable} />
        </div>}
        <dl className="space-y-2 border-t pt-3 text-sm">
          {rows.map(({name, value}) => <div key={name} className="flex flex-wrap justify-between gap-2">
            <dt className="text-muted-foreground">{name}</dt>
            <dd><ComputeValue value={value[metric.key]} format={metric.format} /></dd>
          </div>)}
        </dl>
      </Card>)}
      <p className="col-span-full text-xs text-muted-foreground">Container CPU averaged over 5 minutes · Current memory working set.
        {"nodes" in data && " Requests and limits cover scheduled regular containers. Limits can exceed allocatable."}</p>
    </section>
    {"nodes" in data && <Distribution groups={data.usage_groups} total={data.usage} />}
  </>
}

function ClusterMetrics({ data }: { data: InfrastructureMetrics }) {
  const navigate = useNavigate()
  const path = useLocation().pathname
  const tab = path.split("/")[2] || "overview"
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const list = tabs.current
    const active = list?.querySelector('[aria-selected="true"]')
    if (!list || !active) return
    const bounds = list.getBoundingClientRect()
    const item = active.getBoundingClientRect()
    if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right + 4
    else if (item.left < bounds.left) list.scrollLeft -= bounds.left - item.left + 4
  }, [tab])
  if (!("nodes" in data)) return tab === "overview" ? <Summary data={data} /> : <Navigate replace to="/infrastructure" />
  const unhealthy=data.nodes.filter(n=>n.ready===false || n.memory_pressure || n.disk_pressure)
  const counts = [
    ["Ready nodes", data.nodes.length ? `${data.nodes.filter(node => node.ready).length} / ${data.nodes.length}` : null],
    ["Namespaces", data.namespace_count],
    ["Running pods", data.running_pods],
    ["Pending pods", data.pending_pods],
  ] as const
  return <Tabs value={tab} onValueChange={value => navigate(value === "overview" ? "/infrastructure" : "/infrastructure/" + value)} className="min-w-0 gap-4">
    <TabsList ref={tabs} variant="line" aria-label="Infrastructure views" className="max-w-full flex-nowrap justify-start overflow-x-auto [&_button]:flex-none group-data-[orientation=horizontal]/tabs:h-auto [&_button]:h-9">
      <TabsTrigger value="overview">Overview</TabsTrigger>
      <TabsTrigger value="nodes">Nodes</TabsTrigger>
      <TabsTrigger value="services">Platform services</TabsTrigger>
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
      {unhealthy.length>0 && <Link className="rounded-lg border border-amber-500/50 p-3 text-sm hover:underline" to="/infrastructure/nodes">
        Node readiness or resource pressure needs attention · {unhealthy.map(n=>n.name).join(", ")}
      </Link>}
      <Summary data={data} />
    </TabsContent>
    <TabsContent value="nodes" className="min-w-0"><Nodes nodes={data.nodes} /></TabsContent>
    <TabsContent value="services" className="min-w-0"><Services data={data} /></TabsContent>
    <TabsContent value="namespaces" className="min-w-0"><Namespaces total={data.usage} groups={data.usage_groups} /></TabsContent>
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
