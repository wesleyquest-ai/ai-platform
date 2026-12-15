import { QuotaMeter } from "./quota-meter"
import { useQuery } from "@tanstack/react-query"
import { metrics } from "../infrastructure/utilization"
import { overviewUsageQuery } from "../overview/api"

export function useProjectResources(enabled: boolean) {
  return useQuery({
    ...overviewUsageQuery, enabled,
    refetchInterval: query => query.state.data?.status === "disabled" ? false : 30_000,
  })
}

export function ProjectResource({ id, metric, query }: {
  id: string; metric: typeof metrics[number]; query: ReturnType<typeof useProjectResources>
}) {
  const resources = query.data?.status === "live" ? query.data.projects?.[id] : undefined
  const used = resources?.usage[metric.key]
  const limit = resources?.limits[metric.key]
  if (query.isPending) return <span>Loading…</span>
  return <div className="min-w-28 space-y-2 text-xs tabular-nums">
    <span>{used == null ? "No data" : metric.format(used)} / {limit == null ? "—" : metric.format(limit)}</span>
    {used != null && limit != null && limit > 0 && <QuotaMeter label={id+" "+metric.title} resource={metric.key==="cpu_cores"?"cpu":"memory"} used={used} hard={limit} />}
  </div>
}
