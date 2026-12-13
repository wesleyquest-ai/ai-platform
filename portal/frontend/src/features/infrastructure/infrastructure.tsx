import { useQuery } from "@tanstack/react-query"
import { ChevronDown, RefreshCw } from "lucide-react"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { sessionQuery } from "@/features/auth/api"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import {
  infrastructureQuery, type ComputeResources, type InfrastructureMetrics, type InfrastructureNode, type UsageGroup,
} from "./api"

import { metrics, percentage, Utilization } from "./utilization"

const groupLabels: Record<UsageGroup["name"], string> = {
  platform: "Platform services",
  projects: "Projects",
  system: "System",
  other: "Other",
}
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

function Nodes({ nodes }: { nodes: InfrastructureNode[] }) {
  const ready = nodes.filter(node => node.ready === true).length
  const unknown = nodes.filter(node => node.ready === null).length

  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <CardHeader className="gap-1.5 border-b px-4 py-4 [.border-b]:pb-4 sm:px-5">
        <CardTitle><h2>Nodes</h2></CardTitle>
        <CardDescription>{nodes.length
          ? `${ready} of ${nodes.length} ready${unknown ? ` · ${unknown} unknown` : ""} · Allocatable CPU and memory`
          : "No node metrics available"}</CardDescription>
      </CardHeader>
      {nodes.length > 0 && <Table aria-label="Cluster nodes" className="max-sm:table-fixed">
        <TableHeader><TableRow>
          <TableHead className="pl-4" scope="col">Node</TableHead>
          <TableHead scope="col">Status</TableHead>
          <TableHead scope="col" className="max-sm:w-[4.75rem]" aria-label="Allocatable CPU">CPU</TableHead>
          <TableHead scope="col" className="max-sm:w-[4.75rem]" aria-label="Allocatable memory">Memory</TableHead>
        </TableRow></TableHeader>
        <TableBody>{nodes.map(node => (
          <TableRow key={node.name}>
            <TableCell className="py-3 pl-4 font-medium whitespace-normal [overflow-wrap:anywhere]">{node.name}</TableCell>
            <TableCell><StatusBadge status={node.ready === null ? "Unknown" : node.ready ? "Ready" : "Not Ready"} /></TableCell>
            <TableCell><ComputeValue value={node.allocatable.cpu_cores} format={cpuLabel} /></TableCell>
            <TableCell><ComputeValue value={node.allocatable.memory_bytes} format={memoryLabel} /></TableCell>
          </TableRow>
        ))}</TableBody>
      </Table>}
    </Card>
  )
}

function WorkloadUsage({ groups }: { groups: UsageGroup[] }) {
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <CardHeader className="gap-1.5 border-b px-4 py-4 [.border-b]:pb-4 sm:px-5">
        <CardTitle><h2>Namespace usage</h2></CardTitle>
        <CardDescription>CPU averaged over 5 minutes and the latest memory working set</CardDescription>
      </CardHeader>
      <div className="divide-y">
        {groups.map(group => (
          <details key={group.name} className="group">
            <summary className="focus-ring grid cursor-pointer grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 px-4 py-3.5 text-sm hover:bg-muted/50 sm:grid-cols-[1rem_minmax(0,1fr)_auto] sm:px-5">
              <ChevronDown className="size-4 shrink-0 -rotate-90 text-muted-foreground transition-transform group-open:rotate-0" aria-hidden="true" />
              <span className="font-medium">{groupLabels[group.name]}</span>
              <span className="col-start-2 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground sm:col-start-auto">
                <span>CPU <ComputeValue value={group.usage.cpu_cores} format={cpuLabel} /></span>
                <span>Memory <ComputeValue value={group.usage.memory_bytes} format={memoryLabel} /></span>
              </span>
            </summary>
            {group.namespaces.length ? <Table aria-label={`${groupLabels[group.name]} namespaces`} className="max-sm:table-fixed">
              <TableHeader><TableRow>
                <TableHead className="pl-4" scope="col">Namespace</TableHead>
                <TableHead scope="col">CPU</TableHead><TableHead scope="col">Memory</TableHead>
              </TableRow></TableHeader>
              <TableBody>{group.namespaces.map(({ namespace, usage }) => (
                <TableRow key={namespace}>
                  <TableCell className="py-3 pl-4 whitespace-normal [overflow-wrap:anywhere]">{namespace}</TableCell>
                  <TableCell><ComputeValue value={usage.cpu_cores} format={cpuLabel} /></TableCell>
                  <TableCell><ComputeValue value={usage.memory_bytes} format={memoryLabel} /></TableCell>
                </TableRow>
              ))}</TableBody>
            </Table> : <p className="px-5 pb-3 text-sm text-muted-foreground">No namespaces with samples.</p>}
          </details>
        ))}
      </div>
    </Card>
  )
}

function ClusterMetrics({ data }: { data: InfrastructureMetrics }) {
  const platformUsage = "platform_usage" in data
    ? data.platform_usage
    : data.usage_groups.find(group => group.name === "platform")?.usage ?? missingResources

  const rows = [
    { name: "Total capacity", value: data.capacity },
    { name: "Allocatable", value: data.allocatable },
    { name: "Cluster usage", value: data.usage },
    { name: "Platform usage", value: platformUsage },
  ]
  return <>
    <section aria-label="Cluster and platform summary" className="grid min-w-0 gap-4 @xl/main:grid-cols-2">
      {metrics.map(metric => <Card key={metric.key} className="p-5 shadow-none">
        <Utilization metric={metric} usage={data.usage} limit={data.allocatable} large />
      </Card>)}
      <Card className="col-span-full min-w-0 gap-4 overflow-hidden py-5 shadow-none">
        <CardHeader className="px-5">
          <CardTitle><h2>Resource summary</h2></CardTitle>
          <CardDescription>Container usage compared with allocatable capacity · CPU 5m average · Memory working set</CardDescription>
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
    {"nodes" in data && <section aria-label="Cluster details" className="grid min-w-0 gap-4">
      <Distribution groups={data.usage_groups} />
      <Nodes nodes={data.nodes} />
      <WorkloadUsage groups={data.usage_groups} />
    </section>}
  </>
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
      action={data?.status !== "disabled" && <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>
        <RefreshCw className={query.isFetching ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden="true" />
        Refresh
      </Button>} />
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
      <ClusterMetrics data={data} />
    </>}
  </>
}
