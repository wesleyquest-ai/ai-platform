import { QuotaMeter } from "@/components/common/resource-meter"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Info } from "lucide-react"
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { quantity } from "@/lib/quota"
import { QuotaSummary } from "./quota-meter"
import { projectUsageQuery, type KubernetesProjectDetail, type UsageReading } from "./api"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { UsageHistory } from "@/components/charts/usage-history"

import { quotaEntry, metrics, type Metric } from "./quota-metrics"
import { QuotaTable } from "./quota-table"
const explanations = {
  no_data: "No samples yet",
  unavailable: "Prometheus query failed",
  not_configured: "Prometheus is not configured",
}

function readingValue(reading?: UsageReading) {
  return reading?.status === "available" ? reading.value : null
}

export function ProjectUsage({
  data,
  production = false,
}: {
  data: KubernetesProjectDetail
  production?: boolean
}) {
  const { id, pods, quotas } = data
  const hasPods = pods.length > 0
  const quota = quotas.find((item) => item.name === "project-capacity")
  const query = useDashboardQuery({ ...projectUsageQuery(id, production), enabled: hasPods })
  const usage = hasPods ? query.data : undefined
  const actual = {
    cpu: readingValue(usage?.cpu_cores),
    memory: readingValue(usage?.memory_bytes),
    pods: quantity(quota?.entries.find((e) => e.resource === "pods")?.used),
  }
  function missing(metric: Metric) {
    if (metric.key === "pods") return "Quota usage unavailable"
    if (!hasPods) return "No workloads"
    if (query.isPending) return "Loading…"
    const reading = metric.key === "cpu" ? usage?.cpu_cores : usage?.memory_bytes
    return reading && reading.status !== "available" ? explanations[reading.status] : "Unavailable"
  }

  return (
    <>
      {quota && (
        <Card className="gap-4 p-5 shadow-none">
          <CardTitle>Allocated / project quota</CardTitle>
          <QuotaSummary entries={quota.entries} title={production ? "Production" : "Development"} />
          <CardDescription>Each pod must also fit on one node.</CardDescription>
        </Card>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Current usage</h2>
        {usage?.evaluated_at && (
          <time className="text-xs text-muted-foreground" dateTime={usage.evaluated_at}>
            Measured {new Date(usage.evaluated_at).toLocaleString()}
          </time>
        )}
      </div>
      <section aria-label="Resource usage" className="grid min-w-0 auto-rows-fr gap-4 @2xl/main:grid-cols-3">
        {metrics.map((metric) => {
          const { key, label, icon: Icon, format, description } = metric
          const used = actual[key]
          const hard = quantity(quotaEntry(quota, metric)?.hard)
          return (
            <Card key={key} className="min-w-0 gap-3 p-5 shadow-none">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <Icon className="size-4 text-muted-foreground" aria-hidden />
                {label}
                <Tooltip>
                  <TooltipTrigger
                    aria-label={label + " measurement details"}
                    className="focus-ring ml-auto rounded p-1 text-muted-foreground hover:text-foreground"
                  >
                    <Info className="size-4" aria-hidden />
                  </TooltipTrigger>
                  <TooltipContent className="max-w-64">{description}</TooltipContent>
                </Tooltip>
              </h3>
              <div className="flex flex-wrap items-baseline gap-x-2 tabular-nums">
                <strong className="text-2xl font-semibold tracking-tight">
                  {used === null ? "—" : format(used)}
                </strong>
                <span className="text-sm text-muted-foreground">
                  {hard === null ? "Quota unavailable" : "/ " + format(hard)}
                </span>
              </div>
              <div className="mt-auto min-h-4 text-xs text-muted-foreground">
                {used === null ? (
                  missing(metric)
                ) : (
                  <QuotaMeter label={label + " usage against quota"} resource={key} used={used} hard={hard} />
                )}
              </div>
            </Card>
          )
        })}
      </section>
      {hasPods && query.error && <QueryFeedback query={query} />}
      <UsageHistory id={id} production={production} />
      <details className="min-w-0 overflow-hidden rounded-xl border bg-card py-2">
        <summary className="focus-ring cursor-pointer px-5 py-3 text-sm font-medium">
          Quota details · Requests and limits
        </summary>
        <CardHeader className="p-5">
          <CardTitle>
            <h2>Resource quotas</h2>
          </CardTitle>
          <CardDescription>Requests and limits show allocated amounts against quota.</CardDescription>
        </CardHeader>
        {!quotas.length && <EmptyState message="No resource quotas are configured." />}
        {quotas.map((q) => (
          <QuotaTable key={q.name} quota={q} actual={actual} />
        ))}
      </details>
    </>
  )
}
