import { RelativeTime } from "@/components/common/refresh"
import { State } from "./pipeline-state"
import type { Snapshot, Health } from "./pipeline-api"
export function SnapshotView({
  data,
  loading,
  previous,
  stale,
}: {
  data?: Snapshot | null
  previous?: Health["previous"]
  stale?: boolean | null
  loading: boolean
}) {
  if (loading) return <span className="text-xs text-muted-foreground">Loading…</span>
  if (!data)
    return (
      <span className="grid gap-1 text-xs text-warning">
        <span>{stale ? "Outdated · Refresh pending" : "Status unavailable"}</span>
        {previous && (
          <span className="text-muted-foreground">
            Last observed · {previous.state ?? "No runs"} · <RelativeTime time={Date.parse(previous.at)} />
          </span>
        )}
      </span>
    )
  if (data.broken) return <span className="text-xs text-destructive">Import error or stale DAG</span>
  const run = data.runs[0]
  return (
    <span className="grid gap-1 text-left">
      <span className="flex flex-wrap items-center gap-2">
        {run ? <State state={run.state} /> : <span className="text-xs">No runs yet</span>}
        {data.paused && <span className="text-xs text-warning">Paused</span>}
      </span>
      {run && <RelativeTime time={Date.parse(run.time)} />}
    </span>
  )
}
