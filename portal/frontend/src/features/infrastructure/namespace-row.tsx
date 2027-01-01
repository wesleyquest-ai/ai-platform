import { ArrowRight } from "lucide-react"
import { Link } from "react-router"
import { CopyButton } from "@/components/operations/copy-button"
import { ResourceHeader } from "@/components/common/page-toolbar"
import type { ComputeResources, UsageGroup } from "./api"
import { metrics, UsageShare } from "./utilization"
import { usageGroups } from "./usage-groups"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
type Namespace = UsageGroup["namespaces"][number] & { name: UsageGroup["name"] }

export function NamespaceRow({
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

export function NamespaceDetail({ row, total }: { row: Namespace; total: ComputeResources }) {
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
