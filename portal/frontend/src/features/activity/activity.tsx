import { formatDateTime } from "@/lib/datetime"
import { FilterOptions } from "@/components/common/filter-options"
import { useSearchTerm } from "@/hooks/use-search-term"
import { PageToolbar } from "@/components/common/page-toolbar"
import { ViewTabs } from "@/components/common/view-tabs"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { Statistics } from "./statistics"
import { pageNumber } from "@/lib/list"
import { StatusFilters } from "@/components/common/status-filters"
import { filterParams } from "@/lib/filter-params"
import { EmptyState, LoadingState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { environments, choices, Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { useQuery } from "@tanstack/react-query"
import { Navigate, useSearchParams } from "react-router"
import { X } from "lucide-react"
import { projectsQuery } from "../projects/api"
import { sessionQuery } from "../auth/api"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { Pagination } from "@/components/common/pagination"
import { Button } from "@/components/ui/button"
import { activityQuery } from "@/components/operations/api"
import { SplitView } from "@/components/common/split-view"
import { useEffect, useState } from "react"
import { ActivityDetail } from "./activity-detail"
import { ActivityList, columns } from "./activity-row"
import { useMediaQuery } from "@/hooks/use-mobile"

export function Activity({ scope }: { scope?: string }) {
  const [updated, setUpdated] = useState(0)
  const session = useQuery(sessionQuery)
  const [params, set] = useSearchParams()
  if (session.isPending) return <LoadingState />
  if (!scope && session.data?.user?.admin) {
    const section = params.get("section") === "statistics" ? "statistics" : "operations"
    return (
      <>
        <PageHeading title="Activity" demo={false} action={<Refresh updated={updated} />} />
        <Tabs
          value={section}
          className="min-w-0 gap-4"
          onValueChange={(v) => {
            const next = new URLSearchParams(params)
            if (v === "statistics") next.set("section", v)
            else next.delete("section")
            set(next)
          }}
        >
          <ViewTabs value={section} label="Activity views">
            <TabsTrigger value="operations">Operations</TabsTrigger>
            <TabsTrigger value="statistics">Statistics</TabsTrigger>
          </ViewTabs>
          <TabsContent className="min-w-0" value="operations">
            <History admin onUpdated={setUpdated} />
          </TabsContent>
          <TabsContent className="min-w-0" value="statistics">
            <Statistics onUpdated={setUpdated} />
          </TabsContent>
        </Tabs>
      </>
    )
  }
  return session.data?.user ? (
    <History scope={scope} admin={session.data.user.admin} />
  ) : (
    <Navigate replace to="/" />
  )
}

const statuses = [
  ["All", "total"],
  ["Running", "running"],
  ["Succeeded", "succeeded"],
  ["Failed", "failed"],
  ["Unconfirmed", "unconfirmed"],
] as const
function History({
  admin,
  scope,
  onUpdated,
}: {
  admin: boolean
  scope?: string
  onUpdated?: (time: number) => void
}) {
  const projects = useDashboardQuery({ ...projectsQuery, refetchInterval: false })
  const [url, setParams] = useSearchParams()
  const id = url.get("operation")
  const inline = useMediaQuery("(min-width: 1100px)")
  const page = pageNumber(url.get("page"))
  const q = (url.get("q") ?? "").slice(0, 100)
  const status = statuses.find(([s]) => s === url.get("status"))?.[0] ?? "All"
  const resource = url.get("resource") ?? ""
  const service = resource === "deployment" ? url.get("service") : null
  const environment = url.get("environment")
  const hours = url.get("hours") ?? ""
  const end = hours === "24" ? url.get("window_end") : null
  const windowEnd = end && Number.isFinite(Date.parse(end)) ? end : null
  const project = scope ?? url.get("project")
  const {term, searching} = useSearchTerm(q)
  const params = new URLSearchParams({ q: term, page: String(page) })
  if (status !== "All") params.set("status", status)
  if (project) params.set("project", project)
  if (resource) params.set("resource", resource)
  if (service) {
    params.set("service", service)
    if (environment) params.set("environment", environment)
  }
  if (resource === "pipeline" && environment) params.set("environment", environment)
  if (windowEnd) params.set("window_end", windowEnd)
  if (hours) params.set("hours", hours)
  const query = useDashboardQuery({...activityQuery(params.toString()),enabled: !searching})
  useEffect(() => onUpdated?.(query.dataUpdatedAt), [onUpdated, query.dataUpdatedAt])
  function change(key: string, value: string) {
    const reset = key === "operation" ? [] : key === "page" ? ["operation"] : ["operation", "page"]
    if (key === "hours") reset.push("window_end")
    if (["project", "resource", "service"].includes(key)) reset.push("service", "environment")
    if (key !== "operation" || !value) reset.push("tab")
    const next = filterParams(url, key, value, reset)
    if (key === "operation") {
      if (value) next.delete("view")
      else next.set("view", "list")
    }
    setParams(next, { replace: key !== "operation" || !!id })
  }
  const first = query.data?.items[0]?.id
  useEffect(() => {
    if (searching || !inline || id || !first || url.get("view") === "list") return
    const next = new URLSearchParams(url)
    next.set("operation", first)
    setParams(next, { replace: true })
  }, [first, id, inline, url, setParams, searching])
  const counts = query.data?.counts
  return (
    <>
      {!scope && !admin && (
        <PageHeading title="Activity" demo={false} action={<Refresh updated={query.dataUpdatedAt} />} />
      )}
      <div className="grid min-w-0 gap-4">
        <StatusFilters
          value={status}
          options={statuses.map(([value, key]) => ({ value, label: value, count: counts?.[key] }))}
          onChange={(value) => change("status", value === "All" ? "" : value)}
        />
        <PageToolbar>
          <SearchField label="Search activities" value={q} maxLength={100} onChange={(v) => change("q", v)} />
          <FilterOptions count={[resource, !scope && project, hours, environment].filter(Boolean).length}>
            <Choice
              label="Resource"
              value={resource}
              onChange={(v) => change("resource", v)}
              options={[
                ["", "All resources"],
                ["project", "Projects"],
                ["workspace", "Workspaces"],
                ["deployment", "Deployments"],
                ["pipeline", "Pipelines"],
                ...(admin && !scope ? [["registry", "Registries"] as const] : []),
              ]}
            />
            {!scope && (
              <Choice
                searchable
                label="Project"
                value={project ?? ""}
                onChange={(v) => change("project", v)}
                options={[
                  ["", "All projects"],
                  ...choices(
                    [
                      ...new Set([
                        ...(projects.data?.items.map((p) => p.id) ?? []),
                        ...(project ? [project] : []),
                      ]),
                    ].sort(),
                  ),
                ]}
              />
            )}
            <Choice
              label="Start time"
              value={windowEnd ? "fixed" : hours}
              onChange={(v) => {
                if (v !== "fixed") change("hours", v)
              }}
              options={[
                ["", "All time"],
                ...(windowEnd ? [["fixed", "24h ending " + formatDateTime(windowEnd)] as const] : []),
                ["24", "Last 24 hours"],
                ["168", "Last 7 days"],
                ["720", "Last 30 days"],
                ["2160", "Last 90 days"],
              ]}
            />
            {resource === "pipeline" && (
              <Choice
                label="Environment"
                options={[["", "All environments"], ...environments]}
                value={environment ?? ""}
                onChange={(value) => change("environment", value)}
              />
            )}
          </FilterOptions>
          {service && (
            <Button variant="secondary" onClick={() => change("service", "")}>
              {service} {environment?.toUpperCase()}
              <X />
            </Button>
          )}
          {(resource || hours || q || (!scope && project) || status !== "All") && (
            <ClearFilters clear={() => setParams({})} />
          )}
        </PageToolbar>
        <SplitView
          name="Operation"
          selected={id}
          initial={45}
          close={() => change("operation", "")}
          detail={
            id &&
            (query.isPending ? (
              <LoadingState />
            ) : (
              <ActivityDetail
                scope={scope}
                id={id}
                admin={admin}
                projects={projects.data?.items}
                now={query.dataUpdatedAt}
                selected={query.data?.items.find((row) => row.id === id)}
              />
            ))
          }
        >
          <section
            className="@container/list flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-sm"
            aria-label="Operations"
          >
            <div className={columns + " border-b bg-muted/40 py-3 text-xs font-medium text-muted-foreground"}>
              <span>Operation</span>
              <span>Status</span>
              <span className="hidden @3xl/list:block">Requested by</span>
              <span className="hidden @3xl/list:block">Started</span>
              <span className="hidden text-right @sm/list:block">Duration</span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {searching ? <LoadingState list/> : <QueryFeedback query={query} />}
              {!searching && query.data?.items.length === 0 && <EmptyState message="No matching operations." />}
              <ActivityList
                items={searching ? [] : query.data?.items ?? []}
                now={query.dataUpdatedAt}
                id={id}
                showProject={!project}
                select={(value) => change("operation", value)}
              />
            </div>
            {!searching && (page > 1 || query.data?.more) && (
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t px-4 py-2">
                <Pagination page={page} more={query.data?.more} go={(n) => change("page", String(n))} />
              </div>
            )}
          </section>
        </SplitView>
      </div>
    </>
  )
}
