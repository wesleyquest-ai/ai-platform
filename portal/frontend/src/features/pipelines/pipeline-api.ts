import { useDashboardQuery, dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"
import { active, type Run } from "./pipeline-state"
import { apiQuery } from "@/lib/api"
import { envs } from "@/components/common/environment-table"
export { envs }
export type Env = (typeof envs)[number]
export type Snapshot = {
  stamp?: string | null
  paused: boolean
  broken?: boolean
  runs: Run[]
  schedule?: string
  next_run?: string
}
export type Health = {
  previous?: { at: string; state: string | null } | null
  checked: string | null
  stale: boolean | null
  snapshot: Snapshot | null
}
export type PipelineItem = { health?: Health; project: string; dag: string; environment?: Env }
export const pipelineDirectory = apiQuery<{ items: PipelineItem[]; unavailable: string[] }>(
  "/pipelines?env=all",
)
export type Directory = {
  prod_failed?: number
  counts?: Record<string, number>
  page?: number
  pending?: number
  total?: number
  selected?: PipelineItem[]
  items: PipelineItem[]
  bindings?: { project: string; environment: Env; status: string }[]
  projects?: string[]
  unavailable: string[]
}
export function healthInterval(states: (Health | undefined)[]) {
  if (states.some((h) => h && !h.checked)) return 3000
  return states.some((h) => active(h?.snapshot?.runs[0]?.state ?? "")) ? runningRefreshMs : dashboardRefreshMs
}
export function usePipelineHealth(
  scope = "",
  env = "",
  enabled = true,
  view: "overview" | "full" | "list" = "full",
  filters?: URLSearchParams,
) {
  const params = new URLSearchParams({ env: env || "all", health: "true" })
  if (scope) params.set("project", scope)
  if (view !== "full") params.set("view", view)
  if (filters) for(const key of filters.getAll("pin"))params.append("pin",key)
  if (filters)
    for (const key of ["q", "page", "status", "sort", "source", "dag"]) {
      const value = filters.get(key)
      if (value) params.set(key, value)
    }
  return useDashboardQuery({
    ...apiQuery<Directory>("/pipelines?" + params, ["pipeline-summary", "directory", params.toString()]),
    enabled,
    retry: false,
    staleTime: 2000,
    refetchInterval: (q) =>
      q.state.data?.pending
        ? 3000
        : q.state.data?.counts?.Running
          ? runningRefreshMs
          : healthInterval(q.state.data?.items.map((i) => i.health) ?? []),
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
