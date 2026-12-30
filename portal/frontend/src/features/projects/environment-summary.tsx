import { EnvironmentBadge } from "@/components/common/environment-badge"
import { Link } from "react-router"
import { ProductionSetup, type Environment } from "./production"
import { StatusBadge } from "@/components/common/status-badge"
import { quantity, quotaLabel } from "@/lib/quota"
import { projectUsageQuery, type KubernetesProjectDetail } from "./api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { deploymentQuery, refreshInterval, releaseState } from "../deployments/api"
import { envs, usePipelineHealth, pipelineLink } from "../pipelines/pipeline-api"
import { PendingChanges } from "./pending-changes"
import { matches } from "../pipelines/pipeline-filters"

const labels = ["Status", "CPU", "Memory", "Storage requested", "Pipelines", "Deployments"]
function Resources({
  project,
  production,
  quotas,
  hasPods,
}: {
  project: string
  production: boolean
  hasPods: boolean
  quotas?: KubernetesProjectDetail["quotas"]
}) {
  const query = useDashboardQuery({
    ...projectUsageQuery(project, production),
    enabled: hasPods,
    retry: false,
  })
  const entries = quotas?.find((q) => q.name === "project-capacity")?.entries
  return (
    <>
      {(["cpu", "memory", "storage"] as const).map((key, i) => {
        const entry = entries?.find(
          (e) => e.resource === (key === "storage" ? "requests.storage" : "limits." + key),
        )
        const reading = key === "cpu" ? query.data?.cpu_cores : query.data?.memory_bytes
        const used =
          key === "storage"
            ? quantity(entry?.used)
            : hasPods && !query.error && reading?.status === "available"
              ? reading.value
              : null
        const limit = quantity(entry?.hard)
        return (
          <div key={key} className="flex justify-between gap-2 border-t py-2 tabular-nums">
            <span className="@2xl/main:sr-only">{labels[i + 1]}</span>
            <span className={used != null && limit != null && used >= limit ? "text-warning" : ""}>
              {quotaLabel(key, used ?? null)} / {quotaLabel(key, limit)}
            </span>
          </div>
        )
      })}
    </>
  )
}

export function EnvironmentSummary({
  data,
  production,
  admin,
}: {
  data: KubernetesProjectDetail
  production?: Environment
  admin: boolean
}) {
  const project = data.id
  const query = usePipelineHealth(project)
  const apps = useDashboardQuery({ ...deploymentQuery(project), refetchInterval: refreshInterval })
  const base = "/projects/" + project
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
        className="col-span-full grid gap-x-5 gap-y-3 @2xl/main:gap-y-0 rounded-xl border bg-card p-5 text-sm @2xl/main:grid-cols-[auto_1fr_1fr]"
      >
        <div className="hidden text-muted-foreground @2xl/main:grid @2xl/main:row-span-7 @2xl/main:grid-rows-subgrid">
          <h2 className="text-foreground">Environments</h2>
          {labels.map((label) => (
            <span key={label} className="border-t py-2">
              {label}
            </span>
          ))}
        </div>
        {envs.map((env) => {
          if (env === "prod" && !production?.configured)
            return (
              <div key={env} className="border-t pt-3 @2xl/main:row-span-7 @2xl/main:border-0 @2xl/main:pt-0">
                {production ? <ProductionSetup id={project} admin={admin} /> : "Production · —"}
              </div>
            )
          const current = env === "prod" && production?.configured ? production : data
          const state = "state" in current && current.state !== "Active" ? current.state : current.status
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
            <div key={env} className="grid min-w-0 @2xl/main:row-span-7 @2xl/main:grid-rows-subgrid">
              <Link className="pb-3 font-semibold hover:underline" to={base + "/resources?env=" + env}>
                <EnvironmentBadge environment={env} full />
              </Link>
              <div className="flex justify-between border-t py-2">
                <span className="@2xl/main:sr-only">Status</span>
                <StatusBadge status={state} />
              </div>
              <Resources
                project={project}
                production={env === "prod"}
                quotas={current.quotas}
                hasPods={current.pods?.length !== 0}
              />
              <Link
                className="flex justify-between gap-2 border-t py-2 text-primary hover:underline"
                to={base + "/pipelines?env=" + env + (status ? "&status=" + status : "")}
              >
                <span className="@2xl/main:sr-only">
                  Pipelines<span className="sr-only"> · {env}</span>
                </span>
                <span className={status === "Failed" ? "text-destructive" : ""}>
                  {query.isPending
                    ? "Checking…"
                    : query.error || binding === "Unavailable"
                      ? "Airflow unavailable"
                      : status
                        ? count + " " + status.toLowerCase()
                        : pending
                          ? "Checking…"
                          : count}
                </span>
              </Link>
              <Link
                className="flex justify-between gap-2 border-t py-2 text-primary hover:underline"
                to={base + "/deployments?env=" + env + (alert ? "&status=attention" : "")}
              >
                <span className="@2xl/main:sr-only">
                  Deployments<span className="sr-only"> · {env}</span>
                </span>
                <span className={alert ? "text-warning" : ""}>
                  {apps.error
                    ? "Unavailable"
                    : apps.isPending
                      ? "Checking…"
                      : alert
                        ? alert + " need attention"
                        : releases.length}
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
