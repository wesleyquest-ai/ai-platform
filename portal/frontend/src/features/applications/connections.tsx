import { ServiceIcon } from "./service-icon"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { AirflowAccess } from "./airflow-access"
import { Link, useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import { SearchField, ClearFilters, Choice, environments } from "@/components/common/filters"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { RelativeTime } from "@/components/common/refresh"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { sessionQuery } from "@/features/auth/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { healthQuery, serviceHealth } from "../infrastructure/platform"
import { StatusBadge } from "@/components/common/status-badge"
import { ExternalLink } from "lucide-react"
import { Pin } from "@/components/common/pin"
import { usePins } from "@/hooks/use-preference"
import { catalogQuery, launchLinks, type Connection } from "./api"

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

function Binding({ item, canCheck, global }: { item: Connection; canCheck: boolean; global: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to={
            "/projects/" +
            encodeURIComponent(item.project) +
            (global
              ? "/settings?section=connections#airflow"
              : "/pipelines?env=" + (item.environment ?? "dev"))
          }
          className="break-all font-medium hover:underline"
        >
          {item.project}
        </Link>
        <span className="text-xs text-muted-foreground">
          <EnvironmentBadge environment={item.environment ?? "dev"} /> · {item.status}
          {item.count > 0 && " · " + item.count + (item.count === 1 ? " pipeline" : " pipelines")}
        </span>
      </div>
      {item.probe && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={
              item.probe === "Reachable"
                ? "text-success"
                : item.probe === "Checking"
                  ? "text-muted-foreground"
                  : "text-warning"
            }
          >
            {item.probe}
          </span>
          {item.checked && <RelativeTime prefix="Checked " time={Date.parse(item.checked)} />}
          {item.last_success && item.last_success !== item.checked && (
            <RelativeTime prefix="Last reachable " time={Date.parse(item.last_success)} />
          )}
        </div>
      )}
      {canCheck && item.count > 0 && <Check project={item.project} env={item.environment} />}
    </div>
  )
}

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
    const launches = !project && user?.admin && match
      ? launchLinks(app).filter((link) => !env || link.env === env)
      : []
    const connections = app.connections.filter(
      (c) =>
        (!env || (c.environment ?? "dev") === env) && (match || c.project.toLowerCase().includes(needle)),
    )
    return connections.length || launches.length || (match && !env) ? [{ ...app, connections, launches }] : []
  })
  return (
    <div className="grid min-w-0 gap-4">
      {!project && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-5">
          <SearchField label="Search connections" value={q} onChange={(value) => change("q", value)} />
          <Choice
            label="Environment"
            value={env}
            options={[["", "All environments"], ...environments]}
            onChange={(v) => change("env", v)}
          />
          {(q || env) && <ClearFilters clear={() => setParams({})} />}
        </div>
      )}
      <QueryFeedback query={query} />
      {query.data && !rows.length && (
        <EmptyState message={q ? "No matching connections." : "No connections configured."} />
      )}
      {rows.map((app) => {
        const airflow = (app.integration ?? app.id) === "airflow"
        const configure =
          user?.admin && project && airflow && (app.capabilities?.includes("configure") ?? true)
        return (
          <Card
            id={app.id}
            key={app.id}
            className="min-w-0 gap-3 p-5 shadow-none target:ring-2 target:ring-primary"
          >
            <div className="flex flex-wrap items-center gap-2">
              <ServiceIcon id={app.id} />
              <h3 className="font-semibold">{app.name}</h3>
              {!configure && (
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
              {!project && (app.launches.length > 0 || app.path) && (
                <Pin label={app.name} pinned={pins.has(app.id)} toggle={() => toggle(app.id)} />
              )}
            </div>
            {app.launches.length > 0 && (
              <div className="grid w-full max-w-md grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2">
                {app.launches.map(({ env, url, label }) => {
                  const service = services.find((s) => s.row.service === app.id && s.env === (env || "shared"))
                  return (
                    <div key={env} className="grid content-start gap-2">
                      <Button size="sm" variant="outline" asChild>
                        <a href={url} target="_blank" rel="noopener noreferrer" aria-label={"Open " + label}>
                          Open {env ? env.toUpperCase() : app.name} <ExternalLink />
                        </a>
                      </Button>
                      {service && (
                        <Link className="text-xs text-muted-foreground hover:underline"
                          to={"/infrastructure/services?" + new URLSearchParams({ service: service.row.namespace })}>
                          Pods <StatusBadge status={service.status} />
                        </Link>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
            {configure && project ? (
              <AirflowAccess project={project} check={(env) => <Check project={project} env={env} />} />
            ) : (
              app.connections.length > 0 && (
                <div>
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
          </Card>
        )
      })}
    </div>
  )
}
