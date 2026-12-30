import { useDashboardQuery } from "@/lib/dashboard-query"
import { QueryFeedback } from "@/components/common/feedback"
import { optionsQuery } from "../projects/management-api"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { metrics } from "./utilization"

export function ProjectQuotas({ search }: { search: string }) {
  const query = useDashboardQuery(optionsQuery)
  const projects = Object.values({ ...query.data?.holds, ...query.data?.projects })
  const rows = projects
    .flatMap(({ id, development, production }) => [
      { id: id + "-dev", q: development },
      ...(production ? [{ id: id + "-prod", q: production }] : []),
    ])
    .filter((row) => row.id.includes(search))
  return (
    <div className="min-w-0 overflow-hidden">
      <QueryFeedback query={query} />
      {query.data && !rows.length && (
        <p className="text-sm text-muted-foreground">No matching project quotas.</p>
      )}
      {!!rows.length && (
        <Table aria-label="Project quota budgets">
          <TableHeader>
            <TableRow>
              {["Namespace", "CPU requests", "CPU limits", "Memory requests", "Memory limits", "Pods"].map(
                (h) => (
                  <TableHead key={h}>{h}</TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ id, q }) => (
              <TableRow key={id}>
                <TableCell>{id}</TableCell>
                <TableCell>{metrics[0].format(q.cpuRequestMillis / 1000)}</TableCell>
                <TableCell>{metrics[0].format(q.cpuLimitMillis / 1000)}</TableCell>
                <TableCell>{metrics[1].format(q.memoryRequestMiB * 2 ** 20)}</TableCell>
                <TableCell>{metrics[1].format(q.memoryLimitMiB * 2 ** 20)}</TableCell>
                <TableCell>{q.pods}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
