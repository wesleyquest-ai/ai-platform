import { ChevronRight } from "lucide-react"
import { useMutation } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { CopyButton } from "@/components/operations/copy-button"
import { AuditChanges, type AuditEvent } from "./audit-changes"
import { pipelineTitles } from "@/components/operations/labels"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Choice, SearchField, ClearFilters, environments } from "@/components/common/filters"
import { Pagination } from "@/components/common/pagination"
import { apiQuery, downloadCsv } from "@/lib/api"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { Heading, panel, row, useAdminFilters, useSearchTerm } from "./common"

const categories = ["group", "membership", "project", "workspace", "pipeline", "deployment", "registry"]
export function Audit() {
  const { params, q, update, page, go, reset } = useAdminFilters()
  const days = params.get("days") ?? ""
  const actor = params.get("actor") ?? ""
  const category = params.get("category") ?? ""
  const project = params.get("project") ?? ""
  const env = params.get("env") ?? ""
  const eventId = params.get("event") ?? ""
  const expanded = params.get("expanded") ?? eventId
  const term = useSearchTerm(q)
  const projectTerm = useSearchTerm(project)
  const filters = new URLSearchParams({
    q: term,
    page: String(page),
    days,
    category,
    actor,
    project: projectTerm,
    env,
    event: eventId,
  })
  const download = useMutation({
    mutationFn: () => downloadCsv("/admin/audit?" + filters + "&export=true"),
    retry: false,
  })
  const pending = term !== q.trim() || projectTerm !== project.trim()
  const query = useDashboardQuery({
    ...apiQuery<{ items: AuditEvent[]; more: boolean; users?: Record<string, string> }>(
      "/admin/audit?" + filters,
    ),
    refetchInterval: page === 1 ? dashboardRefreshMs : false,
  })
  return (
    <>
      <Heading title="Audit logs" />
      <div className={row}>
        <SearchField
          label="Search audit logs"
          placeholder="User, action, project or target"
          value={q}
          maxLength={100}
          onChange={(v) => update("q", v)}
        />
        <Choice
          label="Event type"
          value={category}
          options={[
            ["", "All types"],
            ...categories.map((v) => [v, v[0].toUpperCase() + v.slice(1)] as const),
          ]}
          onChange={(v) => update("category", v)}
        />
        <Choice
          label="Time range"
          value={days}
          options={[
            ["", "All time"],
            ["1", "Last 24 hours"],
            ["7", "Last 7 days"],
            ["30", "Last 30 days"],
            ["90", "Last 90 days"],
          ]}
          onChange={(v) => update("days", v)}
        />
        <SearchField
          label="Filter project ID"
          placeholder="Exact project ID"
          value={project}
          maxLength={100}
          onChange={(v) => update("project", v)}
        />
        <Choice
          label="Environment"
          value={env}
          options={[["", "All environments"], ...environments]}
          onChange={(v) => update("env", v)}
        />
        <Button
          variant="outline"
          disabled={pending || download.isPending || !query.data?.items.length}
          onClick={() => download.mutate()}
        >
          {download.isPending ? "Exporting…" : "Export CSV"}
        </Button>
        {eventId && <span className="text-xs text-muted-foreground">Single event</span>}
        {actor && (
          <span className="max-w-full break-all rounded-lg bg-muted px-3 py-2 text-sm">
            Actor · {query.data?.items[0]?.username ?? actor}
          </span>
        )}
        {(q || days || category || actor || project || env || eventId) && (
          <ClearFilters clear={() => reset()} />
        )}
      </div>
      {download.error && (
        <p role="alert" className="text-destructive">
          {download.error.message}
        </p>
      )}
      <QueryFeedback query={query} />
      {query.data && (
        <section className={panel}>
          {!query.data.items.length && <EmptyState message="No matching events." />}
          <div className="divide-y">
            {query.data.items.map((event) => (
              <details key={event.id} open={expanded === event.id} className="group">
                <summary
                  onClick={(e) => {
                    e.preventDefault()
                    update("expanded", expanded === event.id ? (eventId ? "closed" : "") : event.id)
                  }}
                  className="cursor-pointer list-none rounded-md px-2 py-3 hover:bg-muted/50 group-open:bg-muted/50"
                >
                  <span className="grid items-center gap-2 @3xl/main:grid-cols-[1fr_1.3fr_1fr_auto]">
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
                    </strong>
                    <span className="min-w-0">
                      {event.category === "membership"
                        ? (query.data?.users?.[event.target] ?? event.target)
                        : event.target}
                      {typeof event.changes.environment === "string" && (
                        <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-xs uppercase">
                          {event.changes.environment}
                        </span>
                      )}
                      {event.project && event.target !== event.project && (
                        <span className="block text-xs text-muted-foreground">{event.project}</span>
                      )}
                    </span>
                    <span>{event.username}</span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <time dateTime={event.occurred_at}>{new Date(event.occurred_at).toLocaleString()}</time>
                      <ChevronRight aria-hidden className="ml-auto size-4 shrink-0 group-open:rotate-90" />
                    </span>
                  </span>
                </summary>
                <div className="space-y-3 p-3">
                  <div className={row}>
                    <p className="mr-auto text-xs text-muted-foreground">Actor · {event.actor}</p>
                    <CopyButton
                      text={window.location.origin + "/audit?event=" + encodeURIComponent(event.id)}
                      label="Copy event link"
                    />
                  </div>
                  <AuditChanges event={event} users={query.data?.users ?? {}} />
                </div>
              </details>
            ))}
          </div>
          {(page > 1 || query.data.more) && (
            <div className={row}>
              <Pagination page={page} more={query.data.more} go={go} />
            </div>
          )}
        </section>
      )}
    </>
  )
}
