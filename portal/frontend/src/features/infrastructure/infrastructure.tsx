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

function ResourceCard({ title, description, resources }: {
  title: string; description: string; resources: ComputeResources
}) {
  return (
    <Card className="gap-4 py-4 shadow-none">
      <CardHeader className="px-4">
        <CardTitle><h2>{title}</h2></CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="mt-auto px-4">
        <dl className="grid grid-cols-2 gap-3">
          <div><dt className="text-xs text-muted-foreground">CPU</dt>
            <dd className="mt-1 text-xl font-semibold"><ComputeValue value={resources.cpu_cores} format={cpuLabel} /></dd>
          </div>
          <div><dt className="text-xs text-muted-foreground">Memory</dt>
            <dd className="mt-1 text-xl font-semibold"><ComputeValue value={resources.memory_bytes} format={memoryLabel} /></dd>
          </div>
        </dl>
      </CardContent>
    </Card>
  )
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

  return <>
    <section aria-label="Cluster and platform summary" className="grid gap-4 @xl/main:grid-cols-2 @5xl/main:grid-cols-4">
      <ResourceCard title="Cluster capacity" description="Total resources reported by nodes" resources={data.capacity} />
      <ResourceCard title="Allocatable" description="Total resources assignable to Pods" resources={data.allocatable} />
      <ResourceCard title="Cluster usage" description="Measured usage of Kubernetes containers" resources={data.usage} />
      <ResourceCard title="Platform usage" description="Usage of shared platform services" resources={platformUsage} />
    </section>
    {"nodes" in data && <section aria-label="Cluster details" className="grid gap-4">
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
