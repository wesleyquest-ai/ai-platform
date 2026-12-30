import { cpuLabel, memoryLabel, maximumMemory } from "@/lib/format-compute"
import { apiQuery } from "@/lib/api"
import type { Definition } from "../projects/management-api"
import type { InfrastructureNode, InfrastructureSnapshot } from "./api"

export type Reserve = { cpuMillis: number; memoryMiB: number }
export const poolQuery = apiQuery<Reserve>("/admin/resource-pool")

const formatCpu = (n: number) => cpuLabel(n / 1000)
export const resources = [
  {
    label: "CPU",
    field: "cpuMillis",
    request: "cpuRequestMillis",
    limit: "cpuLimitMillis",
    format: formatCpu,
    maximum: formatCpu,
  },
  {
    label: "Memory",
    field: "memoryMiB",
    request: "memoryRequestMiB",
    limit: "memoryLimitMiB",
    format: (n: number) => memoryLabel(n * 2 ** 20),
    maximum: maximumMemory,
  },
] as const

export function eligible(node: InfrastructureNode) {
  return node.ready === true && node.cordoned === false
}

export function budget(
  data: InfrastructureSnapshot | null,
  reserve: Reserve | undefined,
  projects: Definition[],
) {
  if (!data?.nodes.length || !reserve) return null
  let cpu = 0
  let memory = 0
  for (const node of data.nodes) {
    if (node.ready === false || node.cordoned === true) continue
    const { cpu_cores, memory_bytes } = node.allocatable ?? {}
    if (!eligible(node) || cpu_cores == null || memory_bytes == null) return null
    cpu += cpu_cores
    memory += memory_bytes
  }
  const totals = {
    cpuMillis: Math.floor(Number((cpu * 1000).toFixed(7))),
    memoryMiB: Math.floor(memory / 2 ** 20),
  }
  return resources.map((resource) => {
    const { field, request, limit } = resource
    const capacity = totals[field]
    const pool = capacity - reserve[field]
    const assigned = projects.reduce(
      (sum, p) => sum + p.development[request] + (p.production?.[request] ?? 0),
      0,
    )
    const limits = projects.reduce((sum, p) => sum + p.development[limit] + (p.production?.[limit] ?? 0), 0)
    return { ...resource, capacity, pool, assigned, limits, available: pool - assigned }
  })
}
export type Budget = NonNullable<ReturnType<typeof budget>>

type Key = "cpu_cores" | "memory_bytes"
export function nodeRemaining(node: InfrastructureNode, key: Key) {
  const total = node.allocatable?.[key]
  const requested = node.requests?.[key]
  if (total == null || requested == null || !eligible(node)) return null
  return Math.max(0, total - requested)
}

export function remainingTotal(nodes: InfrastructureNode[], key: Key) {
  if (!nodes.length) return null
  let remaining = 0
  for (const node of nodes) {
    if (node.ready === false || node.cordoned === true) continue
    const value = nodeRemaining(node, key)
    if (value == null) return null
    remaining += value
  }
  return remaining
}
