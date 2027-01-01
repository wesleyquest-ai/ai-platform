import { formatDateTime } from "@/lib/datetime"
import { LoadingState } from "@/components/common/feedback"
import { ReleaseHistory } from "./release-history"
import { Button } from "@/components/ui/button"
import { Link } from "react-router"
import { apiQuery } from "@/lib/api"
import { SettingChanges } from "@/components/operations/setting-changes"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { StatusBadge } from "@/components/common/status-badge"
import { elapsed, type Operation } from "@/components/operations/api"
import { deploymentKey, type Release } from "./api"

type Change = Pick<Operation, "id" | "action" | "status" | "started_at" | "updated_at"> & {
  failure?: string
  revision?: string
  target: Record<string, string | number>
}
type Rollback = { revision: string; previous: string; when: string; review: () => void }
export function DeploymentChanges({
  row,
  logs,
  show,
  rollbacks = [],
}: {
  row: Release
  logs: boolean
  show: (tab: string) => void
  rollbacks?: Rollback[]
}) {
  const { project, service, environment } = row
  const params = new URLSearchParams({ project, service, environment })
  const query = useDashboardQuery({
    ...apiQuery<{ items: Change[] }>("/service-operations/history?" + params, [
      ...deploymentKey,
      "history",
      project,
      service,
      environment,
    ]),
    retry: false,
  })
  if (query.isPending && !row.history.length) return <LoadingState />
  const operations = query.data?.items ?? []
  const revisions = new Set(operations.map((op) => op.revision).filter(Boolean))
  const older = rollbacks.filter((r) => !revisions.has(r.revision))
  return (
    <>
      {query.isError && <p role="status">Portal history unavailable.</p>}
      <ReleaseHistory
        history={row.history}
        changes={operations.map((op) => ({
          ...op,
          content: (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  className="font-medium capitalize text-primary underline"
                  to={"/activity?resource=deployment&operation=" + op.id}
                >
                  {op.action}
                </Link>
                <StatusBadge status={op.status} />
                {op.revision && !row.history.some((h) => h.revision === op.revision) && (
                  <code title={op.revision}>{op.revision.slice(0, 8)}</code>
                )}
                <span className="ml-auto text-muted-foreground">
                  {formatDateTime(op.started_at)}
                  {op.status !== "Running" && " · " + elapsed(op.started_at, op.updated_at)}
                </span>
              </div>
              {op.target.version && (
                <div className="space-y-1 break-words">
                  <strong>{op.target.version}</strong>
                  {op.target.model_name && (
                    <p>
                      Model · {op.target.model_name} · {op.target.model_version}
                    </p>
                  )}
                  {op.target.release_notes && (
                    <p className="whitespace-pre-wrap">{op.target.release_notes}</p>
                  )}
                </div>
              )}
              <SettingChanges target={op.target} />
              {op.failure && <p className="text-destructive">{op.failure}</p>}
              {op.status === "Failed" && (
                <div className="flex gap-3">
                  {logs && (
                    <button className="underline" onClick={() => show("Logs")}>
                      View logs
                    </button>
                  )}
                  <button className="underline" onClick={() => show("Events")}>
                    View events
                  </button>
                </div>
              )}
              {rollbacks
                .filter((r) => r.revision === op.revision)
                .map((r) => (
                  <Button key={r.revision} size="sm" variant="outline" onClick={r.review}>
                    Review rollback · {r.previous.slice(7, 19)}
                  </Button>
                ))}
            </>
          ),
        }))}
      />
      {!!older.length && (
        <details>
          <summary className="cursor-pointer">Other rollback targets</summary>
          {older.map((r) => (
            <div key={r.revision} className="flex flex-wrap items-center gap-2 py-1 text-xs">
              {formatDateTime(r.when)}
              <Button size="sm" variant="outline" onClick={r.review}>
                Review rollback · {r.previous.slice(7, 19)}
              </Button>
            </div>
          ))}
        </details>
      )}
    </>
  )
}
