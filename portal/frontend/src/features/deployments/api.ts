import { dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"

export type Release = {
  exposure?:string; external_url?:string
  managed?:boolean; production_configured?:boolean
  project: string; service: string; application: string; environment: string; namespace: string
  health: string; sync: string; revision: string | null; operation: string | null
  ready: number | null; desired: number | null; images: string[]; conditions: string[]
  history: {revision: string | null; deployed: string | null}[]
}

export const deploymentKey = ["deployments"] as const

export function deploymentDetailsQuery<T extends Release>(params: URLSearchParams) {
  return apiQuery<T[]>("/deployments?" + params, [...deploymentKey, "details", params.toString()])
}

export const deploymentQuery = (project?: string) =>
  apiQuery<Release[]>("/deployments" + (project ? "?project=" + encodeURIComponent(project) : ""),
    [...deploymentKey, "list", project ?? null])

export const failed = (r:Release) => ["Failed","Error"].includes(r.operation ?? "")
export const attention = (r: Release) => r.sync !== "Synced" || failed(r) ||
  (r.health==="Healthy" && r.ready!=null && r.desired!=null && r.ready<r.desired) ||
  !["Healthy","Progressing"].includes(r.health)

export function refreshInterval(query: { state: { data?: Release[] } }) {
  return query.state.data?.some(r => r.operation === "Running" || r.health === "Progressing")
    ? runningRefreshMs : dashboardRefreshMs
}

export function releaseState(row: Release) {
  return attention(row) ? "attention" : row.health
}
