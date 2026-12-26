import { QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { MetricHelp } from "./metric-help"
import { ArrowRight } from "lucide-react"
import { Card, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { optionsQuery, type Definition } from "../projects/management-api"
import { type InfrastructureNode, type InfrastructureSnapshot } from "./api"
import { ResourcePool } from "./resource-pool"
import { eligible, nodeRemaining, type Budget } from "./pool"
import { metrics, ResourceBar } from "./utilization"

function Headroom({ nodes }: { nodes: InfrastructureNode[] }) {
  const ready = nodes.filter(eligible)
  return <div className="space-y-2 text-sm">
    <div className="grid gap-3 sm:grid-cols-2">{metrics.map(({title,key,format}) => {
      const free = ready.map(n => nodeRemaining(n,key))
      const known = free.filter(v => v !== null)
      return <div key={key} className="rounded-lg border p-3">
        <p>{title} · {ready.length} eligible nodes</p>
        <strong className="text-lg">{known.length && known.length === free.length ?
          format(known.reduce((a,b) => a+b,0)) : "Unknown"}</strong> estimated remaining
      </div>
    })}</div>
    <p className="text-xs text-muted-foreground">Quotas do not reserve capacity. <MetricHelp label="How remaining capacity is estimated">Allocatable minus scheduled container requests per Ready, uncordoned node. Scheduling constraints and Pod overhead can reduce availability.</MetricHelp></p>
  </div>
}

export function CapacityPreview({rows,draft,previous}: {
  rows: Budget; draft: Definition["development"] | null; previous?: Definition["development"]
}) {
  return <section className="space-y-3 rounded-lg border bg-muted/20 p-4">
    <h3 className="font-medium">Allocation preview · Assigned requests</h3>
    <div className="grid gap-4 @2xl/main:grid-cols-2">{rows.map(r => {
      const before = r.assigned + (previous?.[r.request] ?? 0)
      const after = draft ? r.assigned + draft[r.request] : null
      const limits = draft ? r.limits + draft[r.limit] : null
      return <div key={r.field} className="min-w-0 space-y-2 tabular-nums">
        <p className="font-medium">{r.label}</p>
        <p>{r.format(before)} <ArrowRight aria-hidden className="inline size-4" /> <span className="sr-only">to </span>
          <strong>{after === null ? "—" : r.format(after)}</strong> / {r.format(Math.max(0,r.pool))}</p>
        {r.pool > 0 && after !== null && <ResourceBar resource={r.field === "cpuMillis" ? "cpu_cores" : "memory_bytes"}
          label={r.label + " projected request quotas"} percent={after / r.pool * 100}
          text={r.format(after) + " of " + r.format(r.pool)} />}
        {after !== null && <p className="text-xs text-muted-foreground">
          {after > r.pool ? "Over budget by " : "Remaining after save · "}{r.format(Math.abs(r.pool - after))}
        </p>}
        {limits !== null && limits > r.pool && after !== null && after <= r.pool &&
          <p role="status" className="text-xs text-amber-700 dark:text-amber-300">Combined {r.label} limits ({r.format(limits)}) exceed the pool. Saving is allowed.</p>}
      </div>
    })}</div>
    <p className="text-xs text-muted-foreground">Current and projected totals compared with the project pool. Quotas do not reserve capacity.</p>
  </section>
}

function QuotaBudget({projects}: {projects: Definition[]}) {
  return <Card className="gap-3 overflow-hidden py-4 shadow-none">
    <CardTitle className="px-4">Environment quotas · Project catalog</CardTitle>
    <Table aria-label="Project quota budgets">
      <TableHeader><TableRow>{["Project","CPU requests","CPU limits","Memory requests","Memory limits","Pods"].map(h =>
        <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{projects.flatMap(({id,development,production}) => [
        {id:id+"-dev", q:development}, ...(production ? [{id:id+"-prod",q:production}] : [])
      ]).map(({id,q}) => <TableRow key={id}>
        <TableCell>{id}</TableCell><TableCell>{metrics[0].format(q.cpuRequestMillis/1000)}</TableCell>
        <TableCell>{metrics[0].format(q.cpuLimitMillis/1000)}</TableCell>
        <TableCell>{metrics[1].format(q.memoryRequestMiB*2**20)}</TableCell>
        <TableCell>{metrics[1].format(q.memoryLimitMiB*2**20)}</TableCell><TableCell>{q.pods}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
  </Card>
}

export function Allocation({data}: {data:InfrastructureSnapshot}) {
  const query = useDashboardQuery(optionsQuery)
  return <div className="grid min-w-0 gap-4">
    {query.data?.holds && <p className="text-sm">Requests remain assigned until cleanup is verified for {Object.keys(query.data.holds).join(", ")}.</p>}
    <QueryFeedback query={query} />
    {query.data && <ResourcePool data={data} options={query.data} />}
    {query.data && <QuotaBudget projects={Object.values({...query.data.holds,...query.data.projects})} />}
    <Headroom nodes={data.nodes} />
    <Card className="min-w-0 gap-3 py-4 shadow-none">
      <CardTitle className="px-4">Node allocation</CardTitle>
      <Table aria-label="Node allocation">
        <TableHeader><TableRow>{["Node","Resource","Allocatable","Requested","Remaining","Usage"].map(h =>
          <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{data.nodes.flatMap(n => metrics.map(({key,title,format}) =>
          <TableRow key={n.name+key}><TableCell>{n.name} {!eligible(n) && (n.cordoned ? "· Cordoned" : n.ready === false ? "· Not ready" : "· Status unknown")}</TableCell>
            <TableCell>{title}</TableCell>
            {[n.allocatable[key],n.requests?.[key],nodeRemaining(n,key),n.usage?.[key]].map((v,i) =>
              <TableCell key={i}>{v == null ? "—" : format(v)}</TableCell>)}
          </TableRow>))}</TableBody>
      </Table>
    </Card>
  </div>
}
