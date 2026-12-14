import { ArrowRight } from "lucide-react"
import { Link, useLocation, useNavigate } from "react-router"
import { Refresh } from "@/components/common/refresh"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useQuery } from "@tanstack/react-query"
import { overviewUsageQuery } from "../overview/api"
import { metrics, Utilization } from "../infrastructure/utilization"
import { EmptyState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Badge } from "@/components/ui/badge"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { KubernetesProjectDetail } from "./api"
import { ProjectUsage } from "./project-usage"

const quotaLabels: Record<string, string> = {
  "requests.cpu": "CPU requests",
  "requests.memory": "Memory requests",
  "limits.cpu": "CPU limits",
  "limits.memory": "Memory limits",
  cpu: "CPU requests (cpu)",
  memory: "Memory requests (memory)",
}

export function LiveProjectDetail({ data, updated, busy, refresh }: {
  data: KubernetesProjectDetail; updated: number; busy: boolean; refresh: () => void
}) {
  const navigate = useNavigate()
  const tab = useLocation().pathname.split("/")[3] || "overview"
  const base = "/projects/" + encodeURIComponent(data.namespace)
  const summary = useQuery({ ...overviewUsageQuery, enabled: tab === "overview", refetchInterval: 30_000 })
  const resources = summary.data?.status === "live" ? summary.data.projects?.[data.namespace] : null
  return <>
    <PageHeading title={data.namespace} description="Project environments and resources"
      demo={false} status={tab === "production" ? undefined : <StatusBadge status={data.status} />}
      action={<Refresh updated={updated} busy={busy || summary.isFetching} refresh={() => {
        refresh()
        if (tab === "overview") void summary.refetch()
      }} />} />
    <Tabs value={tab} className="min-w-0 gap-4"
      onValueChange={next => navigate(next === "overview" ? base : base + "/" + next)}>
      <TabsList variant="line" aria-label="Project environments" className="max-w-full">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="development">Development</TabsTrigger>
        <TabsTrigger value="production">Production</TabsTrigger>
      </TabsList>
      <TabsContent value="overview" className="grid gap-4 @2xl/main:grid-cols-2">
        <Card className="min-w-0 gap-4 p-5 shadow-none">
          <CardTitle><Link className="focus-ring inline-flex items-center gap-2 hover:underline" to={base + "/development"}>Development <ArrowRight className="size-4" aria-hidden /></Link></CardTitle>
          <CardDescription>Namespace {data.namespace} · {data.pods.length} {data.pods.length === 1 ? "pod" : "pods"} · Usage / quota limits</CardDescription>
          {summary.isError && <p role="status">Resource measurements may be unavailable or out of date.</p>}
          {resources ? metrics.map(metric => <Utilization key={metric.key} metric={metric}
            usage={resources.usage} limit={resources.limits} />)
            : <p className="text-sm text-muted-foreground">{summary.isPending ? "Loading…" : "No measurements available"}</p>}
        </Card>
        <Production />
      </TabsContent>
      <TabsContent value="production"><Production /></TabsContent>
      <TabsContent value="development" className="grid min-w-0 gap-4">
        <p className="text-sm text-muted-foreground">Development · Namespace {data.namespace}</p>
        <Development data={data} />
      </TabsContent>
    </Tabs>
  </>
}

function Production() {
  return <Card className="gap-3 p-5 shadow-none">
    <CardTitle>Production</CardTitle>
    <CardDescription>Not provisioned</CardDescription>
    <p className="text-sm text-muted-foreground">No production namespace is registered for this project.</p>
  </Card>
}

function Development({ data }: { data: KubernetesProjectDetail }) {
  return <>
    <div className="grid items-start gap-4 @3xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
      <ProjectUsage namespace={data.namespace} hasPods={data.pods.length > 0} />
      <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
        <CardHeader className="border-b px-4 py-4 [.border-b]:pb-4 sm:px-5">
          <CardTitle><h2>Resource quotas</h2></CardTitle>
          <CardDescription>Kubernetes quota usage and limits for CPU and memory</CardDescription>
        </CardHeader>
        {!data.quotas.length && <EmptyState message="No CPU or memory quotas are configured." />}
        {data.quotas.map(quota => <section key={quota.name} aria-label={quota.name}>
          <h3 className="break-all border-b px-4 py-3 text-sm font-medium sm:px-5">{quota.name}</h3>
          <Table aria-label={`Resource quotas for ${quota.name}`}>
            <TableHeader className="bg-muted/35"><TableRow>
              <TableHead className="pl-4 sm:pl-5" scope="col">Resource</TableHead>
              <TableHead scope="col">Used quota</TableHead>
              <TableHead scope="col">Hard limit</TableHead>
            </TableRow></TableHeader>
            <TableBody>{quota.entries.map(entry => <TableRow key={entry.resource}>
              <TableCell className="py-3 pl-4 font-medium sm:pl-5">{quotaLabels[entry.resource] ?? entry.resource}</TableCell>
              <TableCell>{entry.used ?? "Unavailable"}</TableCell>
              <TableCell>{entry.hard}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </section>)}
      </Card>
    </div>
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <CardHeader className="border-b px-4 py-4 [.border-b]:pb-4 sm:px-5">
        <CardTitle><h2>Pods</h2></CardTitle>
        <CardDescription>Current phase and container readiness</CardDescription>
        <CardAction><Badge variant="secondary" aria-label={`${data.pods.length} {data.pods.length === 1 ? "pod" : "pods"}`}>{data.pods.length}</Badge></CardAction>
      </CardHeader>
      {!data.pods.length
        ? <CardContent><EmptyState message="No pods in this namespace." /></CardContent>
        : <Table aria-label="Development pods" className="max-sm:table-fixed">
          <TableHeader className="bg-muted/35"><TableRow>
            <TableHead className="pl-4 sm:pl-5" scope="col">Pod</TableHead>
            <TableHead className="max-sm:w-20" scope="col">Ready</TableHead>
            <TableHead className="max-sm:w-24" scope="col">Phase</TableHead>
          </TableRow></TableHeader>
          <TableBody>{data.pods.map(pod => <TableRow key={pod.name}>
            <TableCell className="py-3 pl-4 font-medium whitespace-normal [overflow-wrap:anywhere] sm:pl-5">{pod.name}</TableCell>
            <TableCell>{pod.ready} / {pod.total}</TableCell>
            <TableCell className="whitespace-normal [overflow-wrap:anywhere]">
              <StatusBadge status={pod.phase} />
              {pod.reason && <p className="mt-1 text-sm text-muted-foreground">{pod.reason}</p>}
            </TableCell>
          </TableRow>)}</TableBody>
        </Table>}
    </Card>
  </>
}
