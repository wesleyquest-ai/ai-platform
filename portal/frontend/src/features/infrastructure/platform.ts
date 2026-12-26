import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import type { ComputeResources, InfrastructureSnapshot, NamespaceMetrics, ServiceHistory } from "./api"

export function platformRows(data: InfrastructureSnapshot) {
  return data.usage_groups.find(group => group.name === "platform")?.namespaces ?? []
}

export function useServiceHistory(enabled: boolean) {
  return useDashboardQuery({
    ...apiQuery<ServiceHistory>("/infrastructure/services/history"),
    enabled, staleTime: 300_000, refetchInterval: 300_000,
  })
}

type Key = keyof ComputeResources

// Never report a partial sum as the full platform budget.
function total(values: (number | null | undefined)[]) {
  if (!values.length) return null
  let sum = 0
  for (const value of values) {
    if (value == null) return null
    sum += value
  }
  return sum
}

export function platformTotals(rows: NamespaceMetrics[], key: Key, history?: ServiceHistory) {
  const usage = total(rows.map(row => row.usage[key]))
  const requests = total(rows.map(row => row.requests?.[key]))
  const series = rows.map(row => history?.namespaces[row.namespace])
  const timeline = series[0] ?? []
  const sums = timeline.map(({timestamp}, i) => total(series.map(points =>
    points?.[i]?.timestamp === timestamp ? points[i][key] : null)))
  const peak = sums.length === 13 && sums.every(n => n !== null) ? Math.max(...sums) : null
  const step = key === "cpu_cores" ? 0.1 : 256 * 2**20
  const suggested = requests == null || usage == null || peak == null ? null :
    Math.ceil(Math.max(usage, requests, peak) * 1.3 / step - 1e-9) * step
  return { usage, requests, peak, suggested }
}
