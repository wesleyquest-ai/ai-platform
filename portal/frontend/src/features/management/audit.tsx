import { StatusBadge } from "@/components/common/status-badge"
import { useState } from "react"
import { Input } from "@/components/ui/input"
import { PageToolbar } from "@/components/common/page-toolbar"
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
export function Audit() {
  const { params, q, update, page, reset } = useAdminFilters()
  const size = ["10", "25", "50"].includes(params.get("size") ?? "") ? Number(params.get("size")) : 25
  const offset = (page - 1) * size
  const days = params.get("days") ?? ""
  const actor = params.get("actor") ?? ""
  const category = params.get("category") ?? ""
  const project = params.get("project") ?? ""
  const env = params.get("env") ?? ""
  const eventId = params.get("event") ?? ""
  const expanded = params.get("expanded") ?? eventId
  const filterCount = [category, project, env].filter(Boolean).length
  const [advanced, setAdvanced] = useState(!!(project || category || env))
  const from = params.get("from") ?? ""
  const until = params.get("until") ?? ""
  const term = useSearchTerm(q)
  const projectTerm = useSearchTerm(project)
  const filters = new URLSearchParams({
    q: term,
    page: String(page),
    size: String(size),
    days,
    category,
    actor,
    project: projectTerm,
    env,
    event: eventId,
  })
  for (const key of ["boundary", "boundary_id", "direction"]) {
    const value = params.get(key)
    if (value && page > 1) filters.set(key, value)
  }
  if (days === "custom") {
    filters.delete("days")
    for (const [key, date] of [
      ["start", from],
      ["end", until],
    ]) {
      const value = new Date(date + "T00:00:00")
      if (!Number.isFinite(value.getTime())) continue
      if (key === "end") value.setDate(value.getDate() + 1)
      filters.set(key, value.toISOString())
    }
  }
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
  function navigate(target: number) {
    const next = new URLSearchParams(params)
    for (const key of ["expanded", "boundary", "boundary_id", "direction", "page"]) next.delete(key)
    if (target > 1) {
      next.set("page", String(target))
      const older = target > page
      const edge = query.data?.items.at(older ? -1 : 0)
      if (edge) {
        next.set("boundary", edge.occurred_at)
        next.set("boundary_id", edge.id)
        next.set("direction", older ? "older" : "newer")
      }
    }
    reset(Object.fromEntries(next))
    window.scrollTo(0, 0)
  }
  const controls = <Pagination page={page} more={!!query.data?.more && page < 100000} go={navigate} />
  return (
    <>
      <Heading title="Audit logs" />
      <PageToolbar>
        <SearchField
          label="Search audit logs"
          placeholder="User, action, project or target"
          value={q}
          maxLength={100}
          onChange={(v) => update("q", v)}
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
            ["custom", "Custom dates"],
          ]}
          onChange={(v) => update("days", v)}
        />
        <Button variant="outline" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
          Filters
          {filterCount ? " · " + filterCount : ""}
        </Button>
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
      </PageToolbar>
      {days === "custom" && (
        <PageToolbar>
          <label className="text-sm">
            From
            <Input
              type="date"
              value={from}
              max={until || undefined}
              onChange={(e) => update("from", e.target.value)}
            />
          </label>
          <label className="text-sm">
            Through
            <Input
              type="date"
              value={until}
              min={from || undefined}
              onChange={(e) => update("until", e.target.value)}
            />
          </label>
        </PageToolbar>
      )}
      {advanced && (
        <PageToolbar>
          <Choice
            label="Event type"
            value={category}
            options={[
              ["", "All types"],
              ...categories.map((v) => [v, v[0].toUpperCase() + v.slice(1)] as const),
            ]}
            onChange={(v) => update("category", v)}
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
        </PageToolbar>
      )}
      {download.error && (
        <p role="alert" className="text-destructive">
          {download.error.message}
        </p>
      )}
      <QueryFeedback query={query} />
      {query.data && (
        <section className={panel}>
          {!eventId && (
            <nav
              aria-label="Audit pagination"
              className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span role="status" className="font-medium tabular-nums">
                  {query.data.items.length
                    ? offset + 1 + "–" + (offset + query.data.items.length) + " events"
                    : "0 events"}
                </span>
                <Choice
                  label="Events per page"
                  value={String(size)}
                  options={[
                    ["10", "10 per page"],
                    ["25", "25 per page"],
                    ["50", "50 per page"],
                  ]}
                  onChange={(v) => update("size", v)}
                />
              </div>
              <div className="flex items-center gap-3 tabular-nums">{controls}</div>
            </nav>
          )}
          {!!query.data.items.length && (
            <div
              aria-hidden
              className="hidden gap-2 px-2 text-xs font-medium text-muted-foreground @3xl/main:grid @3xl/main:grid-cols-[1fr_1.3fr_1fr_12rem]"
            >
              <span>Action</span>
              <span>Target / project</span>
              <span>Actor</span>
              <span>Time</span>
            </div>
          )}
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
                    <span>
                      <span className="text-muted-foreground @3xl/main:hidden">By </span>
                      {event.username}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <time dateTime={event.occurred_at}>{new Date(event.occurred_at).toLocaleString()}</time>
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
                  <AuditChanges event={event} users={query.data?.users ?? {}} />
                </div>
              </details>
            ))}
          </div>
          {!eventId && (page > 1 || query.data.more) && query.data.items.length >= 10 && (
            <nav
              aria-label="Audit pagination footer"
              className="flex items-center justify-end gap-3 border-t pt-3 tabular-nums"
            >
              {controls}
            </nav>
          )}
        </section>
      )}
    </>
  )
}
