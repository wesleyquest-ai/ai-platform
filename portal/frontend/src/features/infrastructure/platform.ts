import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import type { ComputeResources, InfrastructureSnapshot, NamespaceMetrics, ServiceHistory } from "./api"

export function platformRows(data: InfrastructureSnapshot) {
  return data.usage_groups.find((group) => group.name === "platform")?.namespaces ?? []
}

export function useServiceHistory(enabled: boolean) {
  return useDashboardQuery({
    ...apiQuery<ServiceHistory>("/infrastructure/services/history"),
    enabled,
    staleTime: 300_000,
    refetchInterval: 300_000,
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
  const usage = total(rows.map((row) => row.usage[key]))
  const requests = total(rows.map((row) => row.requests?.[key]))
  const series = rows.map((row) => history?.namespaces[row.namespace])
  const timeline = series[0] ?? []
  const sums = timeline.map(({ timestamp }, i) =>
    total(series.map((points) => (points?.[i]?.timestamp === timestamp ? points[i][key] : null))),
  )
  const peak = sums.length === 13 && sums.every((n) => n !== null) ? Math.max(...sums) : null
  const step = key === "cpu_cores" ? 0.1 : 256 * 2 ** 20
  const suggested =
    requests == null || usage == null || peak == null
      ? null
      : Math.ceil((Math.max(usage, requests, peak) * 1.3) / step - 1e-9) * step
  return { usage, requests, peak, suggested }
}

// Keep namespace-level accounting for Allocation. Group only the service views.
export function platformServices(data: InfrastructureSnapshot) {
  const groups = new Map<string, NamespaceMetrics[]>()
  for (const row of platformRows(data)) {
    const service = row.service || row.namespace
    const env =
      service.match(/-(dev|prod)$/)?.[1] ?? row.namespace.match(/-(dev|prod)(?:-check)?$/)?.[1] ?? "shared"
    const key = env + "/" + service.replace(/-(dev|prod)$/, "")
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  return Array.from(groups, ([key, members]) => {
    const [env, name] = key.split("/")
    const primary =
      members.find((r) => r.namespace === r.service) ??
      members.find((r) => !r.namespace.endsWith("-check")) ??
      members[0]
    const pods = members.flatMap((r) => r.pods ?? [])
    const count = members.every((r) => r.pods != null) ? pods.length : undefined
    const ready = pods.filter((p) => p.ready && p.phase === "Running").length
    const status = pods.some((p) => p.ready === false || p.phase !== "Running")
      ? "Needs attention"
      : count === 0
        ? "Idle"
        : count && count === ready
          ? "Ready"
          : "Unknown"
    function aggregate(field: "usage" | "requests" | "limits") {
      function sum(metric: Key) {
        const readings = members.map(
          (r) => r[field]?.[metric] ?? (r !== primary && r.pods?.length === 0 ? 0 : null),
        )
        return total(readings)
      }
      return { cpu_cores: sum("cpu_cores"), memory_bytes: sum("memory_bytes") }
    }
    const row: NamespaceMetrics = {
      ...primary,
      service: name,
      usage: aggregate("usage"),
      requests: aggregate("requests"),
      limits: aggregate("limits"),
      pods: count == null ? null : pods,
    }
    return { row, members, env, status, ready, count }
  })
}
