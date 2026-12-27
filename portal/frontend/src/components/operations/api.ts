import { dashboardRefreshMs, runningRefreshMs } from "@/lib/dashboard-query"
import { queryOptions } from "@tanstack/react-query"
import { readApi } from "@/lib/api"

export type Operation = {
  id: string
  project: string
  kind: "create" | "update" | "delete" | "service" | "workspace" | "pipeline" | "registry"
  milestones?: Pick<Entry,"phase"|"occurred_at"|"revision">[]
  run_id?:string
  own?: boolean
  workspace?: string
  workspace_id?: string | null
  service?: string
  environment?: string
  action?: string
  target?: Record<string, string | number>
  resources?: Record<string, string>
  status: "Running" | "Succeeded" | "Failed" | "Unconfirmed"
  phase: string
  started_at: string
  updated_at: string
  username: string
  actor?: string
  failure: string | null
  revision?: string | null
  commit_base?: string | null
}
export type Entry = {
  id: number
  phase: string
  occurred_at: string
  detail: string | null
  revision: string | null
  calls: { method: string; path: string; status: number | null; ms: number }[]
}
type Page = {
  items: Operation[]
  more?: boolean
  counts?: Record<"total" | "running" | "succeeded" | "failed" | "unconfirmed", number>
}
type Timeline = { op: Operation; events: Entry[] }

function operationInterval(query:{state:{data?:Page}}) {
  return query.state.data?.items.some(op=>op.status==="Running") ? runningRefreshMs : dashboardRefreshMs
}

export const latestProjects = queryOptions({
  queryKey: ["operations", "list", "latest"],
  queryFn: ({signal}) => readApi<Page>("/admin/operations?latest=true", signal),
  refetchInterval: operationInterval,
})

export const activityKey=["activity"] as const
export const activityQuery = (params: string) =>
  queryOptions({
    queryKey: [...activityKey, params],
    queryFn: ({ signal }) => readApi<Page>("/activity?" + params + "&distinguish_unknown=true", signal),
    refetchInterval: operationInterval,
  })

export const timeline = (id: string, service = false) =>
  queryOptions({
    queryKey: [service ? "service-operation" : "operations", id],
    queryFn: async ({ client, queryKey, signal }): Promise<Timeline> => {
      if (service) return readApi<Timeline>("/service-operations/" + encodeURIComponent(id), signal)
      const path = "/admin/operations/" + encodeURIComponent(id)
      const op = await readApi<Operation>(path, signal)
      const events = [...(client.getQueryData<Timeline>(queryKey)?.events ?? [])]
      // Read after the status so a terminal transition includes its final event.
      for (;;) {
        const after = events.at(-1)?.id ?? 0
        const page = await readApi<{ items: Entry[]; more: boolean }>(path + "/events?after=" + after, signal)
        events.push(...page.items)
        if (!page.more) return { op, events }
      }
    },
    refetchInterval: (query) => (query.state.data?.op.status === "Running" ? runningRefreshMs : false),
  })

export function elapsed(start: string, end: string | number) {
  const seconds = Math.max(0, Math.floor((new Date(end).getTime() - Date.parse(start)) / 1000))
  return seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + (seconds % 60) + "s"
}
