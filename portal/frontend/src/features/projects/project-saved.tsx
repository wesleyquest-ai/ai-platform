import { activityKey } from "@/components/operations/api"
import { projectsQuery, projectQuery } from "./api"
import { productionQuery } from "./production"
import { ProjectState } from "./project-state"
import { Link } from "react-router"
import { useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { optionsQuery } from "./management-api"
import type { Change, submit } from "./project-change"
export function ProjectSaved({
  result,
  change,
  close,
}: {
  result: Awaited<ReturnType<typeof submit>>
  change: Change
  close: () => void
}) {
  const client = useQueryClient()
  const action = change.action === "create" ? "create" : "update"
  return (
    <div role="status" className="space-y-3">
      <p>Saved to GitOps. Checking the catalog and Kubernetes quota.</p>
      <ProjectState id={change.id} expected={change.project} operation={action} />
      {action === "create" && <p>When the project is active, open Members to assign roles.</p>}
      {result.operation_id && (
        <Link
          className="mr-4 text-primary underline"
          to={"/activity?resource=project&operation=" + result.operation_id}
        >
          View operation
        </Link>
      )}
      <a className="mr-4 text-primary underline" href={result.url} target="_blank" rel="noreferrer">
        View commit {result.commit.slice(0, 8)}
      </a>
      <Button
        variant="outline"
        onClick={() => {
          void client.invalidateQueries({ queryKey: optionsQuery.queryKey })
          void client.invalidateQueries({ queryKey: activityKey })
          void client.invalidateQueries(projectsQuery)
          void client.invalidateQueries(projectQuery(change.id))
          void client.invalidateQueries(productionQuery(change.id))
          close()
        }}
      >
        Close
      </Button>
    </div>
  )
}
