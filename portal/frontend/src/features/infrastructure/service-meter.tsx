import { ResourceBar } from "@/components/common/resource-meter"
import { percentage, usagePercent } from "@/lib/format-compute"
import type { NamespaceMetrics } from "./api"
import type { metrics } from "./utilization"
export function Meter({ row, metric }: { row: NamespaceMetrics; metric: (typeof metrics)[number] }) {
  const { key, title, format } = metric
  const used = row.usage[key]
  const requested = row.requests?.[key]
  const ratio = usagePercent(used, requested)
  return (
    <span className="grid min-w-0 gap-2">
      <span className="flex flex-wrap items-baseline justify-between gap-1">
        <span className="text-xs text-muted-foreground">{title}</span>
        <span className="font-medium">
          {used == null ? "—" : format(used)}
          <span className="font-normal text-muted-foreground">
            {" "}
            / {requested == null ? "—" : format(requested)}
          </span>
        </span>
      </span>
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1">
          {ratio != null && (
            <ResourceBar resource={key} percent={ratio} label={title + " usage over requests"} />
          )}
        </span>
        <span className="min-w-11 text-right text-xs text-muted-foreground">
          {ratio == null ? "—" : percentage(ratio)}
          {ratio != null && ratio > 100 && (
            <span className="block font-medium text-foreground">Above request</span>
          )}
        </span>
      </span>
    </span>
  )
}
