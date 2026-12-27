import { RelativeTime } from "@/components/common/refresh"
import { CopyButton } from "@/components/operations/copy-button"
import type { ReactNode } from "react"
import { useSearchParams } from "react-router"
import { SplitView, SummaryItem } from "@/components/common/split-view"
import { StatusBadge } from "@/components/common/status-badge"
import { useStorageUsage } from "@/lib/storage-usage"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { WorkspaceInfo } from "./workspace-info"
import { WorkspaceActions } from "./workspace-actions"
import { workspaceIssue, type Workspace } from "./api"

type Entry = { project: string; workspace: Workspace }

export function useWorkspaceSelection() {
  const [params, update] = useSearchParams()
  function select(project?: string, workspace?: string) {
    const next = new URLSearchParams(params)
    if (workspace && project) {
      if (next.get("create") === "workspace") next.delete("create")
      next.set("workspace", workspace)
      next.set("workspaceProject", project)
    } else {
      next.delete("workspace")
      next.delete("workspaceProject")
    }
    update(next, { replace: true })
  }
  return { id: params.get("workspace"), scope: params.get("workspaceProject") ?? params.get("project"), select }
}

export function WorkspaceSplit({
  entries,
  resources,
  children,
}: {
  entries: Entry[]
  resources: boolean
  children: ReactNode
}) {
  const { id, scope, select } = useWorkspaceSelection()
  const selected = entries.find((row) => row.workspace.id === id && (!scope || scope === row.project))
  return (
    <SplitView
      name="Workspace"
      selected={selected?.workspace.id}
      close={() => select()}
      detail={
        selected && <WorkspaceDetail key={selected.project + "/" + id} {...selected} resources={resources} />
      }
      summary={
        selected &&
        entries.map((row) => {
          const { project, workspace: w } = row
          return (
            <SummaryItem
              key={project + "/" + w.id}
              selected={selected === row}
              choose={() => select(project, w.id)}
              label={[project, w.name, w.state].join(" ")}
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <strong>{w.name}</strong>
                <StatusBadge status={w.state} />
              </span>
              <span className="block text-xs text-muted-foreground">
                {project} · {w.image.split("/").pop()?.split("@")[0]}
              </span>
              {resources && (
                <span className="block text-xs tabular-nums">
                  {cpuLabel(w.cpu / 1000)} · {memoryLabel(w.memory * 2 ** 20)}
                  {w.gpu ? " · " + w.gpu + " GPU" : ""}
                </span>
              )}
              {workspaceIssue(w) && (
                <span className="block text-xs font-medium text-destructive">Needs attention</span>
              )}
            </SummaryItem>
          )
        })
      }
    >
      {children}
    </SplitView>
  )
}

function WorkspaceDetail({ project, workspace: w, resources }: Entry & { resources: boolean }) {
  const started = w.pods?.find((p) => p.started_at)?.started_at
  const usage = useStorageUsage(project, resources)
  return (
    <>
      <div className="shrink-0 border-b pb-4 pr-20 [overflow-wrap:anywhere]">
        <h2 className="text-lg font-semibold">{w.name}</h2>
        <p className="text-sm text-muted-foreground">{project}</p>
      </div>
      <div className="min-h-0 space-y-5 overflow-y-auto py-4 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StatusBadge status={w.state} />
          <WorkspaceActions project={project} workspace={w} />
        </div>
        <div className="text-xs text-muted-foreground">
          <div className="flex items-center gap-1">
            Home · <code>{w.id}</code>
            <CopyButton text={w.id} label="Copy claim name" />
          </div>
          {started && (
            <p>
              Pod started · {new Date(started).toLocaleString()} · <RelativeTime time={Date.parse(started)} />
            </p>
          )}
        </div>
        {usage.error && (
          <p role="status" className="text-xs text-muted-foreground">
            Home usage unavailable.
          </p>
        )}
        <WorkspaceInfo
          workspace={w}
          project={project}
          compact={false}
          resources={resources}
          gpu
          requested
          detail
          used={usage.data?.used?.[w.id]}
          loading={usage.loading}
        />
      </div>
    </>
  )
}
