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

function isCheckNamespace(namespace: string) {
  return /-(dev|prod)-check$/.test(namespace)
}

export function serviceGroups<T extends Pick<NamespaceMetrics, "service" | "namespace">>(rows: T[]) {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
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
    return { primary, members, env, name }
  })
}

type Health = Pick<NamespaceMetrics, "service" | "namespace"> & { status: string }
type HealthSnapshot = {
  status: "live"
  services: Health[]
  running_pods: number | null
  nodes: Pick<InfrastructureSnapshot["nodes"][number], "ready" | "memory_pressure" | "disk_pressure">[]
}
export const healthQuery = apiQuery<HealthSnapshot | { status: "disabled" }>("/infrastructure/health")

const statusOrder = ["Needs attention", "Unknown", "Ready", "Idle"]
export function servicePriority(status: string) {
  return statusOrder.indexOf(status)
}
function groupStatus(states: string[]) {
  return statusOrder.find((status) => states.includes(status)) ?? "Unknown"
}

export function serviceHealth(rows: Health[]) {
  return serviceGroups(rows).map(({ primary, members, env, name }) => {
    const status = groupStatus(members.map((r) => r.status))
    return { row: { namespace: primary.namespace, service: name }, status, env }
  })
}

export function platformServices(data: InfrastructureSnapshot) {
  return serviceGroups(platformRows(data)).map(({ primary, members, env, name }) => {
    const pods = members.flatMap((r) => r.pods ?? [])
    const count = members.every((r) => r.pods != null) ? pods.length : undefined
    const ready = pods.filter((p) => p.ready && p.phase === "Running").length
    const status = groupStatus(members.map((r) => r.service_status ?? "Unknown"))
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
