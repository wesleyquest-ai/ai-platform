import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown, ChevronRight } from "lucide-react"
import { Link } from "react-router"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { useState } from "react"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { UsageGroup } from "./api"
import { metrics } from "./utilization"

export const groupLabels: Record<UsageGroup["name"], string> = {
  platform: "Platform services", projects: "Projects", system: "System", other: "Other",
}

type MetricKey = typeof metrics[number]["key"]
type Namespace = UsageGroup["namespaces"][number] & { name: UsageGroup["name"] }

function NamespaceRow({ row, peaks }: { row: Namespace; peaks: Record<MetricKey, number> }) {
  const [expanded, setExpanded] = useState(false)
  const toggle = () => setExpanded(open => !open)
  return <>
    <TableRow className="cursor-pointer tabular-nums max-sm:grid max-sm:px-3 max-sm:py-2" onClick={toggle}>
      <TableCell className="py-3 sm:pl-5">
        <button type="button" className="focus-ring flex w-full items-center gap-2 rounded text-left"
          aria-expanded={expanded} onClick={event => { event.stopPropagation(); toggle() }}>
          <ChevronRight aria-hidden className={`size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-90" : ""}`} />
          <span className="min-w-0 font-medium whitespace-normal [overflow-wrap:anywhere]">
            {row.namespace}
            <span className="block text-xs font-normal text-muted-foreground">{groupLabels[row.name]}</span>
          </span>
        </button>
      </TableCell>
      {metrics.map(({ key, title, format }) => {
        const used = row.usage[key]
        return <TableCell key={key} className="sm:pr-6">
          <div className="flex justify-between">
            <span className="text-muted-foreground sm:hidden">{title}</span>
            {used === null ? "No data" : format(used)}
          </div>
          {used !== null && <progress aria-label={row.namespace + " " + title} className="capacity-progress mt-2"
            value={used} max={peaks[key] || 1} style={{ color: key === "cpu_cores" ? "var(--chart-cpu)" : "var(--chart-memory)" }} />}
        </TableCell>
      })}
    </TableRow>
    {expanded && <TableRow className="bg-muted/30">
      <TableCell colSpan={3} className="p-3 sm:px-10">
        {row.name === "projects" && <Link className="focus-ring mb-2 inline-block font-medium text-primary hover:underline"
          to={`/projects/${encodeURIComponent(row.namespace)}/development`}>Open development <ArrowRight className="inline size-4" aria-hidden /></Link>}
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
      </TableCell>
    </TableRow>}
  </>
}

export function Namespaces({ groups }: { groups: UsageGroup[] }) {
  const [search, setSearch] = useUrlFilter("q")
  const [group, setGroup] = useUrlFilter("group", "all")
  const [order, setOrder] = useUrlFilter("sort", "-cpu_cores")
  const sort = { key: order.endsWith("memory_bytes") ? "memory_bytes" as const : "cpu_cores" as const, descending: order.startsWith("-") }
  const all = groups.flatMap(({ name, namespaces }) => namespaces.map(row => ({ ...row, name })))
  const peak = (key: MetricKey) => all.reduce((max, row) => Math.max(max, row.usage[key] ?? 0), 0)
  const peaks = { cpu_cores: peak("cpu_cores"), memory_bytes: peak("memory_bytes") }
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
  return <Card className="min-w-0 gap-4 overflow-hidden py-5 shadow-none">
    <div className="space-y-1 px-5">
      <CardTitle><h2>Namespace usage</h2></CardTitle>
      <CardDescription>Each bar compares usage with the highest value for that resource across all namespaces. Expand a row for regular container requests and limits.</CardDescription>
    </div>
    <div className="flex flex-wrap gap-2 px-5">
      <Input type="search" aria-label="Search namespaces" placeholder="Search namespaces" className="sm:max-w-xs"
        value={search} onChange={event => setSearch(event.target.value)} />
      <select aria-label="Namespace group" className="h-9 rounded-md border bg-background px-2 text-sm"
        value={group} onChange={event => setGroup(event.target.value)}>
        <option value="all">All groups</option>
        {groups.map(g => <option key={g.name} value={g.name}>{groupLabels[g.name]}</option>)}
      </select>
    </div>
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
        {rows.map(row => <NamespaceRow key={row.namespace} row={row} peaks={peaks} />)}
      </TableBody>
    </Table>
    {!rows.length && <p className="px-5 text-sm text-muted-foreground">No matching namespaces.</p>}
  </Card>
}
