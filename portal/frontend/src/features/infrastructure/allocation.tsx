import { ArrowRight } from "lucide-react"
import { useQuery } from "@tanstack/react-query"
import { Card, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { optionsQuery, type Definition } from "../projects/management-api"
import { type InfrastructureNode, type InfrastructureSnapshot } from "./api"
import { metrics } from "./utilization"

type Key = "cpu_cores" | "memory_bytes"
function remaining(node: InfrastructureNode, key: Key) {
  const total = node.allocatable[key]
  const requested = node.requests?.[key]
  if (total == null || requested == null || node.ready !== true) return null
  return Math.max(0, total - requested)
}

export function Headroom({ nodes }: { nodes: InfrastructureNode[] }) {
  const ready = nodes.filter(n => n.ready)
  return <div className="space-y-2 text-sm">
    <div className="grid gap-3 sm:grid-cols-2">{metrics.map(({title,key,format}) => {
      const free = ready.map(n => remaining(n,key))
      const known = free.filter(v => v !== null)
      return <div key={key} className="rounded-lg border p-3">
        <p>{title} · {ready.length} ready nodes</p>
        <strong className="text-lg">{known.length && known.length === free.length ?
          format(known.reduce((a,b) => a+b,0)) : "Unknown"}</strong> estimated remaining
      </div>
    })}</div>
    <p className="text-xs text-muted-foreground">Allocatable minus scheduled container requests per ready node.
      Quotas do not reserve capacity. Scheduling constraints and Pod overhead can reduce availability.</p>
  </div>
}

function requestQuota(q: Definition["development"], key: Key) {
  return key === "cpu_cores" ? q.cpuRequestMillis/1000 : q.memoryRequestMiB*2**20
}

export function CapacityPreview({data, draft, previous, others}: {
  data: InfrastructureSnapshot
  draft: Definition["development"] | null; previous?: Definition["development"]; others: Definition[]
}) {
  return <section className="space-y-3 rounded-lg border bg-muted/20 p-4">
    <h3 className="font-medium">Projected request quotas</h3>
    <div className="grid gap-4 @2xl/main:grid-cols-2">{metrics.map(({key, title}) => {
      const base = others.reduce((sum,p) => sum + requestQuota(p.development,key),0)
      const before = base + (previous ? requestQuota(previous,key) : 0)
      const after = draft ? base + requestQuota(draft,key) : null
      const capacity = data.allocatable[key]
      const format = (n: number) => key === "cpu_cores" ? Number(n.toFixed(3)) + (n === 1 ? " core" : " cores") : Number((n/2**30).toFixed(10)) + " GiB"
      const free = data.nodes.filter(n => n.ready).map(n => remaining(n,key))
      const available = free.length && free.every(v => v !== null) ? format(free.reduce((a,b) => a+b,0)) : "Unknown"
      return <div key={key} className="min-w-0 space-y-2 tabular-nums">
        <p className="font-medium">{title}</p>
        <p>{format(before)} <ArrowRight aria-hidden className="inline size-4" /> <span className="sr-only">to </span><strong>{after === null ? "—" : format(after)}</strong>
          <span className="text-muted-foreground"> / {capacity === null ? "Unknown" : format(capacity)}</span></p>
        {capacity !== null && capacity > 0 && after !== null &&
          <progress className="capacity-progress" aria-label={title + " projected request quotas"}
            style={{color:key === "cpu_cores" ? "var(--chart-cpu)" : "var(--chart-memory)"}}
            value={Math.min(after,capacity)} max={capacity} aria-valuetext={format(after) + " of " + format(capacity)} />}
        <p className="text-xs text-muted-foreground">Estimated remaining on ready nodes · {available}</p>
        {capacity !== null && after !== null && after > capacity && draft && requestQuota(draft,key) <= capacity &&
          <p role="status" className="text-xs font-medium text-amber-700 dark:text-amber-300">
            Above allocatable capacity. Projects may be unable to use their full quotas simultaneously.
          </p>}
      </div>
    })}</div>
    <p className="text-xs text-muted-foreground">Current and projected totals compared with cluster allocatable. Quotas do not reserve capacity.</p>
  </section>
}

function QuotaBudget({projects, data}: {projects: Definition[]; data: InfrastructureSnapshot}) {
  return <Card className="gap-3 overflow-hidden py-4 shadow-none">
    <CardTitle className="px-4">Development quotas · Project catalog</CardTitle>
    <Table aria-label="Project quota budgets">
      <TableHeader><TableRow>{["Project","CPU requests","CPU limits","Memory requests","Memory limits","Pods"].map(h =>
        <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{projects.map(({id,development:q}) => <TableRow key={id}>
        <TableCell>{id}</TableCell><TableCell>{metrics[0].format(q.cpuRequestMillis/1000)}</TableCell>
        <TableCell>{metrics[0].format(q.cpuLimitMillis/1000)}</TableCell>
        <TableCell>{metrics[1].format(q.memoryRequestMiB*2**20)}</TableCell>
        <TableCell>{metrics[1].format(q.memoryLimitMiB*2**20)}</TableCell><TableCell>{q.pods}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
    {metrics.map(({key,title,format}) => {
      const sum = projects.reduce((v,p) => v + requestQuota(p.development,key),0)
      const capacity = data.allocatable[key]
      return <p key={key} className="px-4 text-sm">{title} request quotas · {format(sum)} / {capacity === null ? "Unknown" : format(capacity)} allocatable
        {capacity !== null && sum > capacity && <strong> · Overcommitted</strong>}</p>
    })}
  </Card>
}

export function Allocation({data}: {data:InfrastructureSnapshot}) {
  const query = useQuery({...optionsQuery,refetchInterval:30000})
  return <div className="grid min-w-0 gap-4">
    <Headroom nodes={data.nodes} />
    <Card className="min-w-0 gap-3 py-4 shadow-none">
      <CardTitle className="px-4">Node allocation</CardTitle>
      <Table aria-label="Node allocation">
        <TableHeader><TableRow>{["Node","Resource","Allocatable","Requested","Remaining","Usage"].map(h =>
          <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{data.nodes.flatMap(n => metrics.map(({key,title,format}) =>
          <TableRow key={n.name+key}><TableCell>{n.name} {n.ready !== true && "· Excluded"}</TableCell>
            <TableCell>{title}</TableCell>
            {[n.allocatable[key],n.requests?.[key],remaining(n,key),n.usage?.[key]].map((v,i) =>
              <TableCell key={i}>{v == null ? "—" : format(v)}</TableCell>)}
          </TableRow>))}</TableBody>
      </Table>
    </Card>
    {query.isPending ? <LoadingState /> : query.isError ? <ErrorState error={query.error} retry={() => void query.refetch()} /> :
      <QuotaBudget data={data} projects={Object.values(query.data.projects)} />}
  </div>
}
