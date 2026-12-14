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
  return <div className="min-w-32 space-y-2 text-xs tabular-nums">
    <span>{used == null ? "No data" : metric.format(used)} / {limit == null ? "—" : metric.format(limit)}</span>
    {used != null && limit != null && limit > 0 && <progress className="capacity-progress"
      aria-label={id + " " + metric.title} value={Math.min(used, limit)} max={limit}
      style={{ color: metric.key === "cpu_cores" ? "var(--chart-cpu)" : "var(--chart-memory)" }} />}
  </div>
}
