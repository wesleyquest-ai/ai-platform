import {PageToolbar} from "@/components/common/page-toolbar"
import {ResourcePage,useResourceNavigation} from "@/components/common/resource-page"
import { compareValues } from "@/lib/list"
import { nodeRemaining } from "./pool"
import { Link, useSearchParams } from "react-router"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { remaining } from "./node-capacity"
import { MetricHelp } from "./metric-help"
import { StatusBadge } from "@/components/common/status-badge"
import { Card } from "@/components/ui/card"
import type { InfrastructureNode } from "./api"
import { metrics, Utilization } from "./utilization"

const missing = { cpu_cores: null, memory_bytes: null }

function pressure(value?: boolean | null) {
  return value == null ? "Unknown" : value ? "Detected" : "Normal"
}

export function Nodes({ nodes }: { nodes: InfrastructureNode[] }) {
  const {id:selected,open:select,close}=useResourceNavigation("node",[])
  const [search,setSearch] = useUrlFilter("q")
  const [sort,setSort] = useUrlFilter("sort","attention")
  const [,reset] = useSearchParams()
  const issue = (n:InfrastructureNode)=>Number(!n.ready || n.memory_pressure || n.disk_pressure || n.cordoned)
  const visible = nodes.filter(n=>[n.name,n.asset_id,n.hostname].some(value => value?.toLowerCase().includes(search.trim().toLowerCase()))).sort((a,b)=>{
    if(sort==="used-cpu" || sort==="used-memory"){
      const key=sort==="used-cpu"?"cpu_cores":"memory_bytes"
      return compareValues(a.usage?.[key],b.usage?.[key],true)||(a.asset_id || a.name).localeCompare(b.asset_id || b.name)
    }
    if(sort==="cpu_cores" || sort==="memory_bytes") {
      return (nodeRemaining(b, sort) ?? -1) - (nodeRemaining(a, sort) ?? -1) || (a.asset_id || a.name).localeCompare(b.asset_id || b.name)
    }
    return (sort==="attention" ? issue(b)-issue(a) : 0) || (a.asset_id || a.name).localeCompare(b.asset_id || b.name)
  })
  const current=nodes.find(node=>node.name===selected)
  if(selected)return <ResourcePage name="Node" back="Nodes" close={close}>
   {current?<NodeDetail node={current}/>:<p role="alert">Node unavailable.</p>}
  </ResourcePage>
  return <Card className="min-w-0 gap-0 divide-y py-0 shadow-none">
    <div className="px-4 py-3">
      <h2 className="font-semibold">Nodes</h2>
      <p className="mt-1 text-sm text-muted-foreground">{nodes.length
        ? `${nodes.filter(node => node.ready).length} of ${nodes.length} ready · Requests / allocatable · Container usage`
        : "No node metrics available"}</p>
      <PageToolbar className="mt-3">
        <SearchField label="Search nodes" value={search} onChange={setSearch}/>
        <Choice label="Sort nodes" value={sort} onChange={setSort} options={[
          ["attention","Needs attention first"],["name","Name A–Z"],["used-cpu","Highest CPU usage"],["used-memory","Highest memory usage"],["cpu_cores","Most CPU left"],["memory_bytes","Most memory left"]
        ]}/>
        {(search || sort!=="attention") && <ClearFilters clear={()=>reset({})}/>}
      </PageToolbar>
    </div>
    {!visible.length && search && <p role="status" className="p-5 text-sm">No matching nodes.</p>}
      <div className="divide-y">{visible.map(node=>
        <button key={node.name} data-resource-key={node.name} onClick={()=>select(node.name)} className="focus-ring grid w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40 @3xl/main:grid-cols-3">
          <NodeLabel node={node}/>
          <NodeMeters node={node}/>
        </button>)}</div>

  </Card>
}

function NodeLabel({node}:{node:InfrastructureNode}) {
  return (
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-sm font-semibold [overflow-wrap:anywhere]">{node.asset_id || node.name}</span>
          <StatusBadge status={node.ready === null ? "Unknown" : node.ready ? "Ready" : "Not Ready"} />
          {node.allocatable_pods != null && <span className="text-xs text-muted-foreground">Pod capacity · {node.allocatable_pods}</span>}
          {node.memory_pressure && <span className="rounded-sm bg-destructive-subtle px-2 py-1 text-xs font-medium text-destructive">Memory pressure</span>}
          {node.disk_pressure && <span className="rounded-sm bg-destructive-subtle px-2 py-1 text-xs font-medium text-destructive">Disk pressure</span>}
          {node.cordoned === true && <span className="rounded-sm bg-warning-subtle px-2 py-1 text-xs font-medium text-warning">Cordoned</span>}
        </span>
  )
}

function NodeMeters({node}:{node:InfrastructureNode}) {
  return <>
        {metrics.map(metric => <div key={metric.key} className="space-y-1">
          <Utilization metric={metric} label={metric.title+" requests"} usage={node.requests ?? missing} limit={node.allocatable??missing} />
          <p className="text-xs text-muted-foreground">Usage · {node.usage?.[metric.key]==null?"—":metric.format(node.usage[metric.key]!)} · Remaining · {remaining(node, metric)}</p>
        </div>)}
  </>
}

function NodeDetail({node}:{node:InfrastructureNode}) {
  return <>
    <div className="space-y-3 border-b pb-4">
      <NodeLabel node={node}/>
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {[[ "Kubernetes name", node.name ], [ "Hostname", node.hostname ], [ "Cluster", node.cluster ]].map(([label,value]) =>
          value && <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-all">{value}</dd></div>
        )}
      </dl>
    </div>
      <div className="space-y-4 py-4">
        <div className="grid gap-3 @3xl:grid-cols-2">
          {metrics.map(metric => {
            const { key, title, format } = metric
            const capacity = node.capacity?.[key]
            const allocatable = node.allocatable?.[key]
            const reserved = capacity == null || allocatable == null || capacity < allocatable
              ? null : capacity - allocatable
            const values = [
              ["Capacity", capacity], ["Reserved", reserved], ["Allocatable", allocatable],
              ["Requests", node.requests?.[key]], ["Usage", node.usage?.[key]], ["Remaining", nodeRemaining(node,key)],
            ] as const
            return <section key={key} aria-label={(node.asset_id || node.name) + " " + title}
              className="min-w-0 space-y-4 rounded-lg border bg-card p-4">
              <h3 className="flex items-center gap-2 font-semibold"><metric.icon className="size-4" />{title}</h3>
              <dl className="grid grid-cols-2 gap-y-4 text-sm @md:grid-cols-3">
                {values.map(([label, value]) => <div key={label} className="space-y-1">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="font-medium tabular-nums">{value == null ? "—" : format(value)}</dd>
                </div>)}
              </dl>
              <div className="border-t pt-3">
                <Utilization metric={metric} label="Requests / allocatable" usage={node.requests ?? missing} limit={node.allocatable ?? missing}/>
                <p className="my-2 text-xs text-muted-foreground">Limits · {node.limits?.[key]==null?"—":format(node.limits[key]!)}</p>
                <Utilization metric={metric} label={`Host ${title} / capacity`} usage={node.host_usage ?? missing} limit={node.capacity ?? missing} />
              </div>
            </section>
          })}
        </div>
        <div className="col-span-full flex flex-wrap gap-4 text-sm">
          <span className={node.memory_pressure ? "text-destructive" : ""}>Memory pressure · {pressure(node.memory_pressure)}</span>
          <span className={node.disk_pressure ? "text-destructive" : ""}>Disk pressure · {pressure(node.disk_pressure)}</span>
        </div>
        {!!Object.keys(node.namespace_usage??{}).length && <section className="space-y-3 text-sm">
          <h3 className="font-medium">Top namespaces by usage</h3>
          <div className="grid gap-4 @3xl:grid-cols-2">{metrics.map(({key,title,format})=>{
            const rows=Object.entries(node.namespace_usage??{}).filter(([,usage])=>usage[key]!=null)
              .sort(([,a],[,b])=>compareValues(a[key],b[key],true)).slice(0,5)
            return <div key={key}>
              <h4 className="text-xs text-muted-foreground">{title}</h4>
              {!rows.length && <p>No node measurements.</p>}
              {rows.map(([name,usage])=><Link key={name} className="focus-ring flex justify-between gap-2 border-b py-2 hover:underline" to={"/infrastructure/namespaces?namespace="+encodeURIComponent(name)}><span className="break-all text-primary">{name}</span><span className="shrink-0 tabular-nums">{format(usage[key]!)}</span></Link>)}
            </div>
          })}</div>
        </section>}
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
        <p className="col-span-full text-xs text-muted-foreground">Remaining estimates exclude init containers and pod overhead. Host usage includes Kubernetes. <MetricHelp label="How node resources are measured">Reserved is capacity minus allocatable, including system reservations and eviction thresholds. The project quota budget also accounts for the platform reserve in GitOps. Requests and limits cover scheduled regular containers.</MetricHelp></p>
      </div>
  </>
}
