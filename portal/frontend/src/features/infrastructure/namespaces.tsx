import { SplitView, SummaryItem } from "@/components/common/split-view"
import { Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, ChevronRight } from "lucide-react"
import { Link } from "react-router"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { useSearchParams } from "react-router"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { ComputeResources, UsageGroup } from "./api"
import { metrics, UsageShare } from "./utilization"
import { usageGroups } from "./usage-groups"

type Namespace = UsageGroup["namespaces"][number] & { name: UsageGroup["name"] }

function NamespaceRow({ row, total, toggle }: { row: Namespace; total: ComputeResources; toggle:()=>void }) {
  return <>
    <TableRow className="cursor-pointer tabular-nums max-sm:grid max-sm:px-3 max-sm:py-2" onClick={toggle}>
      <TableCell className="py-3 sm:pl-5">
        <button type="button" className="focus-ring flex w-full items-center gap-2 rounded text-left"
          onClick={event => { event.stopPropagation(); toggle() }}>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 font-medium whitespace-normal [overflow-wrap:anywhere]">
            {row.namespace}
            <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
              <span aria-hidden className="size-2.5 shrink-0 rounded-sm" style={{backgroundColor: usageGroups[row.name].backgroundColor}} />
              {usageGroups[row.name].label}</span>
          </span>
        </button>
      </TableCell>
      {metrics.map(metric => <TableCell key={metric.key} className="whitespace-normal sm:pr-6">
        <UsageShare metric={metric} usage={row.usage} total={total} name={row.namespace} />
      </TableCell>)}
    </TableRow>
  </>
}

function NamespaceDetail({row,total}:{row:Namespace;total:ComputeResources}) {
  return <>
    <header className="border-b pb-4 pr-20">
      <h2 className="break-all text-lg font-semibold">{row.namespace}</h2>
      <p className="text-sm text-muted-foreground">{usageGroups[row.name].label}</p>
    </header>
    <div className="min-h-0 space-y-5 overflow-y-auto py-4 text-sm">
      <h3 className="font-medium">Share of cluster usage</h3>
      {metrics.map(metric=><section key={metric.key} className="space-y-1">
        <h4 className="hidden text-xs text-muted-foreground @2xl/main:block">{metric.title}</h4>
        <UsageShare metric={metric} usage={row.usage} total={total} name={row.namespace}/>
      </section>)}
        {row.name === "projects" && <Link className="focus-ring mb-2 inline-block font-medium text-primary hover:underline"
          to={`/projects/${encodeURIComponent(row.namespace.replace(/-(dev|prod)$/, ""))}/resources?env=${row.namespace.endsWith("-prod")?"prod":"dev"}`}>Open environment <ArrowRight className="inline size-4" aria-hidden /></Link>}
        <Table aria-label={row.namespace + " resource details"} className="table-fixed tabular-nums max-sm:text-xs">
          <TableHeader><TableRow>
            <TableHead>Resource</TableHead><TableHead>Usage</TableHead>
            <TableHead>Requests</TableHead><TableHead>Limits</TableHead>
          </TableRow></TableHeader>
          <TableBody>{metrics.map(({ key, title, format }) => <TableRow key={key}>
            <TableCell className="font-medium">{title}</TableCell>
            {(["usage", "requests", "limits"] as const).map(field => {
              const amount = row[field]?.[key]
              return <TableCell className="whitespace-normal" key={field}>{amount == null ? "No data" : format(amount)}</TableCell>
            })}
          </TableRow>)}</TableBody>
        </Table>
    </div>
  </>
}

export function Namespaces({ groups, total }: { total: ComputeResources; groups: UsageGroup[] }) {
  const [selectedName,select] = useUrlFilter("namespace")
  const [, reset] = useSearchParams()
  const [search, setSearch] = useUrlFilter("q")
  const [group, setGroup] = useUrlFilter("group", "all")
  const [order, setOrder] = useUrlFilter("sort", "-cpu_cores")
  const sort = { key: order.endsWith("memory_bytes") ? "memory_bytes" as const : "cpu_cores" as const, descending: order.startsWith("-") }
  const all = groups.flatMap(({ name, namespaces }) => namespaces.map(row => ({ ...row, name })))
  const rows = all.filter(row => (group === "all" || group === row.name)
    && row.namespace.includes(search.trim().toLowerCase()))
    .sort((a, b) => {
      const left = a.usage[sort.key]
      const right = b.usage[sort.key]
      if (left === right) return a.namespace.localeCompare(b.namespace)
      if (left === null) return 1
      if (right === null) return -1
      return sort.descending ? right - left : left - right
    })
  const current = rows.find(row=>row.namespace===selectedName)
  return <Card className={current ? "min-w-0 gap-4 border-0 bg-transparent py-0 shadow-none" : "min-w-0 gap-4 overflow-hidden py-5 shadow-none"}>
    <div className={current ? "space-y-1" : "space-y-1 px-5"}>
      <CardTitle><h2>Namespace usage</h2></CardTitle>
      <CardDescription>Bars show shares of measured cluster usage across all namespaces, even when filtered. Select a row for regular container requests and limits.</CardDescription>
    </div>
    <div className={current ? "flex flex-wrap gap-2" : "flex flex-wrap gap-2 px-5"}>
      <SearchField label="Search namespaces" value={search} onChange={setSearch}/>
      <Choice label="Namespace group" value={group} onChange={setGroup}
        options={[["all","All groups"],...groups.map(g=>[g.name,usageGroups[g.name].label] as const)]}/>
      {(search || group!=="all" || order!=="-cpu_cores") && <ClearFilters clear={()=>reset({})}/>}
    </div>
    <SplitView name="Namespace" selected={current?.namespace} close={()=>select("")}
      detail={current && <NamespaceDetail key={current.namespace} row={current} total={total}/>}
      summary={rows.map(row=><SummaryItem key={row.namespace} selected={row===current} label={row.namespace} choose={()=>select(row.namespace)}>
        <strong className="block">{row.namespace}</strong>
        <span className="block text-xs text-muted-foreground">{usageGroups[row.name].label}</span>
        <span className="block text-xs tabular-nums">{metrics.map(m=>{
          const value=row.usage[m.key]
          return value==null ? "—" : m.format(value)
        }).join(" · ")}</span>
      </SummaryItem>)}>
    <Table aria-label="Namespace usage" className="table-fixed max-sm:block">
      <TableHeader className="max-sm:block"><TableRow className="max-sm:flex max-sm:gap-3 max-sm:px-3">
        <TableHead className="pl-5 max-sm:sr-only">Namespace</TableHead>
        {metrics.map(({ key, title }) => {
          const selected = sort.key === key
          const Icon = !selected ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp
          return <TableHead key={key} aria-sort={selected ? (sort.descending ? "descending" : "ascending") : undefined}>
            <button type="button" className="focus-ring flex h-9 items-center gap-1 rounded hover:text-foreground"
              onClick={() => setOrder((selected && sort.descending ? "" : "-") + key)}>
              {title} usage <Icon aria-hidden className="size-3.5" />
            </button>
          </TableHead>
        })}
      </TableRow></TableHeader>
      <TableBody className="max-sm:block">
        {rows.map(row => <NamespaceRow toggle={()=>select(row.namespace)} key={row.namespace} row={row} total={total} />)}
      </TableBody>
    </Table>
    </SplitView>
    {!rows.length && <p className="px-5 text-sm text-muted-foreground">No matching namespaces.</p>}
  </Card>
}
