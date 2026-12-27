import { Link } from "react-router"
import { PodIssue } from "@/components/common/pod-issue"
import { PodLogs } from "@/components/logs/pod-logs"
import { ResourceValues } from "@/components/common/resource-values"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { storageLabel } from "@/lib/storage-usage"
import { workspaceIssue, type Workspace } from "./api"

export function WorkspaceInfo({ workspace: w, project, compact, resources, detail, gpu, requested, used, loading }: {
  workspace: Workspace; project: string; compact: boolean; resources: boolean; detail:boolean; gpu:boolean; requested:boolean; used?: number; loading: boolean
}) {
  const issue = workspaceIssue(w)
  const placement = w.pods === null ? <p>Pod placement unavailable</p> :
    w.pods?.map((pod,i) => <div key={pod.name ?? i} className="flex flex-wrap items-center gap-2">
      <span>{pod.node_name ?? "Awaiting placement"} · {pod.phase}</span>
      <PodIssue reason={pod.reason} causes={pod.causes} />
      {!compact && pod.name && <PodLogs project={project} pod={pod.name}/>}
    </div>)
  return <div className="@container w-full space-y-3 text-xs">
    {resources && <ResourceValues values={{
      CPU: cpuLabel(w.cpu / 1000), Memory: memoryLabel(w.memory * 2 ** 20),
      ...(gpu && w.gpu > 0 ? { GPU: w.gpu } : {}),
      ...(requested ? {"Home requested": storageLabel(w.home * 2 ** 30)} : {}),
      "Home used": loading ? "Loading…" : storageLabel(used),
    }} />}
    {(issue || w.state === "Starting") && <div className={issue ? "space-y-1 rounded-md bg-destructive-subtle/40 p-2" : "space-y-1"}>
      {placement}
      <Link className="font-medium text-primary underline" to={"/projects/"+project+"/resources?section=events"}>
        {issue ? "Troubleshoot" : "View progress"}
      </Link>
    </div>}
    {!compact && detail && <div className="space-y-2 border-t pt-4 text-sm">
      <h3 className="font-semibold">Runtime details</h3>
      <p>Image · {w.image}</p>
      {!issue && w.state !== "Starting" && placement}
    </div>}
  </div>
}
