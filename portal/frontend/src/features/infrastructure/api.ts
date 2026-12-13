import { apiQuery } from "@/lib/api"

export type ComputeResources = { cpu_cores: number | null; memory_bytes: number | null }
export type InfrastructureNode = { name: string; ready: boolean | null; allocatable: ComputeResources }
export type UsageGroup = {
  name: "platform" | "projects" | "system" | "other"
  usage: ComputeResources
  namespaces: { namespace: string; usage: ComputeResources }[]
}
type InfrastructureTotals = {
  status: "live"
  evaluated_at: string
  capacity: ComputeResources
  allocatable: ComputeResources
  usage: ComputeResources
}
export type InfrastructureSnapshot = InfrastructureTotals & {
  nodes: InfrastructureNode[]
  usage_groups: UsageGroup[]
}

type InfrastructureSummary = InfrastructureTotals & { platform_usage: ComputeResources }
export type InfrastructureMetrics = InfrastructureSnapshot | InfrastructureSummary
export function infrastructureQuery(restricted: boolean) {
  return apiQuery<InfrastructureMetrics | { status: "disabled" }>(
    restricted ? "/infrastructure/summary" : "/infrastructure",
  )
}
