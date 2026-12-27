import { nodeRemaining } from "./pool"
import { useSearchParams } from "react-router"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { remaining } from "./node-capacity"
import { MetricHelp } from "./metric-help"
import { ChevronDown } from "lucide-react"
import { StatusBadge } from "@/components/common/status-badge"
import { Card } from "@/components/ui/card"
import type { InfrastructureNode } from "./api"
import { metrics, Utilization } from "./utilization"

const missing = { cpu_cores: null, memory_bytes: null }

function pressure(value?: boolean | null) {
  return value == null ? "Unknown" : value ? "Detected" : "Normal"
}

export function Nodes({ nodes }: { nodes: InfrastructureNode[] }) {
  const [search,setSearch] = useUrlFilter("q")
  const [sort,setSort] = useUrlFilter("sort","attention")
  const [,reset] = useSearchParams()
  const issue = (n:InfrastructureNode)=>Number(!n.ready || n.memory_pressure || n.disk_pressure || n.cordoned)
  const visible = nodes.filter(n=>n.name.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b)=>{
    if(sort==="cpu_cores" || sort==="memory_bytes") {
      return (nodeRemaining(b, sort) ?? -1) - (nodeRemaining(a, sort) ?? -1) || a.name.localeCompare(b.name)
    }
    return (sort==="attention" ? issue(b)-issue(a) : 0) || a.name.localeCompare(b.name)
  })
  return <Card className="min-w-0 gap-0 divide-y py-0 shadow-none">
    <div className="p-5">
      <h2 className="font-semibold">Nodes</h2>
      <p className="mt-1 text-sm text-muted-foreground">{nodes.length
        ? `${nodes.filter(node => node.ready).length} of ${nodes.length} ready · Requests / allocatable · Estimated remaining`
        : "No node metrics available"}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <SearchField label="Search nodes" value={search} onChange={setSearch}/>
        <Choice label="Sort nodes" value={sort} onChange={setSort} options={[
          ["attention","Needs attention first"],["name","Name A–Z"],["cpu_cores","Most CPU left"],["memory_bytes","Most memory left"]
        ]}/>
        {(search || sort!=="attention") && <ClearFilters clear={()=>reset({})}/>}
      </div>
    </div>
    {!visible.length && search && <p role="status" className="p-5 text-sm">No matching nodes.</p>}
    {visible.map(node => <details key={node.name} className="group" open={nodes.length === 1}>
      <summary className="focus-ring grid cursor-pointer list-none items-center gap-4 p-5 hover:bg-muted/40 @3xl/main:grid-cols-3">
        <div className="flex flex-wrap items-center gap-2">
          <ChevronDown className="size-4 -rotate-90 group-open:rotate-0" />
          <span className="text-sm font-semibold [overflow-wrap:anywhere]">{node.name}</span>
          <StatusBadge status={node.ready === null ? "Unknown" : node.ready ? "Ready" : "Not Ready"} />
          {node.memory_pressure && <span className="rounded-sm bg-destructive-subtle px-2 py-1 text-xs font-medium text-destructive">Memory pressure</span>}
          {node.disk_pressure && <span className="rounded-sm bg-destructive-subtle px-2 py-1 text-xs font-medium text-destructive">Disk pressure</span>}
          {node.cordoned === true && <span className="rounded-sm bg-warning-subtle px-2 py-1 text-xs font-medium text-warning">Cordoned</span>}
        </div>
        {metrics.map(metric => <div key={metric.key} className="space-y-1">
          <Utilization metric={metric} usage={node.requests ?? missing} limit={node.allocatable} />
          <p className="text-xs text-muted-foreground">Remaining · {remaining(node, metric)}</p>
        </div>)}
      </summary>
      <div className="space-y-4 border-t bg-muted/30 p-5">
        <div className="grid gap-3 @xl/main:grid-cols-2">
          {metrics.map(metric => {
            const { key, title, format } = metric
            const capacity = node.capacity?.[key]
            const allocatable = node.allocatable[key]
            const reserved = capacity == null || allocatable == null || capacity < allocatable
              ? null : capacity - allocatable
            const values = [
              ["Capacity", capacity], ["Reserved", reserved], ["Allocatable", allocatable],
              ["Requests", node.requests?.[key]], ["Usage", node.usage?.[key]], ["Limits", node.limits?.[key]],
            ] as const
            return <section key={key} aria-label={node.name + " " + title}
              className="min-w-0 space-y-4 rounded-lg border bg-card p-4">
              <h3 className="flex items-center gap-2 font-semibold"><metric.icon className="size-4" />{title}</h3>
              <dl className="grid grid-cols-2 gap-y-4 text-sm @3xl/main:grid-cols-3">
                {values.map(([label, value]) => <div key={label} className="space-y-1">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-medium tabular-nums">{value == null ? "No data" : format(value)}</dd>
                </div>)}
              </dl>
              <div className="border-t pt-3">
                <Utilization metric={metric} label={`Host ${title} / capacity`} usage={node.host_usage ?? missing} limit={node.capacity ?? missing} />
              </div>
            </section>
          })}
        </div>
        <div className="col-span-full flex flex-wrap gap-4 text-sm">
          <span className={node.memory_pressure ? "text-destructive" : ""}>Memory pressure · {pressure(node.memory_pressure)}</span>
          <span className={node.disk_pressure ? "text-destructive" : ""}>Disk pressure · {pressure(node.disk_pressure)}</span>
        </div>
        {node.namespace_requests && Object.keys(node.namespace_requests).length > 0 &&
          <section className="text-sm">
            <h3 className="mb-2 font-medium">Requests by namespace</h3>
            {Object.entries(node.namespace_requests).sort(([a], [b]) => a.localeCompare(b)).map(([name, values]) =>
              <div key={name} className="grid grid-cols-3 gap-2 border-t py-2 tabular-nums">
                <span className="break-all">{name}</span>
                {metrics.map(({ key, title, format }) =>
                  <span key={key}>{title} · {values[key] == null ? "—" : format(values[key])}</span>)}
              </div>)}
          </section>}
        <p className="col-span-full text-xs text-muted-foreground">Remaining estimates exclude init containers and pod overhead. Host usage includes Kubernetes. <MetricHelp label="How node resources are measured">Reserved is capacity minus allocatable, including system reservations and eviction thresholds. The platform reserve is managed separately in Allocation. Requests and limits cover scheduled regular containers.</MetricHelp></p>
      </div>
    </details>)}
  </Card>
}
