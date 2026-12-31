import { Distribution } from "./distribution"
import { ProjectQuotas } from "./project-quotas"
import { CopyButton } from "@/components/operations/copy-button"
import { PageToolbar, ResourceHeader } from "@/components/common/page-toolbar"
import { compareValues } from "@/lib/list"
import { ResourcePage, useResourceNavigation } from "@/components/common/resource-page"
import { Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpDown } from "lucide-react"
import { Link, useSearchParams } from "react-router"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { ComputeResources, UsageGroup } from "./api"
import { metrics, UsageShare } from "./utilization"
import { usageGroups } from "./usage-groups"

type Namespace = UsageGroup["namespaces"][number] & { name: UsageGroup["name"] }

function NamespaceRow({
  row,
  total,
  toggle,
}: {
  row: Namespace
  total: ComputeResources
  toggle: () => void
}) {
  return (
    <>
      <TableRow className="cursor-pointer tabular-nums max-sm:grid max-sm:px-3 max-sm:py-2" onClick={toggle}>
        <TableCell className="py-3 sm:pl-5">
          <button
            type="button"
            className="focus-ring flex w-full items-center gap-2 rounded text-left"
            data-resource-key={row.namespace}
            onClick={(event) => {
              event.stopPropagation()
              toggle()
            }}
          >
            <span className="min-w-0 font-semibold whitespace-normal [overflow-wrap:anywhere]">
              {row.namespace}
              <span className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: usageGroups[row.name].backgroundColor }}
                />
                {usageGroups[row.name].label}
                {row.active_pods == null ? " · Unknown" : row.active_pods === 0 ? " · Idle" : ""}
              </span>
            </span>
          </button>
        </TableCell>
        <TableCell className="tabular-nums">
          <span className="sm:hidden">Active pods · </span>
          {row.active_pods ?? "—"}
        </TableCell>
        {metrics.map((metric) => (
          <TableCell key={metric.key} className="whitespace-normal sm:pr-6">
            <UsageShare metric={metric} usage={row.usage} total={total} name={row.namespace} />
          </TableCell>
        ))}
      </TableRow>
    </>
  )
}

function NamespaceDetail({ row, total }: { row: Namespace; total: ComputeResources }) {
  return (
    <>
      <ResourceHeader
        name={row.namespace}
        actions={<CopyButton text={row.namespace} label="Copy namespace" />}
      >
        {usageGroups[row.name].label}
        {row.active_pods == null ? " · Unknown" : row.active_pods === 0 ? " · Idle" : ""}
      </ResourceHeader>
      <div className="min-h-0 space-y-5 overflow-y-auto py-4 text-sm">
        <h3 className="font-medium">Share of cluster usage</h3>
        {metrics.map((metric) => (
          <section key={metric.key} className="space-y-1">
            <h4 className="hidden text-xs text-muted-foreground @2xl/main:block">{metric.title}</h4>
            <UsageShare metric={metric} usage={row.usage} total={total} name={row.namespace} />
          </section>
        ))}
        {row.name === "projects" && (
          <Link
            className="focus-ring mb-2 inline-block font-medium text-primary hover:underline"
            to={`/projects/${encodeURIComponent(row.namespace.replace(/-(dev|prod)$/, ""))}/resources?env=${row.namespace.endsWith("-prod") ? "prod" : "dev"}`}
          >
            Open environment <ArrowRight className="inline size-4" aria-hidden />
          </Link>
        )}
        <Table
          aria-label={row.namespace + " resource details"}
          className="table-fixed tabular-nums max-sm:text-xs"
        >
          <TableHeader>
            <TableRow>
              <TableHead>Resource</TableHead>
              <TableHead>Usage</TableHead>
              <TableHead>Requests</TableHead>
              <TableHead>Limits</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {metrics.map(({ key, title, format }) => (
              <TableRow key={key}>
                <TableCell className="font-medium">{title}</TableCell>
                {(["usage", "requests", "limits"] as const).map((field) => {
                  const amount = row[field]?.[key]
                  return (
                    <TableCell className="whitespace-normal" key={field}>
                      {amount == null ? "—" : format(amount)}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  )
}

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
    <div className="grid min-w-0 gap-4">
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
      <Card className="min-w-0 gap-4 overflow-hidden py-5 shadow-none">
        <div className="space-y-1 px-5">
          <CardTitle>
            <h2>{quotas ? "Environment budgets" : "Namespace usage"}</h2>
          </CardTitle>
          <CardDescription>
            {quotas
              ? "Configured requests and limits by project environment."
              : `${group === "all" ? "Cluster usage" : usageGroups[group].label} · ${rows.length} of ${all.length} namespaces`}
          </CardDescription>
        </div>
        <PageToolbar className="px-5">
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
              <p className="px-5 text-xs text-muted-foreground">Searching all activity states</p>
            ) : (
              activity === "active" &&
              unknown > 0 && (
                <button
                  type="button"
                  className="focus-ring mx-5 self-start text-sm text-primary hover:underline"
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
            {!rows.length && <p className="px-5 text-sm text-muted-foreground">No matching namespaces.</p>}
          </>
        )}
      </Card>
    </div>
  )
}
