import { formatDateTime } from "@/lib/datetime"
import type { DeploymentDetailData as Detail } from "./api"
import { PodIssue } from "@/components/common/pod-issue"
import { CopyButton } from "@/components/operations/copy-button"

export function DeploymentEvents({ row }: { row: Detail }) {
  const live = row.rollout
  return (
    <>
      {[...row.conditions, ...(live?.issues ?? [])].map((c, i) => (
        <p key={i} className="text-destructive">
          {c}
        </p>
      ))}
      {!live?.events.length && <p>No recent events available.</p>}
      {live?.events.map((event, i) => (
        <div key={i} className="border-b pb-2">
          <div className="text-xs text-muted-foreground">
            {event.time ? formatDateTime(event.time) : "—"} · {event.object}
          </div>
          <span className={event.type === "Warning" ? "text-destructive" : "font-medium"}>
            {event.type} · {event.reason}
          </span>
          {event.hint && <p>{event.hint}</p>}
        </div>
      ))}
    </>
  )
}
export function DeploymentResources({ row, permitted }: { row: Detail; permitted: boolean }) {
  const live = row.rollout
  return (
    <>
      {row.resources?.map((r) => (
        <p key={r.kind + "/" + r.name}>
          {r.kind} / {r.name} · {r.sync ?? "—"}
        </p>
      ))}
      {live?.replicas.map((name) => (
        <p key={name}>ReplicaSet / {name}</p>
      ))}
      <h3 className="font-semibold">Pods</h3>
      {!live?.pods.length && <p>No matching Pods reported.</p>}
      {live?.pods.map((p) => (
        <div key={p.name} className="border-b pb-2">
          <div className="flex items-center gap-2">
            <code>{p.name}</code>
            <CopyButton text={p.name} label="Copy pod name" />
          </div>
          <p>
            {p.phase} · {p.is_ready ? "Ready" : "Not ready"} · Restarts {p.restarts}
          </p>
          <PodIssue reason={p.reason} canViewLogs={permitted} />
        </div>
      ))}
    </>
  )
}
