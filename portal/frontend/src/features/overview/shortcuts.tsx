import { ContinueWorking } from "./continue-working"
import type { PipelineItem } from "../pipelines/pipeline-api"
import { usePins } from "@/hooks/use-preference"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { catalogQuery } from "../applications/api"
import { ServiceIcon } from "../applications/service-icon"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Link } from "react-router"
import type { ReleaseSummary } from "../deployments/api"
import { Star } from "lucide-react"
import { useState } from "react"
import { useRecentResource } from "@/hooks/use-recent-resource"
import { projectOrder, usePreferences } from "../projects/preferences"
import type { ProjectDirectory } from "../projects/api"

export function Shortcuts({
  projects,
  pipeline,
  deployments,
}: {
  projects: ProjectDirectory
  pipeline?: PipelineItem
  deployments?: ReleaseSummary[]
}) {
  const { data } = usePreferences()
  const { pins } = usePins("application-pins")
  const { pins: servicePins } = usePins("service-pins")
  const [expanded, setExpanded] = useState(false)
  const recent = useRecentResource("deployment")
  const services =
    deployments?.filter((r) => r.application !== recent && servicePins.has(r.project + "/" + r.service)) ?? []
  const user = useQuery(sessionQuery).data?.user
  const apps = useDashboardQuery({
    ...catalogQuery(user),
    enabled: !!user && pins.size > 0,
    staleTime: 30000,
  })
  const favorites = apps.data?.items.filter((app) => pins.has(app.id)) ?? []
  const rows = !data ? [] : projects.items.filter((p) => data[p.id]?.favorite).sort(projectOrder(data))

  const total = rows.length + favorites.length + services.length

  const max = expanded ? total : 4
  return (
    <>
      <ContinueWorking pipeline={pipeline} service={deployments?.find((r) => r.application === recent)} />
      {total > 0 && (
        <section aria-label="Favorites" className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="sr-only">Favorites</h2>
          {favorites.slice(0, max).map((app) => (
            <Link
              className="focus-ring flex items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
              key={app.id}
              to={app.path ?? "/applications#" + app.id}
            >
              <ServiceIcon id={app.id} />
              {app.name}
            </Link>
          ))}
          {services.slice(0, Math.max(0, max - favorites.length)).map((r) => (
            <Link
              key={r.application}
              className="focus-ring flex max-w-full items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
              to={"/deployments?" + new URLSearchParams({ env: r.environment, release: r.application })}
            >
              <span className="truncate">
                {r.project} / {r.service} · {r.environment.toUpperCase()}
              </span>
            </Link>
          ))}
          {rows.slice(0, Math.max(0, max - favorites.length - services.length)).map((p) => (
            <Link
              key={p.id}
              to={"/projects/" + encodeURIComponent(p.id)}
              className="focus-ring flex max-w-full items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
            >
              <Star size={15} className="shrink-0 fill-favorite text-favorite" aria-label="Favorite" />
              <span className="truncate">{p.name}</span>
            </Link>
          ))}
          {total > 4 && (
            <button
              type="button"
              className="focus-ring text-sm text-primary hover:underline"
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? "Show less" : "+" + (total - 4) + " more"}
            </button>
          )}
        </section>
      )}
    </>
  )
}
