import { formatDateTime } from "@/lib/datetime"
import type { ReactNode } from "react"
import { RelativeTime } from "@/components/common/refresh"
import { CopyButton } from "@/components/operations/copy-button"
import { ResourcePage, useResourceNavigation } from "@/components/common/resource-page"
import { useSearchParams } from "react-router"
import { StatusBadge } from "@/components/common/status-badge"
import { useStorageUsage } from "@/lib/storage-usage"

import { WorkspaceApplication } from "./workspace-application"
import { WorkspaceInfo } from "./workspace-info"
import { WorkspaceActions } from "./workspace-actions"
import type { Workspace } from "./api"

type Entry = { project: string; workspace: Workspace }

export function useWorkspaceSelection(ready = false) {
  const [params] = useSearchParams()
  const nav = useResourceNavigation("workspace", ["workspaceProject"], ready)
  return {
    ...nav,
    scope: params.get("workspaceProject") ?? params.get("project"),
    select: (project: string, workspace: string) => nav.open(workspace, { workspaceProject: project }),
  }
}

export function WorkspacePage({
  entry,
  close,
  children,
  available,
}: {
  available: boolean
  entry?: Entry
  close: () => void
  children?: ReactNode
}) {
  return (
    <ResourcePage name="Workspace" removed={available && !entry} back="Workspaces" close={close}>
      {children}
      {entry ? (
        <WorkspaceDetail key={entry.project + entry.workspace.id} {...entry} />
      ) : (
        <p role="alert">Workspace unavailable.</p>
      )}
    </ResourcePage>
  )
}

function WorkspaceDetail({ project, workspace: w }: Entry) {
  const started = w.pods?.find((p) => p.started_at)?.started_at
  const usage = useStorageUsage(project, true)
  return (
    <>
      <div className="shrink-0 border-b pb-4 [overflow-wrap:anywhere]">
        <h2 className="text-lg font-semibold">{w.name}</h2>
        <p className="text-sm text-muted-foreground">{project}</p>
      </div>
      <div className="space-y-5 pt-4 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StatusBadge status={w.state} />
          <WorkspaceActions project={project} workspace={w} />
        </div>
        {w.starter && w.starter !== "blank" && <WorkspaceApplication project={project} workspace={w} />}
        <div className="text-xs text-muted-foreground">
          <div className="flex items-center gap-1">
            Home · <code>{w.id}</code>
            <CopyButton text={w.id} label="Copy claim name" />
          </div>
          {started && (
            <p>
              Pod started · {formatDateTime(started)} · <RelativeTime time={Date.parse(started)} />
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
          resources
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
