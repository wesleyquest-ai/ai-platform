import { ServiceIcon } from "./service-icon"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { AirflowAccess } from "./airflow-access"
import { useState } from "react"
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, ExternalLink } from "lucide-react"
import { PageHeading } from "@/components/common/page-heading"
import { Choice, choices, SearchField, ClearFilters } from "@/components/common/filters"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Refresh, RelativeTime } from "@/components/common/refresh"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { sessionQuery } from "@/features/auth/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { Pin } from "@/components/common/pin"
import { usePreference, usePins } from "@/hooks/use-preference"
import { catalogQuery, type Application, type Connection } from "./api"

function Check({ project, env = "dev" }: { project: string; env?: string }) {
  const query = useQuery({
    ...apiQuery<{ dag: string; paused: boolean }>(
      "/projects/" + encodeURIComponent(project) + "/integrations/airflow/check?env=" + env,
    ),
    enabled: false,
    retry: false,
  })
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {query.isError ? (
        <span role="alert" className="text-destructive">
          {query.error.message} · Check the environment and project access
        </span>
      ) : (
        query.data && (
          <span role="status" className="break-all">
            {query.data.dag} · {query.data.paused ? "Paused or unavailable" : "Reachable"} ·{" "}
            <RelativeTime time={query.dataUpdatedAt} />
          </span>
        )
      )}
      <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}>
        {query.isFetching ? "Checking…" : "Check connection"}
      </Button>
    </div>
  )
}

function Binding({ item, canCheck }: { item: Connection; canCheck: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to={"/projects/" + encodeURIComponent(item.project) + "/pipelines?env=" + (item.environment ?? "dev")}
          className="break-all font-medium hover:underline"
        >
          {item.project}
        </Link>
        <span className="text-xs text-muted-foreground">
          <EnvironmentBadge environment={item.environment ?? "dev"} /> ·{" "}
          {item.count ? item.count + " " + (item.count === 1 ? "pipeline" : "pipelines") : item.status}
        </span>
      </div>
      {canCheck && item.count > 0 && <Check project={item.project} env={item.environment} />}
    </div>
  )
}

function ApplicationCard({
  app,
  manage,
  project,
  pinned,
  toggle,
  visit,
}: {
  app: Application
  manage: boolean
  project?: string
  pinned: boolean
  toggle: () => void
  visit: () => void
}) {
  const projects = [...new Set(app.connections.filter((c) => c.count > 0).map((c) => c.project))]
  const [scope, setScope] = useState("")
  const selected = projects.length === 1 ? projects[0] : projects.includes(scope) ? scope : ""
  const target = new URLSearchParams()
  if (selected) {
    target.set("project", selected)
    const matches = app.connections.filter((c) => c.project === selected && c.count > 0)
    if (matches.length === 1 && matches[0].environment) target.set("env", matches[0].environment)
  }

  const access =
    manage &&
    project &&
    (app.integration ?? app.id) === "airflow" &&
    (app.capabilities?.includes("configure") ?? true)
  return (
    <Card id={app.id} className="min-w-0 scroll-mt-20 gap-4 p-5 shadow-none target:ring-2 target:ring-primary">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid size-10 place-items-center rounded-lg bg-accent text-primary">
          <ServiceIcon id={app.id} />
        </div>
        <div className="min-w-32 flex-1">
          <h2 className="font-semibold">{app.name}</h2>
          <span className="text-xs text-muted-foreground">{app.category}</span>
        </div>
        {!manage && <Pin label={app.name} pinned={pinned} toggle={toggle} />}
        {manage && !access && (
          <span
            className={
              app.status === "Degraded"
                ? "text-sm text-warning"
                : app.status === "Unavailable"
                  ? "text-sm text-destructive"
                  : "text-sm text-muted-foreground"
            }
          >
            {app.status}
          </span>
        )}
      </div>
      {!manage && <p className="text-sm text-muted-foreground">{app.description}</p>}
      {!manage && app.connections.length > 0 && (
        <div className="flex flex-wrap gap-3 text-xs">
          {(["dev", "prod"] as const).map((env) => {
            const connections = app.connections.filter(
              (c) => (!selected || c.project === selected) && (c.environment ?? "dev") === env,
            )
            if (!connections.length) return null
            return (
              <span key={env} className="flex items-center gap-1">
                <EnvironmentBadge environment={env} />
                {connections.some((c) => c.status === "Unavailable")
                  ? "Check access"
                  : connections.reduce((n, c) => n + c.count, 0) + " pipelines"}
              </span>
            )
          })}
        </div>
      )}
      {access && <AirflowAccess project={project} check={(env) => <Check project={project} env={env} />} />}
      {manage && !access && app.connections.length > 0 && (
        <div>
          {app.connections.map((c) => (
            <Binding
              key={c.project + c.environment}
              item={c}
              canCheck={app.capabilities?.includes("check") ?? app.id === "airflow"}
            />
          ))}
        </div>
      )}
      {(app.url || app.path || Object.keys(app.launch_urls ?? {}).length > 0) && (
        <div className="mt-auto flex flex-wrap items-center gap-2">
          {!manage && app.path && projects.length > 1 && (
            <Choice
              searchable
              value={selected}
              onChange={setScope}
              label="Airflow project"
              options={[["", "All projects"], ...projects.map((key) => [key, key] as const)]}
            />
          )}
          {!access && app.path && (
            <Button size="sm" asChild>
              <Link onClick={visit} to={app.path + (target.size ? "?" + target : "")}>
                Pipelines
                <ArrowRight />
              </Link>
            </Button>
          )}
          {Object.keys(app.launch_urls ?? {}).length
            ? Object.entries(app.launch_urls ?? {}).map(([env, url]) => (
                <Button key={env} size="sm" variant="outline" asChild>
                  <a onClick={visit} target="_blank" rel="noopener noreferrer" href={url}>
                    Open {app.id === "airflow" ? "Airflow" : app.name} {env.toUpperCase()}
                    <ExternalLink />
                  </a>
                </Button>
              ))
            : app.url && (
                <Button size="sm" variant="outline" asChild>
                  <a onClick={visit} target="_blank" rel="noopener noreferrer" href={app.url}>
                    Open {app.name}
                    <ExternalLink />
                  </a>
                </Button>
              )}
        </div>
      )}
    </Card>
  )
}

export default function Applications({ manage = false, project }: { manage?: boolean; project?: string }) {
  const user = useQuery(sessionQuery).data?.user
  const query = useDashboardQuery({
    ...catalogQuery(user, manage, project),
    enabled: !!user,
    staleTime: 30000,
    refetchInterval: manage ? 30000 : false,
  })
  const [params, set] = useSearchParams()
  const [category, choose] = useState("")
  const q = project ? "" : (params.get("q") ?? "")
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
  if (!manage) rows.sort((a, b) => score(b) - score(a))
  return (
    <>
      {!project && (
        <PageHeading
          title={manage ? "Integrations" : "Applications"}
          demo={false}
          action={<Refresh updated={query.dataUpdatedAt} />}
        />
      )}
      {!project && (items.length > 3 || q || category) && (
        <div className="flex flex-wrap gap-2">
          <SearchField
            label={manage ? "Search integrations" : "Search applications"}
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
        </div>
      )}
      <QueryFeedback query={query} />
      {query.data && !rows.length && (
        <EmptyState
          message={items.length ? "No matching applications." : "No applications available for your account."}
        />
      )}
      <div className={manage ? "grid gap-4" : "grid gap-4 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3"}>
        {rows.map((app) => (
          <ApplicationCard
            key={app.id}
            pinned={pins.has(app.id)}
            toggle={() => toggle(app.id)}
            visit={() => {
              if (!manage) save(app.id)
            }}
            app={app}
            manage={manage}
            project={user?.admin ? project : undefined}
          />
        ))}
      </div>
    </>
  )
}
