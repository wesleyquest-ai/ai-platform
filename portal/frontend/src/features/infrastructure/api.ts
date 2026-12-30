import { apiQuery } from "@/lib/api"

export type ComputeResources = { cpu_cores: number | null; memory_bytes: number | null }
type Allocation = { requests?: ComputeResources; limits?: ComputeResources }
export type InfrastructureNode = Allocation & {
  namespace_usage?: Record<string, ComputeResources>
  namespace_requests?: Record<string, ComputeResources>
  name: string
  asset_id?: string | null
  hostname?: string | null
  cluster?: string | null
  ready: boolean | null
  allocatable_pods?: number | null
  cordoned: boolean | null
  allocatable: ComputeResources
  capacity?: ComputeResources
  usage?: ComputeResources
  host_usage?: ComputeResources
  memory_pressure?: boolean | null
  disk_pressure?: boolean | null
}
type ServicePod = { images?:string[]; restarts?:number|null;name: string; phase: string; ready: boolean | null }
export type NamespaceMetrics = Allocation & {
  namespace: string
  usage: ComputeResources
  service?: string | null
  service_status?: string | null
  active_pods?: number | null
  pods?: ServicePod[] | null
}
export type ServiceHistory = { namespaces: Record<string, (ComputeResources & { timestamp: number })[]> }
export type UsageGroup = {
  name: "platform" | "projects" | "system" | "other"
  usage: ComputeResources
  namespaces: NamespaceMetrics[]
}
type InfrastructureTotals = {
  status: "live"
  evaluated_at: string
  capacity: ComputeResources
  allocatable: ComputeResources
  usage: ComputeResources
}
export type InfrastructureSnapshot = InfrastructureTotals & Allocation & {
  grafana_namespace_dashboard?: string | null
  service_labels_available?: boolean
  metrics_available: boolean
  namespace_count: number | null
  running_pods: number | null
  pending_pods: number | null
  pending_reasons?:Record<string,Record<string,number>>
  nodes: InfrastructureNode[]
  usage_groups: UsageGroup[]
}

export function infrastructureQuery() {
  return apiQuery<InfrastructureSnapshot | { status: "disabled" }>("/infrastructure")
}
