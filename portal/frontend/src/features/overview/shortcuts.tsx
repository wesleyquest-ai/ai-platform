import { usePins } from "@/hooks/use-preference"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { catalogQuery } from "../applications/api"
import { ServiceIcon } from "../applications/service-icon"
import { QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Link } from "react-router"
import { History, Star } from "lucide-react"
import { Card, CardTitle } from "@/components/ui/card"
import { StatusBadge } from "@/components/common/status-badge"
import { infrastructureQuery } from "../infrastructure/api"
import { platformRows } from "../infrastructure/platform"
import { projectOrder, usePreferences } from "../projects/preferences"
import type { ProjectDirectory } from "../projects/api"

export function Shortcuts({ projects }: { projects: ProjectDirectory }) {
  const { data } = usePreferences()
  const { pins } = usePins("application-pins")
  const user = useQuery(sessionQuery).data?.user
  const apps = useDashboardQuery({ ...catalogQuery(user), enabled: !!user && pins.size > 0, staleTime: 30000 })
  const favorites = apps.data?.items.filter((app) => pins.has(app.id)).slice(0, 4) ?? []
  const rows = !data
    ? []
    : projects.items
        .filter((p) => data[p.id]?.favorite || data[p.id]?.visited_at)
        .sort(projectOrder(data))
        .slice(0, 4)
  if (!rows.length && !favorites.length) return null
  return (
    <section aria-label="Favorites and recently visited" className="flex flex-wrap items-center gap-2">
      <h2 className="mr-1 text-sm font-medium">Quick access</h2>
      {favorites.map((app) => (
        <Link
          className="focus-ring flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
          key={app.id}
          to={app.path ?? "/applications#" + app.id}
        >
          <ServiceIcon id={app.id} />
          {app.name}
        </Link>
      ))}
      {rows.map((p) => (
        <Link
          key={p.id}
          to={"/projects/" + encodeURIComponent(p.id)}
          className="focus-ring flex max-w-full items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
        >
          {data?.[p.id]?.favorite ? (
            <Star size={15} className="shrink-0 fill-favorite text-favorite" aria-label="Favorite" />
          ) : (
            <History size={15} aria-label="Recently visited" />
          )}
          <span className="truncate">{p.name}</span>
        </Link>
      ))}
    </section>
  )
}

export function ServiceSummary() {
  const query = useDashboardQuery(infrastructureQuery())
  const live = query.data?.status === "live" ? query.data : null
  const problem = (row: ReturnType<typeof platformRows>[number])=>row.pods?.some(p=>p.ready===false)
  const rows = live ? [...platformRows(live)].sort((a,b)=>Number(!!problem(b))-Number(!!problem(a))) : []
  const nodes = live?.nodes ?? []
  const issues = [
    nodes.some((node) => node.ready === false) && "Not ready",
    nodes.some((node) => node.memory_pressure) && "Memory pressure",
    nodes.some((node) => node.disk_pressure) && "Disk pressure",
  ].filter(Boolean)
  return (
    <Card className="gap-3 p-5 shadow-none">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Platform services</CardTitle>
        <Link className="text-sm text-primary hover:underline" to="/infrastructure/services">
          View all
        </Link>
      </div>
      {nodes.length > 0 && (
        <Link to="/infrastructure/nodes" className="flex flex-wrap justify-between gap-2 text-sm hover:underline">
          <span>
            {nodes.filter((node) => node.ready).length} / {nodes.length} nodes ready
          </span>
          {!!issues.length && <span className="font-medium text-warning">{issues.join(" · ")}</span>}
        </Link>
      )}
      <p className="text-xs text-muted-foreground">
        {query.data?.status === "live" && query.data.running_pods != null && (
          <strong className="text-foreground">{query.data.running_pods} running pods across the cluster · </strong>
        )}
        Readiness by namespace
      </p>
      <QueryFeedback query={query} />
      {query.data && !rows.length && <p className="text-sm text-muted-foreground">Service metrics unavailable.</p>}
      <div className="divide-y">
        {rows.slice(0, 5).map((row) => {
          const pods = row.pods ?? []
          const ready = pods.filter((p) => p.ready === true).length
          const status =
            !pods.length || pods.some((p) => p.ready == null)
              ? "Unknown"
              : ready === pods.length
                ? "Ready"
                : "Needs attention"
          return (
            <div key={row.namespace} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="break-all">
                {row.service || row.namespace}{" "}
                {pods.length > 0 && (
                  <span className="text-xs text-muted-foreground">
                    · {ready}/{pods.length}
                  </span>
                )}
              </span>
              <StatusBadge status={status} />
            </div>
          )
        })}
      </div>
    </Card>
  )
}
