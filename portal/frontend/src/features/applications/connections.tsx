import { Check, Binding } from "./connection-row"
import { ServiceIcon } from "./service-icon"
import { AirflowAccess } from "./airflow-access"
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { SearchField, ClearFilters, Choice, environments } from "@/components/common/filters"
import { EmptyState, QueryFeedback, RefreshWarning } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { PageToolbar } from "@/components/common/page-toolbar"
import { sessionQuery } from "@/features/auth/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { healthQuery, serviceHealth } from "../infrastructure/platform"
import { StatusBadge } from "@/components/common/status-badge"
import { ExternalLink } from "lucide-react"
import { Pin } from "@/components/common/pin"
import { usePins } from "@/hooks/use-preference"
import { catalogQuery, launchLinks } from "./api"

export function useConnections(project?: string, enabled = true) {
  const user = useQuery(sessionQuery).data?.user
  const query = useDashboardQuery({ ...catalogQuery(user, true, project), enabled: enabled && !!user })
  return { user, query, project }
}

export function Connections({ project }: { project: string }) {
  const catalog = useConnections(project)
  return <ConnectionList {...catalog} />
}

export function ConnectionList({ query, user, project }: ReturnType<typeof useConnections>) {
  const health = useDashboardQuery({ ...healthQuery, enabled: !!user?.admin && !project })
  const services = health.data?.status === "live" ? serviceHealth(health.data.services) : []
  const { pins, toggle } = usePins("application-pins")
  const [params, setParams] = useSearchParams()
  const q = project ? "" : (params.get("q") ?? "")
  const env = project ? "" : (params.get("env") ?? "")
  function change(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }
  const needle = q.trim().toLowerCase()
  const rows = (query.data?.items ?? []).flatMap((app) => {
    const match = app.name.toLowerCase().includes(needle) || app.category.toLowerCase().includes(needle)
    const launches =
      !project && user?.admin && match ? launchLinks(app).filter((link) => !env || link.env === env) : []
    const connections = app.connections.filter(
      (c) =>
        (!env || (c.environment ?? "dev") === env) && (match || c.project.toLowerCase().includes(needle)),
    )
    return connections.length || launches.length || (match && !env) ? [{ ...app, connections, launches }] : []
  })
  return (
    <div className="grid min-w-0 gap-4">
      {!project && (
        <PageToolbar>
          <SearchField label="Search connections" value={q} onChange={(value) => change("q", value)} />
          <Choice
            label="Environment"
            value={env}
            options={[["", "All environments"], ...environments]}
            onChange={(v) => change("env", v)}
          />
          {(q || env) && <ClearFilters clear={() => setParams({})} />}
        </PageToolbar>
      )}
      <QueryFeedback query={query} />
      {health.isError && user?.admin && !project && <RefreshWarning message="Pod health unavailable. Connection checks are independent." retry={() => void health.refetch()} />}
      {query.data && !rows.length && (
        <EmptyState message={q || env ? "No connections match these filters." : "No connections configured."} />
      )}
      {rows.length > 0 && (
        <div className="min-w-0 divide-y rounded-xl border bg-card">
          {rows.map((app) => {
            const airflow = (app.integration ?? app.id) === "airflow"
            const configure =
              user?.admin && project && airflow && (app.capabilities?.includes("configure") ?? true)
            const shared = !airflow && !project
            const pods = (env: string) => {
              const service = services.find((s) => s.row.service === app.id && s.env === (env || "shared"))
              if (!service) return null
              return (
                <Link
                  className="inline-flex flex-wrap items-center gap-1 text-xs text-muted-foreground hover:underline"
                  to={"/infrastructure/services?" + new URLSearchParams({ service: service.row.namespace })}
                >
                  Pods <StatusBadge status={service.status} />
                </Link>
              )
            }
            return (
              <section
                id={app.id}
                key={app.id}
                className="min-w-0 target:ring-2 target:ring-primary first:rounded-t-xl last:rounded-b-xl"
              >
                <div
                  className={
                    shared
                      ? "grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 @3xl/main:grid-cols-[1.5fr_1fr_1fr_1fr_6rem]"
                      : "flex flex-wrap items-center justify-between gap-3 px-4 py-4"
                  }
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <ServiceIcon id={app.id} />
                    <h3 className="[overflow-wrap:anywhere] text-sm font-semibold">{app.name}</h3>
                    {!project && (app.launches.length > 0 || app.path) && (
                      <Pin label={app.name} pinned={pins.has(app.id)} toggle={() => toggle(app.id)} />
                    )}
                    {!shared && !configure && <StatusBadge status={app.status} />}
                  </div>
                  {shared && (
                    <>
                      <span className="hidden text-xs text-muted-foreground @3xl/main:block">
                        {app.category}
                      </span>
                      <StatusBadge status={app.status} />
                      <div>{pods("")}</div>
                    </>
                  )}
                  {app.launches.length > 0 && (
                    <div
                      className={
                        shared
                          ? "justify-self-end"
                          : app.launches.length === 2
                            ? "grid w-full grid-cols-2 gap-2 @2xl/main:w-72"
                            : "grid w-full gap-2 @2xl/main:w-36"
                      }
                    >
                      {app.launches.map(({ env, url, label }) => (
                        <div key={env} className="grid min-w-0 content-start gap-1">
                          <Button size="sm" variant="outline" asChild>
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={"Open " + label}
                            >
                              Open {env ? env.toUpperCase() : ""} <ExternalLink />
                            </a>
                          </Button>
                          {!shared && pods(env)}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {configure && project ? (
                  <div className="px-4 pb-4">
                    <AirflowAccess project={project} check={(env) => <Check project={project} env={env} />} />
                  </div>
                ) : (
                  app.connections.length > 0 && (
                    <div className="bg-muted/20">
                      <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_10rem] gap-2 border-t bg-muted/50 px-4 py-2 text-xs font-medium text-muted-foreground @3xl/main:grid">
                        <span>Project</span>
                        <span>Environment · Pipelines</span>
                        <span>Last probe</span>
                        <span className="text-right">
                          {app.connections.length}{" "}
                          {app.connections.length === 1 ? "connection" : "connections"}
                        </span>
                      </div>
                      {app.connections.map((c) => (
                        <Binding
                          key={c.project + c.environment}
                          item={c}
                          global={!project}
                          canCheck={airflow && (app.capabilities?.includes("check") ?? true)}
                        />
                      ))}
                    </div>
                  )
                )}
              </section>
            )
          })}
        </div>
      )}
    </div>
  )
}
