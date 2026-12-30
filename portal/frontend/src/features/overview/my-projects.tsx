import { attention, type ReleaseSummary } from "../deployments/api"
import { QuotaMeter } from "@/components/common/resource-meter"
import { ArrowRight, Star } from "lucide-react"
import { Link } from "react-router"
import { StatusBadge } from "@/components/common/status-badge"
import { projectOrder, usePreferences } from "../projects/preferences"
import { metrics } from "../infrastructure/utilization"
import type { ComputeResources } from "../infrastructure/api"
import type { ProjectDirectory } from "../projects/api"

export function MyProjects({
  projects,
  resources,
  deployments,
}: {
  deployments?: ReleaseSummary[]
  projects: ProjectDirectory
  resources?: Record<string, { usage: ComputeResources; limits: ComputeResources }>
}) {
  const { data } = usePreferences()
  const byProject = new Map<string, { dev: number; prod: number; issues: number }>()
  for (const release of deployments ?? []) {
    const summary = byProject.get(release.project) ?? { dev: 0, prod: 0, issues: 0 }
    if (release.environment === "prod") summary.prod++
    else if (release.environment === "dev") summary.dev++
    if (attention(release)) summary.issues++
    byProject.set(release.project, summary)
  }
  const rows = [...projects.items].sort(projectOrder(data)).slice(0, 5)

  return (
    <section className="@container/projects min-w-0 space-y-3" aria-label="My projects">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>My projects</h2>
        <Link
          className="focus-ring flex items-center gap-2 text-sm font-medium text-foreground hover:text-primary hover:underline"
          to="/projects"
        >
          All projects · {projects.items.length}
          <ArrowRight className="size-4" />
        </Link>
      </div>
      <div className={rows.length > 1 ? "grid gap-3 @2xl/projects:grid-cols-2" : "grid"}>
        {rows.map((project) => {
          const values = resources?.[project.id]
          const { dev, prod, issues } = byProject.get(project.id) ?? { dev: 0, prod: 0, issues: 0 }
          return (
            <Link
              key={project.id}
              to={"/projects/" + encodeURIComponent(project.id)}
              className="focus-ring min-w-0 space-y-3 rounded-xl border bg-card p-5 transition-colors hover:border-primary/50"
            >
              <div className="flex flex-wrap items-center gap-2">
                {data?.[project.id]?.favorite && (
                  <Star className="size-4 fill-favorite text-favorite" aria-label="Favorite" />
                )}
                <strong className="mr-auto min-w-0 font-semibold [overflow-wrap:anywhere]">
                  {project.name}
                </strong>
                <StatusBadge status={project.status} />
              </div>
              {deployments && (
                <p className="text-xs text-muted-foreground">
                  Deployments · Dev {dev} · Prod {prod}
                  {issues ? (
                    <span className="font-medium text-warning">
                      {" "}
                      · {issues} {issues === 1 ? "needs" : "need"} attention
                    </span>
                  ) : null}
                </p>
              )}
              {values ? (
                <>
                  <p className="text-xs text-muted-foreground">Development · Usage / limit</p>
                  {metrics.map(({ key, title, format }) => {
                    const used = values.usage[key],
                      limit = values.limits[key]
                    return (
                      <div key={key} className="space-y-1">
                        <div className="flex flex-wrap justify-between gap-1 text-sm tabular-nums">
                          <span>{title}</span>
                          <span>
                            {used == null ? "—" : format(used)} / {limit == null ? "—" : format(limit)}
                          </span>
                        </div>
                        <QuotaMeter
                          label={project.name + " " + title + " usage"}
                          resource={key}
                          used={used}
                          hard={limit}
                        />
                      </div>
                    )
                  })}
                </>
              ) : (
                <p className="text-sm text-muted-foreground">{project.id} · View project resources</p>
              )}
            </Link>
          )
        })}
      </div>
    </section>
  )
}
