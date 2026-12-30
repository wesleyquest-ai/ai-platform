import { Link } from "react-router"
import { canReadContainerLogs, PodIssue, storageIssue } from "@/components/common/pod-issue"
import { PodLogs } from "@/components/logs/pod-logs"
import { ResourceValues } from "@/components/common/resource-values"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { storageLabel } from "@/lib/storage-usage"
import { workspaceIssue, type Workspace } from "./api"

export function WorkspaceStorageLink({ workspace, project }: { workspace: Workspace; project: string }) {
  if (!workspace.pods?.some((pod) => storageIssue(pod.reason, pod.causes))) return null
  return (
    <Link
      className="focus-ring mr-3 font-medium text-primary underline"
      to={"/projects/" + project + "/resources?section=storage"}
    >
      Check storage
    </Link>
  )
}

export function WorkspaceInfo({
  workspace: w,
  project,
  compact,
  resources,
  detail,
  gpu,
  requested,
  used,
  loading,
}: {
  workspace: Workspace
  project: string
  compact: boolean
  resources: boolean
  detail: boolean
  gpu: boolean
  requested: boolean
  used?: number
  loading: boolean
}) {
  const issue = workspaceIssue(w)
  const placement =
    w.pods === null ? (
      <p>Pod placement unavailable</p>
    ) : (
      w.pods?.map((pod, i) => (
        <div key={pod.name ?? i} className="flex flex-wrap items-center gap-2">
          <span>
            {pod.node_asset_id ?? pod.node_name ?? "Awaiting placement"} · {pod.phase}
          </span>
          <PodIssue reason={pod.reason} causes={pod.causes} />
          {!compact && pod.name && canReadContainerLogs(pod.reason, pod.causes) && (
            <PodLogs project={project} pod={pod.name} />
          )}
        </div>
      ))
    )
  return (
    <div className="@container w-full space-y-3 text-xs">
      {resources && (
        <ResourceValues
          values={{
            CPU: cpuLabel(w.cpu / 1000),
            Memory: memoryLabel(w.memory * 2 ** 20),
            ...(gpu && w.gpu > 0 ? { GPU: w.gpu } : {}),
            ...(requested
              ? {
                  "Home requested": storageLabel(w.home * 2 ** 30),
                  "Home used": loading ? "Loading…" : storageLabel(used),
                }
              : {}),
          }}
        />
      )}
      {(issue || w.state === "Starting") && (
        <div className={issue ? "space-y-1 rounded-md bg-destructive-subtle/40 p-2" : "space-y-1"}>
          {!compact && (
            <ol aria-label="Startup progress" className="space-y-1">
              {(
                [
                  ["Home volume", w.storage_ready],
                  ["Node assigned", w.pods?.some((p) => !!p.node_name)],
                  ["Pod running", w.pods?.some((p) => p.phase === "Running")],
                  ["IDE ready", w.state === "Running"],
                ] as const
              ).map(([label, ready]) => (
                <li key={label}>
                  {label} · {ready === undefined ? "Unknown" : ready ? "Ready" : "Waiting"}
                </li>
              ))}
            </ol>
          )}
          {w.pods?.some((p) => p.delayed) && (
            <p className="font-medium text-warning">
              Pending for at least 5 minutes. Check scheduling and volume events.
            </p>
          )}
          {placement}
          <WorkspaceStorageLink workspace={w} project={project} />
          <Link
            className="font-medium text-primary underline"
            to={"/projects/" + project + "/resources?section=events"}
          >
            {issue ? "Troubleshoot" : "View progress"}
          </Link>
        </div>
      )}
      {!compact && detail && (
        <div className="space-y-2 border-t pt-4 text-sm">
          <h3 className="font-semibold">Runtime details</h3>
          <p>Image · {w.image}</p>
          {!issue && w.state !== "Starting" && placement}
        </div>
      )}
    </div>
  )
}
