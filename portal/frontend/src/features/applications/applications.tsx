import { PageToolbar } from "@/components/common/page-toolbar"
import { ServiceIcon } from "./service-icon"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { useState } from "react"
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, ExternalLink } from "lucide-react"
import { PageHeading } from "@/components/common/page-heading"
import { Choice, choices, SearchField, ClearFilters } from "@/components/common/filters"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Refresh } from "@/components/common/refresh"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { sessionQuery } from "@/features/auth/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Pin } from "@/components/common/pin"
import { usePreference, usePins } from "@/hooks/use-preference"
import { catalogQuery, type Application } from "./api"

function connectionLabel(connections: Application["connections"]) {
  const count = connections.reduce((n, c) => n + c.count, 0)
  const statuses = new Set(connections.map((c) => c.status))
  const pipelines = count === 1 ? "1 pipeline" : count + " pipelines"
  if (statuses.size === 1) {
    if (statuses.has("Unavailable")) return "Unavailable"
    if (statuses.has("Not connected")) return "Not configured"
    if (statuses.has("No access")) return "No access"
  }
  if (statuses.has("Unavailable") || statuses.has("No access")) return pipelines + " · Partial data"
  if (connections.some((c) => !["Configured", "No pipelines", "Not connected"].includes(c.status)))
    return "Unknown"
  return pipelines
}

function ApplicationCard({
  app,
  pinned,
  toggle,
  visit,
}: {
  app: Application
  pinned: boolean
  toggle: () => void
  visit: () => void
}) {
  const projects = [...new Set(app.connections.map((c) => c.project))]
  const [scope, setScope] = useState("")
  const selected = projects.length === 1 ? projects[0] : projects.includes(scope) ? scope : ""
  const launches = Object.entries(app.launch_urls ?? {}).sort(([a], [b]) => a.localeCompare(b))
  const target = new URLSearchParams()
  if (selected) {
    target.set("project", selected)
    const matches = app.connections.filter((c) => c.project === selected && c.count > 0)
    if (matches.length === 1 && matches[0].environment) target.set("env", matches[0].environment)
  }

  return (
    <Card
      id={app.id}
      className="min-w-0 scroll-mt-20 gap-4 p-5 shadow-none target:ring-2 target:ring-primary"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid size-10 place-items-center rounded-lg bg-accent text-primary">
          <ServiceIcon id={app.id} />
        </div>
        <div className="min-w-32 flex-1">
          <h2 className="font-semibold">{app.name}</h2>
          <span className="text-xs text-muted-foreground">{app.category}</span>
        </div>
        <Pin label={app.name} pinned={pinned} toggle={toggle} />
      </div>
      <p className="text-sm text-muted-foreground">{app.description}</p>
      {app.connections.length > 0 && (
        <div className="flex flex-wrap gap-3 text-xs">
          {(["dev", "prod"] as const).map((env) => {
            const connections = app.connections.filter(
              (c) => (!selected || c.project === selected) && (c.environment ?? "dev") === env,
            )
            if (!connections.length) return null
            return (
              <span key={env} className="flex items-center gap-1">
                <EnvironmentBadge environment={env} />
                {connectionLabel(connections)}
              </span>
            )
          })}
        </div>
      )}
      {(app.url || app.path || launches.length > 0) && (
        <div className="mt-auto grid gap-2">
          {app.path && projects.length > 1 && (
            <Choice
              searchable
              value={selected}
              onChange={setScope}
              className="w-full"
              label="Airflow project"
              options={[["", "All projects"], ...projects.map((key) => [key, key] as const)]}
            />
          )}
          {app.path && (
            <Button size="sm" asChild>
              <Link onClick={visit} to={app.path + (target.size ? "?" + target : "")}>
                Pipelines
                <ArrowRight />
              </Link>
            </Button>
          )}
          {launches.length ? (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,6.5rem),1fr))] gap-2">
              {launches.map(([env, url]) => (
                <Button key={env} size="sm" variant="outline" asChild>
                  <a onClick={visit} target="_blank" rel="noopener noreferrer" href={url}>
                    Open <span className="sr-only">{app.id === "airflow" ? "Airflow" : app.name} </span>
                    {env.toUpperCase()}
                    <ExternalLink />
                  </a>
                </Button>
              ))}
            </div>
          ) : (
            app.url && (
              <Button size="sm" variant="outline" asChild>
                <a onClick={visit} target="_blank" rel="noopener noreferrer" href={app.url}>
                  Open {app.name}
                  <ExternalLink />
                </a>
              </Button>
            )
          )}
        </div>
      )}
    </Card>
  )
}

export default function Applications() {
  const user = useQuery(sessionQuery).data?.user
  const query = useDashboardQuery({
    ...catalogQuery(user),
    enabled: !!user,
    staleTime: 30000,
    refetchInterval: false,
  })
  const [params, set] = useSearchParams()
  const [category, choose] = useState("")
  const q = params.get("q") ?? ""
  const items = query.data?.items ?? []
  const categories = [...new Set(items.map((i) => i.category))]
  const { pins, toggle } = usePins("application-pins")
  const [recent, save] = usePreference("recent-application")
  const score = (app: Application) => Number(pins.has(app.id)) * 2 + Number(recent === app.id)
  const rows = items.filter(
    (i) =>
      (!category || i.category === category) &&
      [i.name, i.category, i.description, ...i.connections.map((c) => c.project)]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase().trim()),
  )
  rows.sort((a, b) => score(b) - score(a))
  return (
    <>
      <PageHeading title="Applications" demo={false} action={<Refresh updated={query.dataUpdatedAt} />} />
      {(items.length > 3 || q || category) && (
        <PageToolbar>
          <SearchField
            label="Search applications"
            value={q}
            onChange={(value) => set(value ? { q: value } : {}, { replace: true })}
          />
          {categories.length > 1 && (
            <Choice
              label="Category"
              value={category}
              options={[["", "All categories"], ...choices(categories)]}
              onChange={choose}
            />
          )}
          {(q || category) && (
            <ClearFilters
              clear={() => {
                choose("")
                set({})
              }}
            />
          )}
        </PageToolbar>
      )}
      <QueryFeedback query={query} />
      {query.data && !rows.length && (
        <EmptyState
          message={items.length ? "No matching applications." : "No applications available for your account."}
        />
      )}
      <div className="grid gap-4 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
        {rows.map((app) => (
          <ApplicationCard
            key={app.id}
            pinned={pins.has(app.id)}
            toggle={() => toggle(app.id)}
            visit={() => {
              save(app.id)
            }}
            app={app}
          />
        ))}
      </div>
    </>
  )
}
