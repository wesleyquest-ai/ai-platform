import { apiQuery, type DemoList } from "@/lib/api"

type Readings = Record<string, { cpu: number | null; memory: number | null }>

export function podMetricsQuery(project: string, production: boolean) {
  return apiQuery<Readings>(
    `/projects/${project}/pod-metrics${production ? "?environment=prod" : ""}`,
    [production ? "production" : "development", project, "pod-metrics"],
  )
}

type ProjectIdentity = { id: string; name: string; namespace: string }
type KubernetesProjectStatus = "Healthy" | "Needs attention" | "No workloads" | "Completed"

export type Project = ProjectIdentity & { team: string; environment: string; status: string }
export type KubernetesProject = ProjectIdentity & {
  status: KubernetesProjectStatus | "Unavailable"
  development_status?: string
  production_status?: string
  lifecycle?: string
  pod_quota?: number
  pod_count: number | null
}
export type Quota = { requested: number; quota: number; actual: number; unit: string }
type Workload = { name: string; ready: number; desired: number; status: string; reason: string | null }
export type KubernetesProjectDetail = {
  id: string
  name?: string
  native_workspaces?: boolean
  demo: false
  namespace: string
  status: KubernetesProjectStatus
  pods: { node_asset_id?: string | null; node_name?: string | null; restarts: number; created_at: string | null; name: string; phase: string; ready: number; total: number; reason: string | null }[]
  quotas: {
    name: string
    entries: { resource: string; used: string | null; hard: string }[]
  }[]
}
type ProjectDetail =
  | { demo: true; project: Project; cpu: Quota; memory: Quota; workloads: Workload[] }
  | KubernetesProjectDetail

export const attentionStatuses = new Set(["Needs attention", "Unavailable", "Provisioning"])

export type ProjectDirectory = DemoList<Project> | { demo: false; items: KubernetesProject[]; counts?:Record<string,number>;page?:number;total?:number }
export const projectsQuery = apiQuery<ProjectDirectory>("/projects")
export const projectQuery = (id: string) => apiQuery<ProjectDetail>(`/projects/${encodeURIComponent(id)}`)

export type UsageReading = {
  status: "available" | "no_data" | "unavailable" | "not_configured"
  value: number | null
}
export type ProjectUsage = {
  evaluated_at: string | null
  cpu_cores: UsageReading
  memory_bytes: UsageReading
}
export const projectUsageQuery = (id: string, production=false) =>
  apiQuery<ProjectUsage>(`/projects/${encodeURIComponent(id)}/usage${production?"?environment=prod":""}`)
