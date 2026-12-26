import { ArrowRight, Star } from "lucide-react"
import { Link } from "react-router"
import { StatusBadge } from "@/components/common/status-badge"
import { QuotaMeter } from "../projects/quota-meter"
import { usePreferences } from "../projects/preferences"
import { metrics } from "../infrastructure/utilization"
import type { ComputeResources } from "../infrastructure/api"
import type { ProjectDirectory } from "../projects/api"

export function MyProjects({ projects, resources }: {
  projects: ProjectDirectory
  resources?: Record<string, { usage: ComputeResources; limits: ComputeResources }>
}) {
  const { data } = usePreferences()
  const recent = (id: string) => Date.parse(data?.[id]?.visited_at ?? "") || 0
  const favorite = (id: string) => Number(!!data?.[id]?.favorite)
  const rows = [...projects.items].sort((a, b) =>
    favorite(b.id) - favorite(a.id) || recent(b.id) - recent(a.id) || a.name.localeCompare(b.name)
  ).slice(0, 4)

  return <section className="space-y-3" aria-label="My projects">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">My projects</h2>
      <Link className="focus-ring flex items-center gap-2 text-sm text-primary hover:underline" to="/projects">
        All projects · {projects.items.length}<ArrowRight className="size-4" />
      </Link>
    </div>
    <div className={rows.length > 1 ? "grid gap-3 @2xl/main:grid-cols-2" : "grid"}>
      {rows.map(project => {
        const values = resources?.[project.id]
        return <Link key={project.id} to={"/projects/" + encodeURIComponent(project.id)}
          className="focus-ring min-w-0 space-y-3 rounded-xl border bg-card p-5 transition-colors hover:border-primary/50">
          <div className="flex flex-wrap items-center gap-2">
            {!!favorite(project.id) && <Star className="size-4 fill-amber-400 text-amber-600" aria-label="Favorite" />}
            <strong className="mr-auto min-w-0 font-semibold [overflow-wrap:anywhere]">{project.name}</strong>
            <StatusBadge status={project.status} />
          </div>
          {values ? <>
            <p className="text-xs text-muted-foreground">Development · Usage / limit</p>
            {metrics.map(({key, title, format}) => {
              const used = values.usage[key], limit = values.limits[key]
              return <div key={key} className="space-y-1">
                <div className="flex flex-wrap justify-between gap-1 text-sm tabular-nums">
                  <span>{title}</span><span>{used == null ? "—" : format(used)} / {limit == null ? "—" : format(limit)}</span>
                </div>
                <QuotaMeter label={project.name + " " + title + " usage"} resource={key === "cpu_cores" ? "cpu" : "memory"}
                  used={used} hard={limit} />
              </div>
            })}
          </> : <p className="text-sm text-muted-foreground">{project.id} · View project resources</p>}
        </Link>
      })}
    </div>
  </section>
}
