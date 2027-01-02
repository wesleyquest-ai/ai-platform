import { formatDateTime } from "@/lib/datetime"
import { StatusBadge } from "@/components/common/status-badge"
import { ChevronRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/operations/copy-button"
import { AuditChanges, type AuditEvent } from "./audit-changes"
import { pipelineTitles } from "@/components/operations/labels"
import { row } from "@/components/common/management-layout"

function AuditOutcome({ state }: { state: unknown }) {
  if (typeof state !== "string") return null
  const status =
    state === "done" || state === "verified"
      ? "Succeeded"
      : state === "failed"
        ? "Failed"
        : state === "unconfirmed"
          ? "Unconfirmed"
          : null
  return status ? (
    <span className="block normal-case">
      <StatusBadge status={status} />
    </span>
  ) : null
}

export function AuditEvents({
  items,
  users,
  expanded,
  eventId,
  update,
}: {
  items: AuditEvent[]
  users: Record<string, string>
  expanded: string
  eventId: string
  update: (key: string, value: string) => void
}) {
  return (
    <div className="divide-y">
      {items.map((event) => (
        <details key={event.id} open={expanded === event.id} className="group">
          <summary
            onClick={(e) => {
              e.preventDefault()
              update("expanded", expanded === event.id ? (eventId ? "closed" : "") : event.id)
            }}
            className="cursor-pointer list-none rounded-md px-2 py-3 hover:bg-muted/50 group-open:bg-muted/50"
          >
            <span className="grid items-center gap-2 @3xl/main:grid-cols-[1fr_1.3fr_1fr_12rem]">
              <strong
                className={
                  "capitalize " +
                  (event.action === "delete"
                    ? "text-destructive"
                    : event.action === "create"
                      ? "text-success"
                      : "")
                }
              >
                {event.category === "pipeline"
                  ? (pipelineTitles[event.action] ?? event.action)
                  : event.category + " · " + event.action}
                <AuditOutcome state={event.changes.state} />
              </strong>
              <span className="min-w-0">
                {event.category === "membership" ? (users[event.target] ?? event.target) : event.target}
                {typeof event.changes.environment === "string" && (
                  <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs uppercase">
                    {event.changes.environment}
                  </span>
                )}
                {event.project && event.target !== event.project && (
                  <span className="block text-xs text-muted-foreground">{event.project}</span>
                )}
              </span>
              <span>
                <span className="text-muted-foreground @3xl/main:hidden">By </span>
                {event.username}
              </span>
              <span className="flex items-center gap-2 text-xs text-muted-foreground">
                <time dateTime={event.occurred_at}>{formatDateTime(event.occurred_at)}</time>
                <ChevronRight aria-hidden className="ml-auto size-4 shrink-0 group-open:rotate-90" />
              </span>
            </span>
          </summary>
          <div className="space-y-3 p-3">
            <div className={row}>
              <p className="mr-auto text-xs text-muted-foreground">Actor · {event.actor}</p>
              <Button variant="ghost" size="sm" onClick={() => update("actor", event.actor)}>
                Filter by user
              </Button>
              {event.project && (
                <Button variant="ghost" size="sm" onClick={() => update("project", event.project!)}>
                  Filter by project
                </Button>
              )}
              <CopyButton
                text={window.location.origin + "/audit?event=" + encodeURIComponent(event.id)}
                label="Copy event link"
              />
            </div>
            <AuditChanges event={event} users={users} />
          </div>
        </details>
      ))}
    </div>
  )
}
