import { StatusFilters } from "@/components/common/status-filters"
import { filterParams } from "@/lib/filter-params"
import { EmptyState, LoadingState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { choices, Choice, SearchField, ClearFilters } from "@/components/common/filters"
import { useQuery } from "@tanstack/react-query"
import { Navigate, useSearchParams } from "react-router"
import { X } from "lucide-react"
import { projectsQuery } from "../projects/api"
import { sessionQuery } from "../auth/api"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { StatusBadge } from "@/components/common/status-badge"
import { Button } from "@/components/ui/button"
import { activityQuery, elapsed } from "@/components/operations/api"
import { SplitView } from "@/components/common/split-view"
import { useEffect } from "react"
import { ActivityDetail } from "./activity-detail"
import { operationLabels } from "@/components/operations/labels"
import { useMediaQuery } from "@/hooks/use-mobile"

export function Activity() {
  const session = useQuery(sessionQuery)
  if (session.isPending) return <LoadingState />
  return session.data?.user ? <History admin={session.data.user.admin} /> : <Navigate replace to="/" />
}

const statuses = [
  ["All", "total"],
  ["Running", "running"],
  ["Succeeded", "succeeded"],
  ["Failed", "failed"],
] as const
const columns =
  "grid grid-cols-[minmax(0,1fr)_7rem] @sm/list:grid-cols-[minmax(0,1fr)_7rem_5rem] @3xl/list:grid-cols-[minmax(0,1.3fr)_7rem_minmax(0,1fr)_10rem_5rem] items-center gap-2 px-4"
function History({admin}:{admin:boolean}) {
  const projects = useDashboardQuery(projectsQuery)
  const [url, setParams] = useSearchParams()
  const id = url.get("operation")
  const inline = useMediaQuery("(min-width: 1100px)")
  const page = Math.min(100000, Math.max(1, Math.floor(Number(url.get("page"))) || 1))
  const q = (url.get("q") ?? "").slice(0, 100)
  const status = statuses.find(([s]) => s === url.get("status"))?.[0] ?? "All"
  const resource = url.get("resource") ?? ""
  const service = resource==="deployment" ? url.get("service") : null
  const environment = url.get("environment")
  const hours = url.get("hours") ?? ""
  const project = url.get("project")
  const params = new URLSearchParams({ q, page: String(page) })
  if (status !== "All") params.set("status", status)
  if (project) params.set("project", project)
  if (resource) params.set("resource", resource)
  if (service) {
    params.set("service",service)
    if (environment) params.set("environment",environment)
  }
  if (hours) params.set("hours", hours)
  const query = useDashboardQuery(activityQuery(params.toString()))
  function change(key: string, value: string) {
    const reset = key === "operation" ? [] : key === "page" ? ["operation"] : ["operation","page"]
    if (["project","resource","service"].includes(key)) reset.push("service","environment")
    const next = filterParams(url, key, value, reset)
    if (key === "operation") {
      if (value) next.delete("view")
      else next.set("view","list")
    }
    setParams(next, { replace: key !== "operation" || !!id })
  }
  const first = query.data?.items[0]?.id
  useEffect(() => {
    if (!inline || id || !first || url.get("view") === "list") return
    const next = new URLSearchParams(url)
    next.set("operation",first)
    setParams(next,{replace:true})
  },[first,id,inline,url,setParams])
  const counts = query.data?.counts
  return (
    <>
      <PageHeading
        title="Activity"
        demo={false}
        action={
          <Refresh updated={query.dataUpdatedAt} />
        }
      />
      <StatusFilters value={status} options={statuses.map(([value,key]) => ({value,label:value,count:counts?.[key]}))}
        onChange={value => change("status", value === "All" ? "" : value)} />
      <div className="flex flex-wrap gap-2">
        <SearchField label="Search activities" value={q} maxLength={100} onChange={v=>change("q",v)}/>
        <Choice label="Resource" value={resource} onChange={v=>change("resource",v)}
          options={[["","All resources"],["project","Projects"],["workspace","Workspaces"],["deployment","Deployments"]]}/>
        <Choice searchable label="Project" value={project ?? ""} onChange={v=>change("project",v)}
          options={[["","All projects"],...choices([...new Set([...(projects.data?.items.map(p=>p.id) ?? []),...(project?[project]:[])])].sort())]}/>
        <Choice label="Start time" value={hours} onChange={v=>change("hours",v)}
          options={[["","All time"],["24","Last 24 hours"],["168","Last 7 days"],["720","Last 30 days"]]}/>
        {service && <Button variant="secondary" onClick={()=>change("service","")}>
          {service} {environment?.toUpperCase()}<X/>
        </Button>}
        {(resource || hours || q || project || status!=="All") && <ClearFilters clear={()=>setParams({})}/>}
      </div>
      <SplitView name="Operation" selected={id} initial={45} close={()=>change("operation","")}
        detail={id && <ActivityDetail id={id} admin={admin} selected={query.data?.items.find(row=>row.id===id)}/>}>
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
            <QueryFeedback query={query} />
            {query.data?.items.length === 0 && <EmptyState message="No matching operations." />}
            {query.data?.items.map((o) => {
              const {title,target} = operationLabels(o)
              const duration = elapsed(
                o.started_at,
                o.status === "Running" ? query.dataUpdatedAt : o.updated_at,
              )
              const start = new Date(o.started_at).toLocaleString("en", {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })
              return (
                <button
                  key={o.id} data-split-item
                  aria-pressed={o.id === id}
                  aria-label={[title, target, o.kind==="service" || o.kind==="workspace" ? o.project : null, o.status, o.failure || o.phase, start].filter(Boolean).join(" · ")}
                  className={
                    columns +
                    " w-full border-b py-3 text-left hover:bg-muted/50 focus-visible:outline-offset-[-3px] aria-pressed:bg-primary/10 aria-pressed:shadow-[inset_3px_0_var(--primary)]"
                  }
                  onClick={() => change("operation", o.id)}
                >
                  <span className="min-w-0">
                    <span className="block break-all font-medium first-letter:uppercase">
                      {title}
                    </span>
                    <span className="block break-all text-xs text-muted-foreground">{target}</span>
                    {(o.kind==="service" || o.kind==="workspace") && !project &&
                      <span className="block break-all text-xs text-muted-foreground">{o.project}</span>}
                    {o.status !== "Succeeded" && <span className={"block truncate text-xs " + (o.status === "Failed" ? "text-destructive" : "text-processing")}>
                      {o.failure || o.phase}
                    </span>}
                    <span className="block break-all text-xs text-muted-foreground @3xl/list:hidden">
                      {o.username} · {start}
                    </span>
                  </span>
                  <span>
                    <StatusBadge status={o.status} />
                    <span className="mt-1 block text-xs text-muted-foreground @sm/list:hidden">
                      {duration}
                    </span>
                  </span>
                  <span className="hidden break-all @3xl/list:block">{o.username}</span>
                  <time
                    className="hidden text-muted-foreground @3xl/list:block"
                    title={new Date(o.started_at).toLocaleString()}
                  >
                    {start}
                  </time>
                  <span className="hidden text-right tabular-nums @sm/list:block">{duration}</span>
                </button>
              )
            })}
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t p-4">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 1}
              onClick={() => change("page", String(page - 1))}
            >
              Previous
            </Button>
            Page {page}
            <Button
              variant="outline"
              size="sm"
              disabled={!query.data?.more}
              onClick={() => change("page", String(page + 1))}
            >
              Next
            </Button>
          </div>
        </section>
      </SplitView>
    </>
  )
}
