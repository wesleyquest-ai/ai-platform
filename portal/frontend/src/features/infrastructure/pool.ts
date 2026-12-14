import { apiQuery } from "@/lib/api"
import type { Definition } from "../projects/management-api"
import type { InfrastructureNode, InfrastructureSnapshot } from "./api"

export type Reserve = { cpuMillis: number; memoryMiB: number }
export const poolQuery = apiQuery<Reserve>("/admin/resource-pool")

export const resources = [
  { label: "CPU", field: "cpuMillis", request: "cpuRequestMillis", limit: "cpuLimitMillis", scale: 1000, unit: "cores" },
  { label: "Memory", field: "memoryMiB", request: "memoryRequestMiB", limit: "memoryLimitMiB", scale: 1024, unit: "GiB" },
] as const

export function eligible(node: InfrastructureNode) {
  return node.ready === true && node.cordoned === false
}

export function budget(data: InfrastructureSnapshot | null, reserve: Reserve | undefined, projects: Definition[]) {
  if (!data?.nodes.length || !reserve) return null
  let cpu = 0
  let memory = 0
  for (const node of data.nodes) {
    if (node.ready === false || node.cordoned === true) continue
    const { cpu_cores, memory_bytes } = node.allocatable
    if (!eligible(node) || cpu_cores == null || memory_bytes == null) return null
    cpu += cpu_cores
    memory += memory_bytes
  }
  const totals = { cpuMillis: Math.floor(Number((cpu * 1000).toFixed(7))), memoryMiB: Math.floor(memory / 2**20) }
  return resources.map(resource => {
    const { field, request, limit, scale, unit } = resource
    const capacity = totals[field]
    const pool = capacity - reserve[field]
    const assigned = projects.reduce((sum, p) => sum + p.development[request], 0)
    const limits = projects.reduce((sum, p) => sum + p.development[limit], 0)
    const format = (n: number) => `${n / scale} ${unit === "cores" && n === scale ? "core" : unit}`
    return { ...resource, capacity, pool, assigned, limits, available: pool - assigned, format }
  })
}
export type Budget = NonNullable<ReturnType<typeof budget>>
