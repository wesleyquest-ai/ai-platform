import { apiQuery } from "@/lib/api"

export type ComputeResources = { cpu_cores: number | null; memory_bytes: number | null }
type Allocation = { requests?: ComputeResources; limits?: ComputeResources }
export type InfrastructureNode = Allocation & {
  name: string
  ready: boolean | null
  cordoned: boolean | null
  allocatable: ComputeResources
  capacity?: ComputeResources
  usage?: ComputeResources
  host_usage?: ComputeResources
  memory_pressure?: boolean | null
  disk_pressure?: boolean | null
}
export type UsageGroup = {
  name: "platform" | "projects" | "system" | "other"
  usage: ComputeResources
  namespaces: (Allocation & { namespace: string; usage: ComputeResources })[]
}
type InfrastructureTotals = {
  status: "live"
  evaluated_at: string
  capacity: ComputeResources
  allocatable: ComputeResources
  usage: ComputeResources
}
export type InfrastructureSnapshot = InfrastructureTotals & Allocation & {
  metrics_available: boolean
  namespace_count: number | null
  running_pods: number | null
  pending_pods: number | null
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
