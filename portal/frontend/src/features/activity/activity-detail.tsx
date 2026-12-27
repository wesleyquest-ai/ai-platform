import { Link } from "react-router"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { StatusBadge } from "@/components/common/status-badge"
import { activityQuery, type Operation } from "@/components/operations/api"
import { operationLabels } from "@/components/operations/labels"
import { OperationPanel } from "@/components/operations/operation-panel"
import { useDashboardQuery } from "@/lib/dashboard-query"

export function ActivityDetail({id, selected, admin}: {id:string; selected?:Operation; admin:boolean}) {
  // Links and a refresh can leave the selected item outside the current page.
  const lookup = useDashboardQuery({...activityQuery("operation="+encodeURIComponent(id)),enabled:!selected})
  const op = selected ?? lookup.data?.items.find(row=>row.id===id)
  if (!op) return <><QueryFeedback query={lookup}/>
    {lookup.data && <EmptyState message="Activity unavailable or access removed."/>}</>
  if (op.kind === "service" || (admin && op.kind !== "workspace"))
    return <OperationPanel id={id} service={op.kind === "service"}/>
  const {title,target} = operationLabels(op)
  return <div className="space-y-4 overflow-y-auto text-sm [overflow-wrap:anywhere]">
    <header className="pr-20">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className="text-muted-foreground">{target}</p>
    </header>
    <StatusBadge status={op.status}/>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 border-t pt-4">
      {op.kind==="workspace" && <><dt>Project</dt><dd>{op.project}</dd></>}
      <dt>Requested by</dt><dd>{op.username}</dd>
      <dt>Started</dt><dd>{new Date(op.started_at).toLocaleString()}</dd>
      {op.status!=="Running" && <><dt>Finished</dt><dd>{new Date(op.updated_at).toLocaleString()}</dd></>}
      <dt>Operation ID</dt><dd>{op.id}</dd>
    </dl>
    {op.failure && <p role="alert" className="text-destructive">{op.failure}</p>}
    {op.kind==="workspace" && op.status==="Succeeded" &&
      <p className="text-muted-foreground">Request accepted. Check Workspaces for the current runtime state.</p>}
    {op.kind==="workspace" && op.own && op.action!=="delete" && <Link className="block text-primary hover:underline"
      to={"/workspaces?"+new URLSearchParams({project:op.project,...(op.workspace_id ? {workspace:op.workspace_id} : {})})}>
      View workspaces
    </Link>}
  </div>
}
