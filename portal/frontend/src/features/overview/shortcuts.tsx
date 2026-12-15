import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { History, Star } from "lucide-react"
import { Card, CardTitle } from "@/components/ui/card"
import { StatusBadge } from "@/components/common/status-badge"
import { infrastructureQuery } from "../infrastructure/api"
import { platformRows } from "../infrastructure/platform"
import { usePreferences } from "../projects/preferences"
import type { ProjectDirectory } from "../projects/api"

export function Shortcuts({ projects }: { projects: ProjectDirectory }) {
  const { data } = usePreferences()
  if (!data) return null
  const rows = projects.items
    .filter((p) => data[p.id]?.favorite || data[p.id]?.visited_at)
    .sort(
      (a, b) =>
        Number(data[b.id].favorite) - Number(data[a.id].favorite) ||
        (data[b.id].visited_at ?? "").localeCompare(data[a.id].visited_at ?? ""),
    )
    .slice(0, 4)
  if (!rows.length) return null
  return (
    <section aria-label="Favorites and recently visited" className="flex flex-wrap items-center gap-2">
      <h2 className="mr-1 text-sm font-medium">Quick access</h2>
      {rows.map((p) => (
        <Link
          key={p.id}
          to={"/projects/" + encodeURIComponent(p.id) + "/development"}
          className="focus-ring flex max-w-full items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
        >
          {data[p.id].favorite ? (
            <Star size={15} className="shrink-0 fill-amber-400 text-amber-500" aria-label="Favorite" />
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
  const query = useQuery({ ...infrastructureQuery(false), refetchInterval: 30000 })
  const rows = query.data?.status === "live" && "nodes" in query.data ? platformRows(query.data) : []
  return (
    <Card className="gap-3 p-5 shadow-none">
      <div className="flex items-center justify-between gap-2">
        <CardTitle>Platform services</CardTitle>
        <Link className="text-sm text-primary hover:underline" to="/infrastructure/services">
          View all
        </Link>
      </div>
      <p className="text-xs text-muted-foreground">{query.data?.status==="live" && "nodes" in query.data && query.data.running_pods!=null && <strong className="text-foreground">{query.data.running_pods} running pods across the cluster · </strong>}Readiness by namespace</p>
      {!rows.length && (
        <p className="text-sm text-muted-foreground">
          {query.isPending ? "Loading…" : "Service metrics unavailable."}
        </p>
      )}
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
            <div
              key={row.namespace}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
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
