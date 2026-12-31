import { active, type Run } from "./pipeline-state"
import { runningRefreshMs, dashboardRefreshMs } from "@/lib/dashboard-query"
export type History = {
  latest_failed?: Run | null
  stamp?: string | null
  schedule?: string
  next_run?: string
  broken?: boolean
  paused: boolean
  runs: Run[]
  more: boolean
}

export function runPolicy(data: History, page: number, submitting: boolean, uncertain: boolean) {
  const running = data.runs.some((r) => active(r.state))
  const historical = page > 1
  const blocked = historical || submitting || !!data.broken
  const retryBlocked = blocked || data.paused || running
  return {
    running,
    historical,
    retryBlocked,
    launchBlocked: retryBlocked || uncertain,
    controlsBlocked: blocked || uncertain,
  }
}
export function historyInterval(data: History | undefined, page: number) {
  if (data?.runs.some((r) => active(r.state))) return runningRefreshMs
  return page === 1 ? dashboardRefreshMs : false
}
