import { WorkspaceSplit } from "./workspace-split"
import { useDraftGuard } from "@/components/common/unsaved-changes"
import { useWorkspaceChange } from "./use-workspace-change"
import { WorkspaceRows } from "./workspace-rows"
import { useStorageUsage } from "@/lib/storage-usage"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Link, useSearchParams } from "react-router"
import { Plus, SquareTerminal } from "lucide-react"
import { workspacePath, workspaceQuery, type Inventory } from "./api"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { WorkspaceForm } from "./workspace-form"

export function Workspaces({
  project,
  inventory,
  gpu = true,
  requested = true,
  compact = false,
  resources = true,
  featured,
}: {
  project: string
  inventory?: Inventory
  gpu?: boolean
  requested?: boolean
  compact?: boolean
  resources?: boolean
  featured?: string
}) {
  const base = workspacePath(project)
  const query = useDashboardQuery({ ...workspaceQuery(project), enabled: !inventory })
  const data = inventory ?? query.data
  const usage = useStorageUsage(project, resources && !!data?.items.length)
  const [params, setParams] = useSearchParams()
  const creating =
    !compact && params.get("create") === "workspace" && (!inventory || params.get("project") === project)
  function setCreating(value: boolean) {
    const next = new URLSearchParams(params)
    next.delete("copy")
    next.delete("edit")
    change.reset()
    if (value) {
      next.set("create", "workspace")
      if (inventory) next.set("project", project)
    } else next.delete("create")
    setParams(next, { replace: true })
  }
  const editing = creating && params.has("edit")
  const sourceId = creating ? (params.get("edit") ?? params.get("copy")) : null
  const source = data?.items.find((w) => w.id === sourceId)
  const unavailable =
    sourceId !== null && (!source || (editing && (source.state !== "Stopped" || !source.version)))
  const change = useWorkspaceChange(project, editing ? source?.id : undefined)
  const list = (
    <Card className="min-w-0 gap-4 p-5 shadow-none">
      {featured ? (
        <div className="flex flex-wrap items-center gap-2">
          <SquareTerminal className="size-4 text-primary" />
          <h2>{featured}</h2>
          <Link className="ml-auto text-sm font-medium hover:underline" to="/workspaces">
            All workspaces
          </Link>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <SquareTerminal className="size-5" />
          <CardTitle className="mr-auto">
            {inventory ? (
              <Link className="hover:underline" to={"/projects/" + project + "/workspaces"}>
                {project}
              </Link>
            ) : (
              "My workspaces"
            )}
          </CardTitle>
          {!compact && (
            <Button
              variant={creating ? "outline" : "default"}
              disabled={change.isPending || (!creating && !data?.images.length)}
              onClick={() => setCreating(!creating)}
            >
              {!creating && <Plus />}
              {creating ? "Cancel" : "New workspace"}
            </Button>
          )}
        </div>
      )}
      {!compact && data && !data.images.length && (
        <p className="text-sm">No development images are available. Contact your administrator.</p>
      )}
      {!inventory && <QueryFeedback query={query} />}
      {change.error && (
        <p role="alert" className="text-sm text-destructive">
          {change.error.message}
        </p>
      )}
      {creating &&
        data &&
        !!data.images.length &&
        (unavailable ? (
          <p role="alert">Workspace unavailable. Cancel and check its status.</p>
        ) : (
          <Creation
            key={project + ":" + editing + ":" + sourceId}
            source={source}
            editing={editing}
            data={data}
            project={project}
            change={change}
            close={() => setCreating(false)}
          />
        ))}
      {!compact && !creating && !!data?.images.length && data.items.length === 0 && (
        <EmptyState message="No personal workspaces yet. Select New workspace to create one." />
      )}
      {compact && data?.items.length === 0 && (
        <Link className="text-sm text-primary underline" to={base}>
          Create a workspace
        </Link>
      )}
      {usage.error && (
        <p role="status" className="text-xs text-muted-foreground">
          Home usage unavailable.
        </p>
      )}
      {!!data?.items.length && (
        <WorkspaceRows
          project={project}
          items={data.items}
          compact={compact}
          featured={!!featured}
          resources={resources}
          gpu={gpu}
          requested={requested}
          used={usage.data?.used}
          loading={usage.loading}
        />
      )}
    </Card>
  )
  if (inventory || compact || creating) return list
  return (
    <WorkspaceSplit
      resources={resources}
      entries={(data?.items ?? []).map((workspace) => ({ project, workspace }))}
    >
      {list}
    </WorkspaceSplit>
  )
}

function Creation({
  project,
  data,
  change,
  close,
  source,
  editing,
}: {
  project: string
  data: Inventory
  source?: Inventory["items"][number]
  editing: boolean
  change: ReturnType<typeof useWorkspaceChange>
  close: () => void
}) {
  const guard = useDraftGuard()
  return (
    <>
      {guard.prompt}
      <WorkspaceForm
        project={project}
        images={data.images}
        imageInfo={data.image_info}
        names={data.items.map((w) => w.name)}
        source={source}
        editing={editing}
        busy={change.isPending}
        edit={guard.edit}
        submit={(body) =>
          change.mutate(
            { path: editing ? "/" + source!.id + "/settings" : "", body },
            {
              onSuccess: () => {
                guard.finish()
                close()
              },
            },
          )
        }
      />
    </>
  )
}
