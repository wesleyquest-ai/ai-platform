import { QuotaMeter } from "@/components/common/resource-meter"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Box, Cpu, Info, MemoryStick } from "lucide-react"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { quantity, QuotaSummary } from "./quota-meter"
import { projectUsageQuery, type KubernetesProjectDetail, type UsageReading } from "./api"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { UsageHistory } from "@/components/charts/usage-history"

type Quota = KubernetesProjectDetail["quotas"][number]
type Entry = Quota["entries"][number]
const metrics = [
  { key: "cpu", label: "CPU", icon: Cpu, format: cpuLabel, description: "Average CPU usage over the last 5 minutes compared with the project CPU limit." },
  { key: "memory", label: "Memory", icon: MemoryStick, format: memoryLabel, description: "Current memory working set compared with the project memory limit." },
  { key: "pods", label: "Pods", icon: Box, format: String, description: "Pods counted against the namespace quota. Completed Pods can still appear in Workloads." },
] as const
type Metric = typeof metrics[number]

function amount(raw: string | null, metric: Metric) {
  const value = quantity(raw)
  return value === null ? raw ?? "—" : metric.format(value)
}

function quotaEntry(quota: Quota | undefined, metric: Metric) {
  return quota?.entries.find(e => e.resource === (metric.key === "pods" ? "pods" : "limits." + metric.key))
}

function QuotaValue({ entry, metric }: { entry?: Entry; metric: Metric }) {
  if (!entry) return <>—</>
  const hard=quantity(entry.hard), used=quantity(entry.used)
  return <div className="min-w-36 max-w-64 space-y-1 tabular-nums">
    <div>{amount(entry.used, metric)} <span className="text-muted-foreground">/ {amount(entry.hard, metric)}</span></div>
    <QuotaMeter label={entry.resource + " quota used"} resource={metric.key}
      used={used} hard={hard} />
    {hard!=null && used!=null && <p className="text-xs text-muted-foreground">Remaining · {metric.format(Math.max(0,hard-used))}</p>}
  </div>
}

function QuotaTable({ quota, actual }: { quota: Quota; actual: Record<Metric["key"], number | null> }) {
  return <section aria-label={quota.name}>
    <h3 className="break-all border-y bg-muted/30 px-5 py-2 text-sm font-medium">{quota.name}</h3>
    <Table aria-label={`Resource quotas for ${quota.name}`}>
      <TableHeader><TableRow>
        {["Resource", "Actual usage", "Requests", "Limits"].map(title =>
          <TableHead key={title} scope="col" className="px-5">{title}</TableHead>)}
      </TableRow></TableHeader>
      <TableBody>{metrics.map(metric => {
        const { key, label, format } = metric
        const limit = quotaEntry(quota, metric)
        const requests = quota.entries.filter(e => key !== "pods" && (e.resource === "requests." + key || e.resource === key))
        if (!limit && !requests.length) return null
        const used = actual[key]
        return <TableRow key={key}>
          <TableCell className="px-5 font-medium">{label}</TableCell>
          <TableCell className="px-5">{key === "pods" || used === null ? "—" : format(used)}</TableCell>
          <TableCell className="space-y-2 px-5 py-3">{requests.length ? requests.map(entry =>
            <div key={entry.resource}>
              {requests.length > 1 && <span className="text-xs text-muted-foreground">{entry.resource}</span>}
              <QuotaValue entry={entry} metric={metric} />
            </div>) : "—"}</TableCell>
          <TableCell className="px-5 py-3"><QuotaValue entry={limit} metric={metric} /></TableCell>
        </TableRow>
      })}</TableBody>
    </Table>
  </section>
}

const explanations = {
  no_data: "No samples yet",
  unavailable: "Prometheus query failed",
  not_configured: "Prometheus is not configured",
}

function readingValue(reading?: UsageReading) {
  return reading?.status === "available" ? reading.value : null
}

export function ProjectUsage({ data, production=false }: { data: KubernetesProjectDetail; production?:boolean }) {
  const { id, pods, quotas } = data
  const hasPods = pods.length > 0
  const quota = quotas.find(item => item.name === "project-capacity")
  const query = useDashboardQuery({ ...projectUsageQuery(id,production), enabled: hasPods })
  const usage = hasPods ? query.data : undefined
  const actual = {
    cpu: readingValue(usage?.cpu_cores),
    memory: readingValue(usage?.memory_bytes),
    pods: quantity(quota?.entries.find(e => e.resource === "pods")?.used),
  }
  function missing(metric: Metric) {
    if (metric.key === "pods") return "Quota usage unavailable"
    if (!hasPods) return "No workloads"
    if (query.isPending) return "Loading…"
    const reading = metric.key === "cpu" ? usage?.cpu_cores : usage?.memory_bytes
    return reading && reading.status !== "available" ? explanations[reading.status] : "Unavailable"
  }

  return <>
    {quota && <Card className="gap-4 p-5 shadow-none">
      <CardTitle>Allocated / project quota</CardTitle>
      <QuotaSummary entries={quota.entries} title={production ? "Production" : "Development"} />
      <CardDescription>Available quota is based on requests. Each new pod must also fit on a single node.</CardDescription>
    </Card>}
    <h2 className="font-semibold">Current usage</h2>
    <section aria-label="Resource usage" className="grid min-w-0 auto-rows-fr gap-4 @2xl/main:grid-cols-3">
      {metrics.map(metric => {
        const { key, label, icon: Icon, format, description } = metric
        const used = actual[key]
        const hard = quantity(quotaEntry(quota, metric)?.hard)
        return <Card key={key} className="min-w-0 gap-3 p-5 shadow-none">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Icon className="size-4 text-muted-foreground" aria-hidden />{label}
            <Tooltip>
              <TooltipTrigger aria-label={label + " measurement details"} className="focus-ring ml-auto rounded p-1 text-muted-foreground hover:text-foreground">
                <Info className="size-4" aria-hidden />
              </TooltipTrigger>
              <TooltipContent className="max-w-64">{description}</TooltipContent>
            </Tooltip>
          </h3>
          <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <strong className="text-2xl font-semibold tracking-tight">{used === null ? "—" : format(used)}</strong>
            <span className="text-sm text-muted-foreground">{hard === null ? "Quota unavailable" : "/ " + format(hard)}</span>
          </div>
          <div className="mt-auto min-h-4 text-xs text-muted-foreground">
            {used === null ? missing(metric) : <QuotaMeter label={label + " usage against quota"}
              resource={key} used={used} hard={hard} />}
          </div>
        </Card>
      })}
    </section>
    {hasPods && query.error && <QueryFeedback query={query} />}
    <UsageHistory id={id} production={production} />
    <details className="min-w-0 overflow-hidden rounded-xl border bg-card py-2">
      <summary className="focus-ring cursor-pointer px-5 py-3 text-sm font-medium">Quota details · Requests and limits</summary>
      <CardHeader className="p-5">
        <CardTitle><h2>Resource quotas</h2></CardTitle>
        <CardDescription>Requests and limits show allocated amounts against quota.</CardDescription>
        {usage?.evaluated_at && <CardDescription>Actual usage · Prometheus · <time dateTime={usage.evaluated_at}>
          {new Date(usage.evaluated_at).toLocaleString()}</time></CardDescription>}
      </CardHeader>
      {!quotas.length && <EmptyState message="No resource quotas are configured." />}
      {quotas.map(q => <QuotaTable key={q.name} quota={q} actual={actual} />)}
    </details>
  </>
}
