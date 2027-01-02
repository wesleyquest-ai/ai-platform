import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { Link } from "react-router"
import { Terminal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { canReadContainerLogs, PodIssue, storageIssue } from "@/components/common/pod-issue"
import { attention, failed, type DeploymentDetailData as Detail } from "./api"
import { ReleaseStatus } from "./release-status"

type Pod = NonNullable<Detail["rollout"]>["pods"][number]

export function problemPod(live: Detail["rollout"]) {
  const pods = live?.pods ?? []
  const blocked = pods.filter(
    (p) =>
      !p.is_ready && p.reason && !["ContainerCreating", "PodInitializing", "Completed"].includes(p.reason),
  )
  const issue = blocked.find((p) => p.reason === "CrashLoopBackOff" || p.reason === "OOMKilled") ?? blocked[0]
  if (issue) return issue
  const unready = pods.find(
    (p) =>
      !p.is_ready &&
      p.phase === "Running" &&
      live?.events.some(
        (e) => e.type === "Warning" && e.object === "Pod/" + p.name && e.hint === "Readiness check failed",
      ),
  )
  return unready && { ...unready, reason: "ReadinessFailed" }
}

export function DeploymentDiagnosis({
  row,
  issue,
  previous,
  viewLogs,
  viewEvents,
  viewMetrics,
  reviewSync,
  openSettings,
}: {
  row: Detail
  issue?: Pod
  previous: boolean
  viewLogs?: () => void
  viewEvents: () => void
  viewMetrics: () => void
  reviewSync?: () => void
  openSettings?: () => void
}) {
  const admin = useQuery(sessionQuery).data?.user?.admin
  const live = row.rollout
  const condition = row.conditions[0] || live?.issues[0]
  if (!attention(row) && !issue && !condition) return <ReleaseStatus row={row} />
  const warning = live?.events.find(
    (e) => e.type === "Warning" && e.hint && (!issue || e.object === "Pod/" + issue.name),
  )
  const hint = failed(row)
    ? "Check sync events and the GitOps revision before retrying."
    : row.sync === "OutOfSync"
      ? "The live service differs from GitOps. Check sync events."
      : "Review recent events and pod readiness."
  const storage = storageIssue(issue?.reason)
  const resources = "/projects/" + row.project + "/resources?env=" + row.environment
  return (
    <section
      aria-label="Deployment diagnosis"
      className="space-y-3 rounded-lg border border-destructive/25 bg-destructive-subtle/50 p-4"
    >
      <ReleaseStatus row={row} />
      {issue ? (
        <div className="space-y-1">
          <p className="break-all font-medium">
            {issue.name}
            {issue.restarts > 0 && " · Restarts " + issue.restarts}
          </p>
          {issue.reason === "ReadinessFailed" ? (
            <p>
              {row.environment === "prod"
                ? "Check the HTTP path and container port. The readiness endpoint must respond without authentication."
                : "Check that the server listens on 0.0.0.0 at the configured container port."}
            </p>
          ) : (
            <PodIssue reason={issue.reason} canViewLogs={!!viewLogs} />
          )}
        </div>
      ) : (
        <p>{condition || warning?.hint || hint}</p>
      )}
      {issue && (warning?.hint || condition) && (
        <p className="text-sm text-muted-foreground">{warning?.hint || condition}</p>
      )}
      {!issue && condition && <p className="text-sm text-muted-foreground">{warning?.hint || hint}</p>}
      <div className="flex flex-wrap gap-2">
        {reviewSync && failed(row) && (
          <Button size="sm" variant="outline" onClick={reviewSync}>
            Review deployment
          </Button>
        )}
        {openSettings &&
          (issue?.reason === "OOMKilled" ||
            (issue?.reason === "ReadinessFailed" && row.environment === "prod")) && (
            <Button size="sm" variant="outline" onClick={openSettings}>
              Review settings
            </Button>
          )}
        {admin && issue?.reason === "Unschedulable" && (
          <Button size="sm" variant="outline" asChild>
            <Link to="/infrastructure/nodes">Node capacity</Link>
          </Button>
        )}
        {admin && ["ImagePullBackOff", "ErrImagePull", "InvalidImageName"].includes(issue?.reason ?? "") && (
          <Button size="sm" variant="outline" asChild>
            <Link to="/registries">Check registries</Link>
          </Button>
        )}
        {storage && (
          <Button size="sm" variant="outline" asChild>
            <Link to={resources + "&section=storage"}>Check storage</Link>
          </Button>
        )}
        {issue?.reason === "Unschedulable" && (
          <Button size="sm" variant="outline" asChild>
            <Link to={resources}>Project resources</Link>
          </Button>
        )}
        {issue?.reason === "OOMKilled" && (
          <Button size="sm" variant="outline" onClick={viewMetrics}>
            Memory usage
          </Button>
        )}
        {viewLogs && canReadContainerLogs(issue?.reason) && (
          <Button size="sm" variant="outline" onClick={viewLogs}>
            <Terminal />
            {previous ? "Previous logs" : "View logs"}
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={viewEvents}>
          View events
        </Button>
      </div>
    </section>
  )
}
