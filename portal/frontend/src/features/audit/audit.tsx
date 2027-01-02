import { useSearchTerm } from "@/hooks/use-search-term"
import { useListFilters } from "@/hooks/use-list-filters"
import { AuditEvents } from "./audit-events"
import { useState } from "react"
import { Input } from "@/components/ui/input"
import { PageToolbar } from "@/components/common/page-toolbar"
import { useMutation } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { type AuditEvent } from "./audit-changes"
import { EmptyState, QueryFeedback, LoadingState } from "@/components/common/feedback"
import { Choice, SearchField, ClearFilters, environments } from "@/components/common/filters"
import { Pagination } from "@/components/common/pagination"
import { apiQuery, downloadCsv } from "@/lib/api"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { Heading, panel } from "@/components/common/management-layout"

const categories = ["group", "membership", "project", "workspace", "pipeline", "deployment", "registry"]
export function Audit() {
  const { params, q, term, searching, update, page, reset } = useListFilters()
  const size = ["10", "25", "50"].includes(params.get("size") ?? "") ? Number(params.get("size")) : 25
  const offset = (page - 1) * size
  const days = params.get("days") ?? ""
  const actor = params.get("actor") ?? ""
  const subject = params.get("subject") ?? ""
  const category = subject ? "membership" : (params.get("category") ?? "")
  const project = params.get("project") ?? ""
  const env = subject ? "" : (params.get("env") ?? "")
  const eventId = params.get("event") ?? ""
  const expanded = params.get("expanded") ?? eventId
  const filterCount = [!subject && category, project, env].filter(Boolean).length
  const [advanced, setAdvanced] = useState(filterCount > 0)
  const from = params.get("from") ?? ""
  const until = params.get("until") ?? ""
  const { term: projectTerm, searching: searchingProject } = useSearchTerm(project)
  const filters = new URLSearchParams({
    q: term,
    page: String(page),
    size: String(size),
    days,
    category,
    actor,
    subject,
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
  const invalidRange = days === "custom" && !!from && !!until && from > until
  const pending = searching || searchingProject || invalidRange
  const query = useDashboardQuery({
    ...apiQuery<{
      items: AuditEvent[]
      more: boolean
      has_group_history?: boolean
      users?: Record<string, string>
    }>("/admin/audit?" + filters),
    enabled: !pending,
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
      <Heading title="Audit logs" updated={query.dataUpdatedAt} />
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
            Actor · {query.data?.users?.[actor] ?? query.data?.items[0]?.username ?? actor}
          </span>
        )}
        {subject && (
          <span className="max-w-full break-all rounded-lg bg-muted px-3 py-2 text-sm">
            Permission history · {query.data?.users?.[subject] ?? subject}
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
              aria-invalid={invalidRange}
              value={from}
              max={until || undefined}
              onChange={(e) => update("from", e.target.value)}
            />
          </label>
          <label className="text-sm">
            Through
            <Input
              type="date"
              aria-invalid={invalidRange}
              value={until}
              min={from || undefined}
              onChange={(e) => update("until", e.target.value)}
            />
          </label>
        </PageToolbar>
      )}
      {advanced && (
        <PageToolbar>
          {!subject && (
            <Choice
              label="Event type"
              value={category}
              options={[
                ["", "All types"],
                ...categories
                  .filter((v) => v !== "group" || category === "group" || query.data?.has_group_history)
                  .map((v) => [v, v[0].toUpperCase() + v.slice(1)] as const),
              ]}
              onChange={(v) => update("category", v)}
            />
          )}
          <SearchField
            label="Filter project ID"
            placeholder="Exact project ID"
            value={project}
            maxLength={100}
            onChange={(v) => update("project", v)}
          />
          {!subject && (
            <Choice
              label="Environment"
              value={env}
              options={[["", "All environments"], ...environments]}
              onChange={(v) => update("env", v)}
            />
          )}
        </PageToolbar>
      )}
      {download.error && (
        <p role="alert" className="text-destructive">
          {download.error.message}
        </p>
      )}
      {invalidRange ? (
        <p role="alert" className="text-sm text-destructive">
          Through must be on or after From.
        </p>
      ) : pending ? (
        <LoadingState list />
      ) : (
        <QueryFeedback query={query} />
      )}
      {!pending && query.data && (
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
                {(page > 1 || query.data.more || query.data.items.length > 10 || size !== 25) && (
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
                )}
              </div>
              {(page > 1 || query.data.more) && (
                <div className="flex items-center gap-3 tabular-nums">{controls}</div>
              )}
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
          <AuditEvents
            items={query.data.items}
            users={query.data.users ?? {}}
            expanded={expanded}
            eventId={eventId}
            update={update}
          />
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
