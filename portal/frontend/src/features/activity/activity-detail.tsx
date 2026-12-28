import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { activityQuery, type Operation } from "@/components/operations/api"
import { OperationPanel } from "@/components/operations/operation-panel"
import { canOperateRelease, hasWorkspaceRole } from "@/config/navigation"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { sessionQuery } from "../auth/api"
import { deploymentQuery } from "../deployments/api"
import { workspaceQuery } from "../workspaces/api"
import { WorkspaceActions } from "../workspaces/workspace-actions"

function WorkspaceLinks({ op }: { op: Operation }) {
  const query = useDashboardQuery(workspaceQuery(op.project))
  const workspace = query.data?.items.find((w) => w.id === op.workspace_id)
  if (!workspace) return null
  return (
    <>
      <Button size="sm" variant="outline" asChild>
        <Link to={"/workspaces?" + new URLSearchParams({ project: op.project, workspace: workspace.id })}>
          View workspace
        </Link>
      </Button>
      {op.status === "Failed" && (
        <Button size="sm" variant="outline" asChild>
          <Link to={"/projects/" + op.project + "/resources?section=events"}>View events</Link>
        </Button>
      )}
      {op.status === "Failed" && workspace.state === "Stopped" && workspace.version && (
        <Button size="sm" variant="outline" asChild>
          <Link to={"/projects/" + op.project + "/workspaces?create=workspace&edit=" + workspace.id}>
            Edit settings
          </Link>
        </Button>
      )}
      {workspace.state === "Running" && (
        <WorkspaceActions compact workspace={workspace} project={op.project} />
      )}
    </>
  )
}

function DeploymentLinks({ op }: { op: Operation }) {
  const user = useQuery(sessionQuery).data?.user
  const query = useDashboardQuery(deploymentQuery(op.project))
  const row = query.data?.find(
    (r) => r.service === op.service && r.environment === op.environment && r.project === op.project,
  )
  if (!row) return null
  const url = "/deployments?" + new URLSearchParams({ project: op.project, release: row.application })
  return (
    <>
      <Button size="sm" variant="outline" asChild>
        <Link to={url}>{op.action === "promote" ? "View production" : "View deployment"}</Link>
      </Button>
      {op.status === "Failed" && (
        <>
          {canOperateRelease(user, row.project, row.environment) && (
            <Button size="sm" variant="outline" asChild>
              <Link to={url + "&tab=logs"}>View logs</Link>
            </Button>
          )}
          <Button size="sm" variant="outline" asChild>
            <Link to={url + "&tab=events"}>View events</Link>
          </Button>
        </>
      )}
    </>
  )
}

function ResourceLinks({ op }: { op: Operation }) {
  const user = useQuery(sessionQuery).data?.user
  if (op.kind === "registry")
    return (
      <Link className="underline" to="/registries">
        Manage registries
      </Link>
    )
  if (op.kind === "pipeline" && op.action === "delete")
    return (
      <Button asChild variant="outline" size="sm">
        <Link to={"/projects/" + op.project + "/pipelines?env=" + op.environment}>View pipelines</Link>
      </Button>
    )
  if (op.kind === "pipeline" && op.service)
    return (
      <Button asChild variant="outline" size="sm">
        <Link
          to={
            "/projects/" +
            op.project +
            "/pipelines?" +
            new URLSearchParams({
              dag: op.service,
              ...(op.environment === "prod" ? { env: "prod" } : {}),
              ...(op.run_id ? { run: op.run_id } : {}),
            })
          }
        >
          {op.run_id ? "View pipeline run" : "View pipeline"}
        </Link>
      </Button>
    )
  if (op.kind === "workspace") {
    return op.own && op.workspace_id && hasWorkspaceRole(user, op.project) ? <WorkspaceLinks op={op} /> : null
  }
  if (op.kind === "service") return <DeploymentLinks op={op} />
  if (op.kind === "delete") return null
  return (
    <Button size="sm" variant="outline" asChild>
      <Link to={"/projects/" + encodeURIComponent(op.project)}>View project</Link>
    </Button>
  )
}

type Props = {
  scope?: string
  id: string
  selected?: Operation
  admin: boolean
  projects?: { id: string }[]
  now: number
}

function historyUrl(op: Operation) {
  const resource =
    op.kind === "service"
      ? "deployment"
      : op.kind === "pipeline" || op.kind === "workspace" || op.kind === "registry"
        ? op.kind
        : "project"
  const params = new URLSearchParams({ resource })
  if (op.project) params.set("project", op.project)
  if (resource === "deployment" && op.service) params.set("service", op.service)
  if (resource === "pipeline" && op.service) params.set("q", op.service)
  if (resource === "workspace" && op.workspace) params.set("q", op.workspace)
  if ((resource === "pipeline" || resource === "deployment") && op.environment)
    params.set("environment", op.environment)
  return "/activity?" + params
}

export function ActivityDetail({ scope, id, selected, admin, projects, now }: Props) {
  // A deep link or refresh can leave the selection outside the current page.
  const lookup = useDashboardQuery({
    ...activityQuery(
      "operation=" + encodeURIComponent(id) + (scope ? "&project=" + encodeURIComponent(scope) : ""),
    ),
    enabled: !selected,
  })
  const op = selected ?? lookup.data?.items.find((row) => row.id === id)
  if (!op || (scope && op.project !== scope))
    return (
      <>
        <QueryFeedback query={lookup} />
        {lookup.data && <EmptyState message="Activity unavailable or access removed." />}
      </>
    )
  return (
    <OperationPanel
      summary={op}
      admin={admin}
      now={selected ? now : lookup.dataUpdatedAt}
      actions={
        <>
          {(op.kind === "registry" || projects?.some((p) => p.id === op.project)) && (
            <ResourceLinks key={id} op={op} />
          )}
          <Button variant="outline" size="sm" asChild>
            <Link to={historyUrl(op)}>Related activity</Link>
          </Button>
        </>
      }
    />
  )
}
