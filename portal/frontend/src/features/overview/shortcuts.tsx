import { pipelineLink, type PipelineItem } from "../pipelines/pipeline-api"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import type { ReactNode } from "react"
import { usePins } from "@/hooks/use-preference"
import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "../auth/api"
import { catalogQuery, launchLinks } from "../applications/api"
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
  })
  const favorites = (apps.data?.items ?? []).flatMap((app) => {
    if (!pins.has(app.id)) return []
    const links = user?.admin ? launchLinks(app) : []
    if (links.length) return links.map(({ label, url }) => ({ id: app.id, name: label, href: url }))
    return app.path ? [{ id: app.id, name: app.name, href: app.path }] : []
  })
  const rows = !data ? [] : projects.items.filter((p) => data[p.id]?.favorite).sort(projectOrder(data))

  const service = deployments?.find((r) => r.application === recent)
  const links: { href: string; name: string; icon?: ReactNode; env?: string }[] = []
  if (pipeline)
    links.push({
      href: pipelineLink(pipeline),
      name: "Pipeline · " + pipeline.project + " / " + pipeline.dag,
      env: pipeline.environment,
    })
  if (service)
    links.push({
      href:
        "/deployments?" +
        new URLSearchParams({
          project: service.project,
          env: service.environment,
          release: service.application,
        }),
      name: "Deployment · " + service.project + " / " + service.service,
      env: service.environment,
    })
  const title = links.length ? "Continue working" : "Favorites"
  for (const app of favorites) links.push({ ...app, icon: <ServiceIcon id={app.id} /> })
  for (const r of services)
    links.push({
      href: "/deployments?" + new URLSearchParams({ env: r.environment, release: r.application }),
      name: r.project + " / " + r.service + " · " + r.environment.toUpperCase(),
    })
  for (const p of rows)
    links.push({
      href: "/projects/" + encodeURIComponent(p.id),
      name: p.name,
      icon: <Star size={15} className="shrink-0 fill-favorite text-favorite" aria-label="Favorite" />,
    })
  if (!links.length) return null
  return (
    <section aria-label={title} className="flex min-w-0 flex-wrap items-center gap-2">
      <h2 className="text-sm font-medium">{title}</h2>
      {links.slice(0, expanded ? undefined : 4).map(({ href, icon, name, env }) => (
        <Link
          key={href}
          to={href}
          target={href.startsWith("https://") ? "_blank" : undefined}
          rel="noopener noreferrer"
          className="focus-ring flex min-w-0 max-w-full items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
        >
          {icon}
          <span className="truncate">{name}</span>
          {env && <EnvironmentBadge environment={env} />}
        </Link>
      ))}
      {links.length > 4 && (
        <button
          type="button"
          className="focus-ring text-sm text-primary hover:underline"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Show less" : "+" + (links.length - 4) + " more"}
        </button>
      )}
    </section>
  )
}
