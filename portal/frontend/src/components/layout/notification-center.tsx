import { useQuery } from "@tanstack/react-query"
import { deploymentSummaryQuery } from "@/features/deployments/api"
import { RelativeTime } from "@/components/common/refresh"
import { Bell } from "lucide-react"
import { Popover } from "radix-ui"
import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import type { Operation } from "@/components/operations/api"
import { operationStatus, operationLabels } from "@/components/operations/labels"
import { usePreference } from "@/hooks/use-preference"

function failedResource(op: Operation) {
  if (op.status !== "Failed") return
  if (op.kind === "registry") return "/registries"
  if (!op.project) return
  const base = "/projects/" + encodeURIComponent(op.project)
  const env = op.environment === "prod" ? "prod" : "dev"
  if (op.kind === "pipeline" && op.service)
    return (
      base +
      "/pipelines?" +
      new URLSearchParams({ env, dag: op.service, ...(op.run_id ? { run: op.run_id } : {}) })
    )
  if (op.kind === "service") return base + "/deployments?" + new URLSearchParams({ env, q: op.service ?? "" })
  if (op.kind === "workspace" && op.workspace_id)
    return "/workspaces?" + new URLSearchParams({ project: op.project, workspace: op.workspace_id })
  if (op.kind === "workspace") return base + "/workspaces?" + new URLSearchParams({ q: op.workspace ?? "" })
  if (op.kind !== "create") return base
}

export function NotificationCenter({ recent = [], error }: { error: boolean; recent?: Operation[] }) {
  const [saved, write] = usePreference("read-notifications")
  const read = new Set(saved.split(","))
  const count = recent.filter((op) => !read.has(op.id)).length
  function mark(...ids: string[]) {
    write([...new Set([...ids, ...read])].slice(0, 60).join(","))
  }
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={"Notifications, " + count + " unread"}
          className="relative size-8 text-muted-foreground"
        >
          <Bell />
          {count > 0 && <span className="absolute right-1 top-1 size-2 rounded-full bg-primary" />}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          collisionPadding={10}
          sideOffset={8}
          aria-label="Notifications"
          className="z-50 w-80 max-w-[92vw] rounded-xl border bg-popover text-sm text-popover-foreground shadow-lg"
        >
          <div className="flex items-center justify-between border-b p-2">
            <strong className="pl-1">Notifications</strong>
            <Button
              size="sm"
              variant="ghost"
              disabled={!count}
              onClick={() => mark(...recent.map((o) => o.id))}
            >
              Mark all read
            </Button>
          </div>
          <div className="max-h-[55vh] divide-y overflow-y-auto">
            {error && (
              <p role="alert" className="p-3 text-destructive">
                Could not refresh notifications.
              </p>
            )}
            {!error && !recent.length && (
              <p className="p-4 text-muted-foreground">No results in the last hour</p>
            )}
            {recent.map((op) => {
              const { title, target } = operationLabels(op)
              const destination = failedResource(op)
              return (
                <div key={op.id}>
                  <Popover.Close asChild>
                    <Link
                      onClick={() => mark(op.id)}
                      to={"/activity?operation=" + encodeURIComponent(op.id)}
                      className="block break-words p-3 hover:bg-muted"
                    >
                      <div className="flex items-center gap-2">
                        {!read.has(op.id) && <span className="size-2 rounded-full bg-primary" />}
                        <strong className={op.status === "Failed" ? "text-destructive" : ""}>
                          {operationStatus(op)}
                        </strong>
                        <span className="truncate text-xs text-muted-foreground">
                          {target !== op.project && op.project}
                        </span>
                      </div>
                      {title} · {target}
                      {op.updated_at && (
                        <div>
                          <RelativeTime time={Date.parse(op.updated_at)} />
                        </div>
                      )}
                    </Link>
                  </Popover.Close>
                  {destination && <ResourceLink op={op} fallback={destination} mark={() => mark(op.id)} />}
                </div>
              )
            })}
          </div>
          <Popover.Close asChild>
            <Link to="/activity" className="block border-t p-3 text-primary">
              View all activity
            </Link>
          </Popover.Close>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function ResourceLink({ op, fallback, mark }: { op: Operation; fallback: string; mark: () => void }) {
  const query = useQuery({
    ...deploymentSummaryQuery,
    enabled: op.kind === "service",
    staleTime: 30000,
    retry: false,
  })
  const release =
    op.kind === "service" &&
    query.data?.find(
      (row) => row.project === op.project && row.service === op.service && row.environment === op.environment,
    )
  const destination = release
    ? "/deployments?" + new URLSearchParams({ project: op.project, release: release.application })
    : fallback
  return (
    <Popover.Close asChild>
      <Link
        to={destination}
        onClick={mark}
        className="block px-3 pb-3 text-xs font-medium text-primary hover:underline"
      >
        View resource
      </Link>
    </Popover.Close>
  )
}
