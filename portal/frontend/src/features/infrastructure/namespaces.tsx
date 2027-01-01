import {NamespaceRow,NamespaceDetail} from "./namespace-row"
import { Distribution } from "./distribution"
import { ProjectQuotas } from "./project-quotas"
import { PageToolbar } from "@/components/common/page-toolbar"
import { compareValues } from "@/lib/list"
import { ResourcePage, useResourceNavigation } from "@/components/common/resource-page"
import { Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"
import { useSearchParams } from "react-router"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { ComputeResources, UsageGroup } from "./api"
import { metrics } from "./utilization"
import { usageGroups } from "./usage-groups"

export function Namespaces({ groups, total }: { total: ComputeResources; groups: UsageGroup[] }) {
  const { id: selectedName, open: select, close } = useResourceNavigation("namespace", [])
  const [, reset] = useSearchParams()
  const [search, setSearch] = useUrlFilter("q")
  const [activity, setActivity] = useUrlFilter("activity", "active")
  const [view, setView] = useUrlFilter("view")
  const quotas = view === "quotas"
  const term = search.trim().toLowerCase()
  const [requestedGroup, setGroup] = useUrlFilter("group", "all")
  const group = groups.find((g) => g.name === requestedGroup)?.name ?? "all"
  const [order, setOrder] = useUrlFilter("sort", "-cpu_cores")
  const sort = {
    key: order.endsWith("memory_bytes") ? ("memory_bytes" as const) : ("cpu_cores" as const),
    descending: order.startsWith("-"),
  }
  const all = groups.flatMap(({ name, namespaces }) => namespaces.map((row) => ({ ...row, name })))
  const unknown = all.filter(
    (row) =>
      row.active_pods == null && (group === "all" || group === row.name) && row.namespace.includes(term),
  ).length
  const searching = !!term && activity === "active"

  const rows = all
    .filter(
      (row) =>
        (group === "all" || group === row.name) &&
        (searching ||
          activity === "all" ||
          (activity === "unknown"
            ? row.active_pods == null
            : activity === "idle"
              ? row.active_pods === 0
              : (row.active_pods ?? 0) > 0)) &&
        row.namespace.includes(term),
    )
    .sort((a, b) => {
      const left = a.usage[sort.key]
      const right = b.usage[sort.key]
      return compareValues(left, right, sort.descending) || a.namespace.localeCompare(b.namespace)
    })
  const current = all.find((row) => row.namespace === selectedName)
  if (selectedName)
    return (
      <ResourcePage name="Namespace" back="Namespaces" close={close}>
        {current ? (
          <NamespaceDetail row={current} total={total} />
        ) : (
          <p role="alert">Namespace unavailable.</p>
        )}
      </ResourcePage>
    )
  return (
    <div className="grid min-w-0 gap-3">
      <nav aria-label="Namespace view" className="flex gap-1">
        {["Usage", "Project quotas"].map((name, i) => (
          <button
            key={name}
            type="button"
            aria-current={quotas === !!i ? "page" : undefined}
            onClick={() => setView(i ? "quotas" : "")}
            className="focus-ring rounded-md px-3 py-2 text-sm hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:font-semibold"
          >
            {name}
          </button>
        ))}
      </nav>
      {!quotas && groups.length > 0 && (
        <Distribution groups={groups} total={total} selected={group} onSelect={setGroup} />
      )}
      <Card className="min-w-0 gap-3 overflow-hidden py-4 shadow-none">
        <div className="space-y-1 px-4">
          <CardTitle>
            <h2>{quotas ? "Environment budgets" : "Namespace usage"}</h2>
          </CardTitle>
          <CardDescription>
            {quotas
              ? "Configured requests and limits by project environment."
              : `${group === "all" ? "Cluster usage" : usageGroups[group].label} · ${rows.length} of ${all.length} namespaces`}
          </CardDescription>
        </div>
        <PageToolbar className="px-4">
          <SearchField label="Search namespaces" value={search} onChange={setSearch} />
          {!quotas && (
            <Choice
              label="Namespace activity"
              value={activity}
              onChange={setActivity}
              options={[
                ["active", "Active"],
                ["unknown", "Unknown"],
                ["idle", "Idle"],
                ["all", "All namespaces"],
              ]}
            />
          )}
          {(search || (!quotas && (group !== "all" || activity !== "active" || order !== "-cpu_cores"))) && (
            <ClearFilters clear={() => reset(quotas ? { view: "quotas" } : {})} />
          )}
        </PageToolbar>
        {quotas ? (
          <ProjectQuotas search={term} />
        ) : (
          <>
            {searching ? (
              <p className="px-4 text-xs text-muted-foreground">Searching all activity states</p>
            ) : (
              activity === "active" &&
              unknown > 0 && (
                <button
                  type="button"
                  className="focus-ring mx-4 self-start text-sm text-primary hover:underline"
                  onClick={() => setActivity("unknown")}
                >
                  View unknown activity · {unknown}
                </button>
              )
            )}
            <Table aria-label="Namespace usage" className="table-fixed max-sm:block">
              <TableHeader className="max-sm:block">
                <TableRow className="max-sm:flex max-sm:gap-3 max-sm:px-3">
                  <TableHead className="pl-5 max-sm:sr-only">Namespace</TableHead>
                  <TableHead className="w-24 max-sm:sr-only">Active pods</TableHead>
                  {metrics.map(({ key, title }) => {
                    const selected = sort.key === key
                    const Icon = !selected ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp
                    return (
                      <TableHead
                        key={key}
                        aria-sort={selected ? (sort.descending ? "descending" : "ascending") : undefined}
                      >
                        <button
                          type="button"
                          className="focus-ring flex h-9 items-center gap-1 rounded hover:text-foreground"
                          onClick={() => setOrder((selected && sort.descending ? "" : "-") + key)}
                        >
                          {title} usage <Icon aria-hidden className="size-3.5" />
                        </button>
                      </TableHead>
                    )
                  })}
                </TableRow>
              </TableHeader>
              <TableBody className="max-sm:block">
                {rows.map((row) => (
                  <NamespaceRow
                    toggle={() => select(row.namespace)}
                    key={row.namespace}
                    row={row}
                    total={total}
                  />
                ))}
              </TableBody>
            </Table>
            {!rows.length && <p className="px-4 text-sm text-muted-foreground">No matching namespaces.</p>}
          </>
        )}
      </Card>
    </div>
  )
}
