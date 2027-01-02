import { dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"

export type Release = {
  state?: "attention" | "Progressing" | "Healthy"
  stage?: "observing" | "updating" | "replacing" | "starting" | "available" | "scaled_down" | "stalled"
  pod_settings?: { cpu: string | null; memory: string | null; port: number | null } | null
  exposure?: string
  external_url?: string
  managed?: boolean
  production_configured?: boolean
  project: string
  service: string
  application: string
  environment: string
  namespace: string
  health: string
  sync: string
  revision: string | null
  operation: string | null
  ready: number | null
  desired: number | null
  images: string[]
  conditions: string[]
  history: { revision: string | null; deployed: string | null }[]
}

export type DeploymentDetailData = Release & {
  traffic?: { requests: number; errors: number; end: number } | null
  access?: { url: string; port: number; workspace: boolean } | null
  source_repository?: string
  started?: string
  finished?: string
  resources?: { kind: string; name: string; sync: string | null }[]
  rollout?: {
    updated: number
    available: number
    issues: string[]
    replicas: string[]
    pods: { name: string; phase: string; is_ready: boolean; reason: string | null; restarts: number }[]
    events: { time: string; object: string; type: string; reason: string; hint?: string | null }[]
  }
}

export const deploymentKey = ["deployments"] as const

export function deploymentDetailsQuery<T extends Release>(params: URLSearchParams) {
  return apiQuery<T[]>("/deployments?" + params, [...deploymentKey, "details", params.toString()])
}

export const deploymentQuery = (project?: string) =>
  apiQuery<Release[]>("/deployments" + (project ? "?project=" + encodeURIComponent(project) : ""), [
    ...deploymentKey,
    "list",
    project ?? null,
  ])

export type ReleaseSummary = Pick<
  Release,
  | "state"
  | "project"
  | "service"
  | "application"
  | "environment"
  | "health"
  | "sync"
  | "operation"
  | "ready"
  | "desired"
>
export const deploymentSummaryQuery = apiQuery<ReleaseSummary[]>("/deployments?summary=true", [
  ...deploymentKey,
  "summary",
])

export const failed = (r: ReleaseSummary) => ["Failed", "Error"].includes(r.operation ?? "")
// During a rolling upgrade, older API responses do not include state.
export const attention = (r: ReleaseSummary) =>
  r.state
    ? r.state === "attention"
    : r.sync !== "Synced" ||
      failed(r) ||
      (r.health === "Healthy" && r.ready != null && r.desired != null && r.ready < r.desired) ||
      !["Healthy", "Progressing"].includes(r.health)

export const progressing = (r: ReleaseSummary) => r.state === "Progressing" || r.operation === "Running" || r.health === "Progressing"

export function refreshInterval(query: { state: { data?: ReleaseSummary[] } }) {
  return query.state.data?.some(progressing) ? runningRefreshMs : dashboardRefreshMs
}

export function releaseState(row: Release) {
  return row.state ?? (attention(row) ? "attention" : progressing(row) ? "Progressing" : row.health)
}
