import { Link } from "react-router"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { deploymentQuery, refreshInterval, releaseState } from "../deployments/api"
import { envs, usePipelineHealth, pipelineLink } from "./pipeline-api"
import { PendingChanges } from "../projects/pending-changes"
import { matches } from "./pipeline-filters"

export function PipelineLinks({ project }: { project: string }) {
  const query = usePipelineHealth(project)
  const apps = useDashboardQuery({ ...deploymentQuery(project), refetchInterval: refreshInterval })
  const base = "/projects/" + project
  const columns = envs.filter(
    (env) =>
      env === "dev" ||
      query.data?.bindings?.some((b) => b.environment === env) ||
      apps.data?.some((r) => r.environment === env) ||
      query.data?.items.some((i) => i.environment === env),
  )
  if (
    !query.data?.items.length &&
    !query.data?.unavailable.length &&
    !query.data?.bindings?.some((b) => b.status !== "Not connected") &&
    !apps.data?.length
  ) {
    if (query.isPending || apps.isPending) return null
    if (query.error || apps.error)
      return (
        <p role="status" className="col-span-full text-sm text-warning">
          Environment summary unavailable.{" "}
          <Link className="underline" to={base + "/activity"}>
            View activity
          </Link>
        </p>
      )
    return (
      <section className="col-span-full rounded-lg border bg-card p-4 text-sm">
        <h3 className="font-semibold">Get started</h3>
        <p className="mt-1 text-muted-foreground">
          Review project capacity before starting your first workload.
        </p>
        <Link className="mt-2 inline-block text-primary underline" to={base + "/resources?env=dev"}>
          View development resources
        </Link>
      </section>
    )
  }
  const issues = [
    ...(query.error ? [] : (query.data?.items ?? []))
      .filter((i) => matches(i, "Failed") || matches(i, "Unavailable"))
      .map((i) => ({
        env: i.environment ?? "dev",
        name: i.dag,
        label: matches(i, "Failed") ? "Failed run" : "Check pipeline",
        to: pipelineLink(i),
      })),
    ...(apps.error ? [] : (apps.data ?? []))
      .filter((r) => releaseState(r) === "attention")
      .map((r) => ({
        env: r.environment,
        name: r.service,
        label: "Check deployment",
        to: base + "/deployments?" + new URLSearchParams({ env: r.environment, release: r.application }),
      })),
  ].sort((a, b) => Number(b.env === "prod") - Number(a.env === "prod"))
  return (
    <>
      {issues.length > 0 && (
        <section
          aria-label="Needs attention"
          className="col-span-full rounded-xl border border-warning/40 bg-warning-subtle p-4 text-sm"
        >
          <h3 className="mb-2 font-semibold">Needs attention · {issues.length}</h3>
          {issues.slice(0, 4).map((i) => (
            <Link key={i.to} className="flex flex-wrap items-center gap-2 py-1 hover:underline" to={i.to}>
              <EnvironmentBadge environment={i.env} />
              <strong className="min-w-0 break-all">{i.name}</strong>
              <span className="ml-auto">{i.label} →</span>
            </Link>
          ))}
          {issues.length > 4 && (
            <details>
              <summary className="cursor-pointer py-1">Show {issues.length - 4} more</summary>
              {issues.slice(4).map((i) => (
                <Link key={i.to} className="block break-all py-1 hover:underline" to={i.to}>
                  {i.env.toUpperCase()} · {i.name} · {i.label}
                </Link>
              ))}
            </details>
          )}
        </section>
      )}
      <section
        aria-label="Environment summary"
        className="col-span-full grid gap-4 rounded-xl border bg-card p-4 text-sm @2xl/main:grid-cols-2"
      >
        {columns.map((env) => {
          const rows = query.data?.items.filter((i) => (i.environment ?? "dev") === env) ?? []
          const status = ["Failed", "Unavailable", "Running", "Paused"].find((v) =>
            rows.some((i) => matches(i, v)),
          )
          const count = status ? rows.filter((i) => matches(i, status)).length : rows.length
          const binding = query.data?.bindings?.find((b) => b.environment === env)?.status
          const releases = apps.data?.filter((r) => r.environment === env) ?? []
          const alert = releases.filter((r) => releaseState(r) === "attention").length
          const pending = rows.some((i) => i.health && !i.health.checked)
          return (
            <div key={env} className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <EnvironmentBadge environment={env} />
                <span className="text-xs text-muted-foreground">
                  Airflow ·{" "}
                  {query.error ? "Unavailable" : (binding ?? (rows.length ? "Configured" : "Not connected"))}
                </span>
              </div>
              <Link
                className="flex justify-between gap-2 hover:underline"
                to={base + "/pipelines?env=" + env + (status ? "&status=" + status : "")}
              >
                Pipelines
                <span className={status === "Failed" ? "text-destructive" : ""}>
                  {query.error || binding === "Unavailable"
                    ? "Unavailable"
                    : status
                      ? count + " " + status.toLowerCase()
                      : pending
                        ? "Checking…"
                        : count + " registered"}
                </span>
              </Link>
              <Link
                className="flex justify-between gap-2 hover:underline"
                to={base + "/deployments?env=" + env + (alert ? "&status=attention" : "")}
              >
                Deployments
                <span className={alert ? "text-warning" : ""}>
                  {apps.error
                    ? "Unavailable"
                    : apps.isPending
                      ? "Checking…"
                      : alert
                        ? alert + " need attention"
                        : releases.length + " total"}
                </span>
              </Link>
            </div>
          )
        })}
        {((query.data && !query.error) || (apps.data && !apps.error)) && (
          <PendingChanges
            project={project}
            items={query.error ? [] : (query.data?.items ?? [])}
            releases={apps.error ? [] : (apps.data ?? [])}
            production={
              query.data?.bindings?.some(
                (b) => b.environment === "prod" && ["Configured", "No pipelines"].includes(b.status),
              ) ?? false
            }
          />
        )}
      </section>
    </>
  )
}
