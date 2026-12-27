import { WorkspaceSplit } from "./workspace-split"
import { useDraftGuard } from "@/components/common/unsaved-changes"
import { useWorkspaceChange } from "./workspace-actions"
import { WorkspaceRows } from "./workspace-rows"
import { useStorageUsage } from "@/lib/storage-usage"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Link, useSearchParams } from "react-router"
import { Plus, SquareTerminal } from "lucide-react"
import { workspaceQuery, type Inventory } from "./api"
import { Button } from "@/components/ui/button"
import { Card, CardTitle } from "@/components/ui/card"
import { WorkspaceForm } from "./workspace-form"

export function Workspaces({project,inventory,gpu=true,requested=true,compact=false,resources=true,featured}: {
  project:string;inventory?:Inventory;gpu?:boolean; requested?:boolean;compact?:boolean;resources?:boolean;featured?:string
}) {
  const base = `/projects/${encodeURIComponent(project)}/workspaces`
  const query = useDashboardQuery({...workspaceQuery(base), enabled:!inventory})
  const data = inventory ?? query.data
  const usage = useStorageUsage(project, resources && !!data?.items.length)
  const [params, setParams] = useSearchParams()
  const creating = !compact && params.get("create") === "workspace" && (!inventory || params.get("project") === project)
  function setCreating(value: boolean) {
    const next = new URLSearchParams(params)
    if (value) {
      next.set("create", "workspace")
      if (inventory) next.set("project", project)
    } else next.delete("create")
    setParams(next, { replace: true })
  }
  const change = useWorkspaceChange(project)
  const list = <Card className="min-w-0 gap-4 p-5 shadow-none">
    {featured ? <div className="flex flex-wrap items-center gap-2">
      <SquareTerminal className="size-4 text-primary" />
      <h2>{featured}</h2>
      <Link className="ml-auto text-sm font-medium hover:underline" to="/workspaces">All workspaces</Link>
    </div> : <div className="flex flex-wrap items-center gap-3">
      <SquareTerminal className="size-5" />
      <CardTitle className="mr-auto">{inventory?<Link className="hover:underline" to={"/projects/"+project+"/workspaces"}>{project}</Link>:"My workspaces"}</CardTitle>
      {!compact && <Button variant={creating ? "outline" : "default"} disabled={change.isPending || (!creating && !data?.images.length)} onClick={() => setCreating(!creating)}>
        {!creating && <Plus/>}{creating ? "Cancel" : "New workspace"}
      </Button>}
    </div>}
    {!compact && data && !data.images.length && <p className="text-sm">No development images are available. Contact your administrator.</p>}
    {!inventory && <QueryFeedback query={query} />}
    {change.error && <p role="alert" className="text-sm text-destructive">{change.error.message}</p>}
    {creating && data && !!data.images.length && <Creation project={project} images={data.images} change={change} close={()=>setCreating(false)}/>}
    {!compact && !creating && !!data?.images.length && data.items.length === 0 && <EmptyState message="No personal workspaces yet. Select New workspace to create one." />}
    {compact && data?.items.length===0 && <Link className="text-sm text-primary underline" to={base}>Create a workspace</Link>}
    {usage.error && <p role="status" className="text-xs text-muted-foreground">Home usage unavailable.</p>}
    {!!data?.items.length && <WorkspaceRows project={project} items={data.items} compact={compact} featured={!!featured}
      resources={resources} gpu={gpu} requested={requested} used={usage.data?.used} loading={usage.loading}/>}
  </Card>
  if (inventory || compact || creating) return list
  return <WorkspaceSplit resources={resources} entries={(data?.items ?? []).map(workspace=>({project,workspace}))}>
    {list}
  </WorkspaceSplit>
}

function Creation({project,images,change,close}: {
  project:string; images:string[]; change:ReturnType<typeof useWorkspaceChange>; close:()=>void
}) {
  const guard = useDraftGuard()
  return <>
    {guard.prompt}
    <WorkspaceForm project={project} images={images} busy={change.isPending} edit={guard.edit}
      submit={body=>change.mutate({path:"",body}, {onSuccess:()=>{guard.finish();close()}})}/>
  </>
}
