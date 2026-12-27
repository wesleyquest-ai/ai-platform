import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { QuotaMeter } from "@/components/common/resource-meter"
import { quantity } from "@/lib/quota"
import { amount, quotaEntry, metrics, type Entry, type Quota, type Metric } from "./quota-metrics"
function QuotaValue({ entry, metric }: { entry?: Entry; metric: Metric }) {
  if (!entry) return <>—</>
  const hard = quantity(entry.hard),
    used = quantity(entry.used)
  return (
    <div className="min-w-36 max-w-64 space-y-1 tabular-nums">
      <div>
        {amount(entry.used, metric)} <span className="text-muted-foreground">/ {amount(entry.hard, metric)}</span>
      </div>
      <QuotaMeter label={entry.resource + " quota used"} resource={metric.key} used={used} hard={hard} />
      {hard != null && used != null && (
        <p className="text-xs text-muted-foreground">Remaining · {metric.format(Math.max(0, hard - used))}</p>
      )}
    </div>
  )
}

export function QuotaTable({ quota, actual }: { quota: Quota; actual: Record<Metric["key"], number | null> }) {
  return (
    <section aria-label={quota.name}>
      <h3 className="break-all border-y bg-muted/30 px-5 py-2 text-sm font-medium">{quota.name}</h3>
      <Table aria-label={`Resource quotas for ${quota.name}`}>
        <TableHeader>
          <TableRow>
            {["Resource", "Actual usage", "Requests", "Limits"].map((title) => (
              <TableHead key={title} scope="col" className="px-5">
                {title}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {metrics.map((metric) => {
            const { key, label, format } = metric
            const limit = quotaEntry(quota, metric)
            const requests = quota.entries.filter(
              (e) => key !== "pods" && (e.resource === "requests." + key || e.resource === key),
            )
            if (!limit && !requests.length) return null
            const used = actual[key]
            return (
              <TableRow key={key}>
                <TableCell className="px-5 font-medium">{label}</TableCell>
                <TableCell className="px-5">{key === "pods" || used === null ? "—" : format(used)}</TableCell>
                <TableCell className="space-y-2 px-5 py-3">
                  {requests.length
                    ? requests.map((entry) => (
                        <div key={entry.resource}>
                          {requests.length > 1 && (
                            <span className="text-xs text-muted-foreground">{entry.resource}</span>
                          )}
                          <QuotaValue entry={entry} metric={metric} />
                        </div>
                      ))
                    : "—"}
                </TableCell>
                <TableCell className="px-5 py-3">
                  <QuotaValue entry={limit} metric={metric} />
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </section>
  )
}
