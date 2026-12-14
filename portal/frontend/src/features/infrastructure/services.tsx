import { MetricHelp } from "./metric-help"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { Input } from "@/components/ui/input"
import { useState } from "react"
import { ChevronRight, ExternalLink } from "lucide-react"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { UsageCharts } from "@/components/common/usage-charts"
import { StatusBadge } from "@/components/common/status-badge"
import { percentage } from "@/lib/format-compute"
import type { InfrastructureSnapshot, NamespaceMetrics } from "./api"
import { platformRows, platformTotals, useServiceHistory } from "./platform"
import { metrics, ResourceBar } from "./utilization"

function Meter({ row, metric }: { row: NamespaceMetrics; metric: typeof metrics[number] }) {
  const { key, title, format } = metric
  const used = row.usage[key]
  const requested = row.requests?.[key]
  const ratio = used != null && requested != null && requested > 0 ? used / requested * 100 : null
  return <span className="grid min-w-0 gap-2">
    <span className="flex flex-wrap items-baseline justify-between gap-1">
      <span className="text-xs text-muted-foreground">{title}</span>
      <span className="font-medium">{used == null ? "No data" : format(used)}
        <span className="font-normal text-muted-foreground"> / {requested == null ? "—" : format(requested)}</span>
      </span>
    </span>
    <span className="flex items-center gap-2">
      <span className="min-w-0 flex-1">
        {ratio != null && <ResourceBar resource={key} percent={ratio} label={title + " usage over requests"} />}
      </span>
      <span className="min-w-11 text-right text-xs text-muted-foreground">{ratio == null ? "—" : percentage(ratio)}
        {ratio != null && ratio > 100 && <span className="block font-medium text-foreground">Above request</span>}
      </span>
    </span>
  </span>
}

function ServiceDetail({row, dashboard}: {row: NamespaceMetrics; dashboard?: string | null}) {
  const history = useServiceHistory(true)
  const points = history.data?.namespaces[row.namespace]?.map(p => ({time:p.timestamp,cpu:p.cpu_cores,memory:p.memory_bytes}))
  const link = dashboard ? new URL(dashboard) : null
  link?.searchParams.set("var-namespace", row.namespace)
  return <div className="space-y-4 border-t bg-muted/20 p-5 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-medium">Usage · Last hour</h3>
      {link && <a className="focus-ring inline-flex items-center gap-1 underline underline-offset-4" href={link.href} target="_blank" rel="noreferrer">
        Open in Grafana <ExternalLink size={14} /></a>}
    </div>
    {history.isPending ? <p>Loading history…</p> : history.isError || !points ? <p>History unavailable</p> :
      <UsageCharts range="1h" points={points} />}
    <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-3">
      <strong>Limits</strong>
      {metrics.map(({key,title,format}) => {
        const value = row.limits?.[key]
        return <span key={key}>{title} · {value == null ? "No data" : format(value)}</span>
      })}
    </div>
    <section className="space-y-2"><h3 className="font-medium">Active pods</h3>
      {row.pods?.length ? <ul className="max-h-64 divide-y overflow-auto rounded-md border bg-card">
        {row.pods.map(pod => <li key={pod.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <span className="min-w-0 [overflow-wrap:anywhere]">{pod.name}</span>
          <span className="flex items-center gap-2 text-xs text-muted-foreground">{pod.phase}
            <StatusBadge status={pod.ready == null ? "Unknown" : pod.ready ? "Ready" : "Not Ready"}/></span>
        </li>)}
      </ul> : <p className="text-muted-foreground">No active pod metrics.</p>}
    </section>
  </div>
}

export function Services({data}: {data: InfrastructureSnapshot}) {
  const rows = platformRows(data)
  const [open, setOpen] = useState<string | null>(null)
  const [search, setSearch] = useUrlFilter("q")
  const [filter, setFilter] = useUrlFilter("status", "all")
  const [sort, setSort] = useUrlFilter("sort", "name")
  const term = search.trim().toLowerCase()
  const visible = rows.map(row => {
    const ready = row.pods?.filter(p => p.ready && p.phase === "Running").length
    const count = row.pods?.length
    const status = !count ? "Unknown" : ready === count ? "Ready" :
      row.pods?.some(p => p.ready === false || p.phase !== "Running") ? "Needs attention" : "Unknown"
    return { row, ready, count, status }
  }).filter(({ row, status }) => (filter === "all" || filter === status)
    && [row.namespace, row.service ?? "", row.service?.replaceAll("-", " ") ?? ""]
      .some(value => value.toLowerCase().includes(term)))
    .sort(({row: a}, {row: b}) => {
      if (sort === "cpu_cores" || sort === "memory_bytes") {
        const diff = (b.usage[sort] ?? -1) - (a.usage[sort] ?? -1)
        if (diff) return diff
      }
      return (a.service ?? a.namespace).localeCompare(b.service ?? b.namespace)
    })
  if (!rows.length) return <Card className="p-5 text-sm shadow-none">{data.metrics_available === false
    ? "Service metrics unavailable." : "No platform namespaces registered."}</Card>
  const running = rows.every(row => row.pods != null) ?
    rows.flatMap(row => row.pods ?? []).filter(pod => pod.phase === "Running").length : null
  const counts = [
    ["Platform services", rows.length],
    ...metrics.map(({key,title,format}) => {
      const {usage} = platformTotals(rows,key)
      return [title + " usage", usage == null ? "No data" : format(usage)]
    }),
    ["Running pods", running ?? "No data"],
  ] as const
  return <div className="grid min-w-0 gap-4">
    <dl className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-4">
      {counts.map(([label,value]) => <div key={label} className="rounded-xl border bg-card p-4">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="mt-2 text-xl font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>
    <Card className="min-w-0 gap-0 divide-y overflow-hidden py-0 shadow-none">
      <div className="p-5">
        <CardTitle><h2>Platform services</h2></CardTitle>
        <CardDescription className="mt-1">One service per namespace · Ready / active pods · Usage / requests</CardDescription>
        <div className="mt-4 flex flex-wrap gap-2">
          <Input type="search" aria-label="Search services" placeholder="Search services or namespaces"
            className="sm:max-w-xs" value={search} onChange={event => setSearch(event.target.value)} />
          <select aria-label="Service status" className="h-9 rounded-md border bg-background px-2 text-sm"
            value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="all">All statuses</option>
            <option>Ready</option><option>Needs attention</option><option>Unknown</option>
          </select>
          <select aria-label="Sort services" className="h-9 rounded-md border bg-background px-2 text-sm"
            value={sort} onChange={event => setSort(event.target.value)}>
            <option value="name">Name A–Z</option>
            <option value="cpu_cores">Highest CPU usage</option>
            <option value="memory_bytes">Highest memory usage</option>
          </select>
        </div>
        {!data.service_labels_available && <p className="mt-2 text-xs text-muted-foreground">Using configured namespaces. Service labels unavailable.</p>}
      </div>
      {!visible.length && <p className="p-5 text-sm text-muted-foreground">No matching services.</p>}
      {visible.map(({ row, ready, count, status }) => {
        const expanded = open === row.namespace
        return <div key={row.namespace} className="min-w-0">
          <button type="button" className="focus-ring grid w-full cursor-pointer items-center gap-4 p-5 text-left text-sm tabular-nums hover:bg-muted/40 @3xl/main:grid-cols-[1.3fr_1fr_1fr] @3xl/main:gap-8"
            aria-expanded={expanded} onClick={()=>setOpen(expanded ? null : row.namespace)}>
            <span className="flex min-w-0 items-center gap-2">
              <ChevronRight size={16} aria-hidden className={expanded ? "shrink-0 rotate-90" : "shrink-0"} />
              <span className="grid min-w-0 flex-1 gap-1 [overflow-wrap:anywhere]">
                <span className="font-semibold capitalize">{(row.service ?? row.namespace).replaceAll("-", " ")}</span>
                <span className="text-xs text-muted-foreground">{row.namespace}</span>
              </span>
              <span className="grid justify-items-end gap-1"><StatusBadge status={status}/>
                <span className="text-xs text-muted-foreground">{count ? `${row.pods?.some(p => p.ready == null) ? "?" : ready} / ${count} pods` : "No pod data"}</span>
              </span>
            </span>
            {metrics.map(metric => <Meter key={metric.key} row={row} metric={metric}/>)}
          </button>
          {expanded && <ServiceDetail row={row} dashboard={data.grafana_namespace_dashboard}/>}
        </div>
      })}
      <p className="px-5 py-3 text-xs text-muted-foreground">Usage can exceed requests. <MetricHelp label="How service usage is measured">CPU is averaged over 5 minutes. Memory shows the working set. A dash indicates a missing value or ratio.</MetricHelp></p>
    </Card>
  </div>
}
