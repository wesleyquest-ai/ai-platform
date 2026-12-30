import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import type { ComputeResources, InfrastructureSnapshot, NamespaceMetrics, ServiceHistory } from "./api"

function platformRows(data: InfrastructureSnapshot) {
  return data.usage_groups.find((group) => group.name === "platform")?.namespaces ?? []
}

export function useServiceHistory() {
  return useDashboardQuery({
    ...apiQuery<ServiceHistory>("/infrastructure/services/history"),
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

export function serviceDemand(data: InfrastructureSnapshot, key: Key) {
  const rows = platformRows(data)
  return { usage: total(rows.map((r) => r.usage[key])), requests: total(rows.map((r) => r.requests?.[key])) }
}

export function isCheckNamespace(namespace: string) {
  return /-(dev|prod)-check$/.test(namespace)
}

export function platformServices(data: InfrastructureSnapshot) {
  const groups = new Map<string, NamespaceMetrics[]>()
  for (const row of platformRows(data)) {
    const label = row.service || row.namespace
    const service = isCheckNamespace(label) ? label.replace(/-check$/, "") : label
    const env =
      service.match(/-(dev|prod)$/)?.[1] ?? row.namespace.match(/-(dev|prod)(?:-check)?$/)?.[1] ?? "shared"
    const key = env + "/" + service.replace(/-(dev|prod)$/, "")
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(row)
  }
  return Array.from(groups, ([key, members]) => {
    const [env, name] = key.split("/")
    const primary =
      members.find((r) => r.namespace === r.service && !isCheckNamespace(r.namespace)) ??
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
