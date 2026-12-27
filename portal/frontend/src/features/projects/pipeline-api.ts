import { useDashboardQuery, dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"
import { active, type Run } from "./pipeline-state"
import { apiQuery } from "@/lib/api"
export const envs = ["dev", "prod"] as const
export type Env = (typeof envs)[number]
export type Snapshot = { paused: boolean; broken?: boolean; runs: Run[]; schedule?: string; next_run?: string }
export type Health = { checked: string | null; stale: boolean | null; snapshot: Snapshot | null }
export type PipelineItem = { health?: Health; project: string; dag: string; environment?: Env }
export const pipelineDirectory = apiQuery<{ items: PipelineItem[]; unavailable: string[] }>("/pipelines?env=all")
type Directory = {
  items: PipelineItem[]
  bindings?: { project: string; environment: Env; status: string }[]
  projects?: string[]
  unavailable: string[]
}
export function healthInterval(states: (Health | undefined)[]) {
  if (states.some((h) => h && (!h.checked || h.stale))) return 3000
  return states.some((h) => active(h?.snapshot?.runs[0]?.state ?? "")) ? runningRefreshMs : dashboardRefreshMs
}
export function usePipelineHealth(scope = "", env = "", enabled = true) {
  const params = new URLSearchParams({ env: env || "all", health: "true" })
  if (scope) params.set("project", scope)
  return useDashboardQuery({
    ...apiQuery<Directory>("/pipelines?" + params, ["pipeline-summary", "directory", params.toString()]),
    enabled,
    retry: false,
    staleTime: 2000,
    refetchInterval: (q) => healthInterval(q.state.data?.items.map((i) => i.health) ?? []),
  })
}
export function pipelineBase(project: string, env: string) {
  return "/projects/" + encodeURIComponent(project) + (env === "prod" ? "/pipelines-prod" : "/pipelines")
}
export function pipelineLink({ project, dag, environment }: PipelineItem) {
  return (
    "/projects/" +
    encodeURIComponent(project) +
    "/pipelines?" +
    new URLSearchParams({ dag, ...(environment ? { env: environment } : {}) })
  )
}
