import { apiQuery } from "@/lib/api"
import { useDashboardQuery, runningRefreshMs, dashboardRefreshMs } from "@/lib/dashboard-query"
import { RelativeTime } from "@/components/common/refresh"
import { State, active, elapsed } from "./pipeline-state"
import type { Env, Snapshot } from "./pipeline-api"
import type { Group } from "./pipeline-filters"
export function useSummary(rows: Group[], env: Env) {
  const items = rows.flatMap((row) => (row[env] && row[env].health === undefined ? [row[env]] : []))
  const params = new URLSearchParams({ env })
  for (const i of items) params.append("item", i.project + ":" + i.dag)
  const query = useDashboardQuery({
    ...apiQuery<{ items: (Snapshot | null)[] }>("/pipelines/summary?" + params, [
      "pipeline-summary",
      params.toString(),
    ]),
    enabled: !!items.length,
    retry: false,
    staleTime: 5000,
    refetchInterval: (q) =>
      q.state.data?.items.some((s) => s?.runs.some((r) => active(r.state)))
        ? runningRefreshMs
        : dashboardRefreshMs,
  })
  return { query, items: new Map(items.map((item, i) => [item, query.data?.items[i]])) }
}
export function SnapshotView({ data, loading }: { data?: Snapshot | null; loading: boolean }) {
  if (loading) return <span className="text-xs text-muted-foreground">Loading…</span>
  if (!data) return <span className="text-xs text-warning">Status unavailable</span>
  if (data.broken) return <span className="text-xs text-destructive">Import error or stale DAG</span>
  const run = data.runs[0]
  const completed = data.runs.filter((r) => ["failed", "success"].includes(r.state))
  const rate = completed.length
    ? Math.round((completed.filter((r) => r.state === "success").length * 100) / completed.length)
    : null
  return (
    <span className="grid gap-1 text-left">
      <span className="flex flex-wrap items-center gap-2">
        {run ? <State state={run.state} /> : <span className="text-xs">No runs yet</span>}
        {data.paused && <span className="text-xs text-warning">Paused</span>}
      </span>
      {run && (
        <span className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">
          <RelativeTime time={Date.parse(run.time)} />
          {elapsed(run.duration)}
        </span>
      )}
      {data.next_run && !data.paused && (
        <span className="text-xs text-muted-foreground" title={data.schedule}>
          Next · {new Date(data.next_run).toLocaleString()}
        </span>
      )}
      {run && (
        <span
          className="flex flex-wrap items-center gap-2"
          title="Last 8 runs · Success rate excludes active runs"
        >
          <span className="flex gap-1">
            {data.runs
              .slice()
              .reverse()
              .map((r) => (
                <span
                  key={r.id}
                  title={r.state + " · " + new Date(r.time).toLocaleString()}
                  className={
                    "h-3 w-1.5 rounded-sm " +
                    (r.state === "success"
                      ? "bg-success"
                      : r.state === "failed"
                        ? "bg-destructive"
                        : active(r.state)
                          ? "bg-processing"
                          : "bg-muted-foreground")
                  }
                />
              ))}
          </span>
          {rate !== null && (
            <span className="text-xs text-muted-foreground" title={completed.length + " completed"}>
              {rate}% success
            </span>
          )}
        </span>
      )}
    </span>
  )
}
