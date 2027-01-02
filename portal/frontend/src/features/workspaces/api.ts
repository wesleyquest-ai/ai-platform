import { dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"

export type Workspace = {
  starter?: "blank" | "fastapi" | "git"
  repository?: string
  version?: string
  storage_ready?: boolean
  pods?:
    | null
    | {
        delayed?: boolean
        started_at?: string
        name?: string
        node_asset_id?: string | null
        node_name: string | null
        phase: string
        reason: string | null
        causes?: string[]
      }[]
  id: string
  name: string
  state: string
  image: string
  cpu: number
  memory: number
  gpu: number
  home: number
}
export type Inventory = {
  image_info?: Record<string, { digest: string; notes: string }>
  items: Workspace[]
  images: string[]
}
export type Mine = { enabled: boolean; projects: Record<string, Inventory | null> }

function transitioning(inventory?: Inventory | null) {
  return inventory?.items.some((item) => ["Starting", "Stopping", "Deleting"].includes(item.state))
}

export const mineQuery = {
  ...apiQuery<Mine>("/workspaces/mine"),
  refetchInterval: (query: { state: { data?: Mine } }) =>
    Object.values(query.state.data?.projects ?? {}).some(transitioning) ? runningRefreshMs : dashboardRefreshMs,
}

export function workspacePath(project: string) {
  return "/projects/" + encodeURIComponent(project) + "/workspaces"
}

export function workspaceQuery(project: string) {
  const path = workspacePath(project)
  return {
    ...apiQuery<Inventory>(path),
    refetchInterval: (query: { state: { data?: Inventory } }) =>
      transitioning(query.state.data) ? runningRefreshMs : dashboardRefreshMs,
  }
}

export function problemPod(w: Workspace) {
  return w.pods?.find(
    (p) =>
      p.delayed ||
      p.phase === "Failed" ||
      (p.reason && !["ContainerCreating", "PodInitializing", "Completed"].includes(p.reason)),
  )
}

export function workspaceIssue(w: Workspace) {
  return ["Failed", "Error", "DeleteFailed"].includes(w.state) || !!problemPod(w)
}
