import type { usePipelineHealth } from "../pipelines/pipeline-api"
import { pipelineRows } from "../pipelines/pipeline-filters"
import { activityQuery } from "@/components/operations/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { TriangleAlert } from "lucide-react"
import { Link } from "react-router"
import { attention, failed, type ReleaseSummary } from "../deployments/api"
import type { ComputeResources } from "../infrastructure/api"
import { metrics } from "../infrastructure/utilization"

type Project = { id: string; name: string }
type Reading = { usage: ComputeResources; limits: ComputeResources }

export function OverviewAttention({
  administrator,pipelines,
  workspaceIssues,
  projects,
  problemCount,
  deployments,
  readings,
}: {
  administrator: boolean; pipelines:ReturnType<typeof usePipelineHealth>
  workspaceIssues: number
  projects: Project[]
  problemCount: number
  deployments?: ReleaseSummary[]
  readings?: Record<string, Reading>
}) {

  const failures = useDashboardQuery({
    ...activityQuery("resource=pipeline&hours=24&status=Failed"),
    retry: false,
  })
  const issues = deployments?.filter(attention) ?? []
  const links: { to: string; label: string; production?: number }[] = []
  if (workspaceIssues)
    links.push({
      to: "/workspaces?state=attention",
      label:
        workspaceIssues +
        " " +
        (workspaceIssues === 1 ? "workspace needs" : "workspaces need") +
        " attention · Troubleshoot",
    })
  const states = pipelineRows(pipelines.data?.items ?? [], "", "", "", "Failed", "")
  const failedCount = pipelines.data?.counts?.Failed ?? states.rows.length
  if (pipelines.isError) links.push({ to: "/pipelines", label: "Pipeline status unavailable" })
  else if (failedCount)
    links.push({
      to: "/pipelines?status=Failed",
      production: pipelines.data?.prod_failed,
      label: failedCount + (failedCount === 1 ? " pipeline" : " pipelines") + " · Latest run failed",
    })
  if (
    !pipelines.isError &&
    (pipelines.data?.counts?.Unavailable ||
      pipelines.data?.unavailable.length ||
      states.options.some((o) => o.value === "Unavailable" && o.count))
  )
    links.push({ to: administrator?"/infrastructure/connections":"/pipelines", label: "Check pipeline connections" })
  const count = failures.data?.counts?.failed
  if (count)
    links.push({
      to: "/activity?resource=pipeline&hours=24&status=Failed",
      label: count + " failed portal pipeline " + (count === 1 ? "operation" : "operations") + " · Last 24h",
    })
  if (problemCount && !administrator)
    links.push({
      to: "/projects?status=attention",
      label: problemCount === 1 ? "Review 1 project" : "Review " + problemCount + " projects",
    })
  if (issues.length === 1) {
    const release = issues[0]
    const reason = failed(release)
      ? "Last sync failed"
      : release.sync !== "Synced"
        ? release.sync
        : release.health === "Healthy"
          ? "Not all replicas ready"
          : release.health
    links.push({
      production: Number(release.environment === "prod"),
      to: "/deployments?" + new URLSearchParams({ env: release.environment, release: release.application }),
      label: [release.project, release.service, release.environment==="prod" ? null : release.environment, reason].filter(Boolean).join(" · "),
    })
  } else if (issues.length) {
    links.push({
      production: issues.filter((r) => r.environment === "prod").length,
      to: "/deployments?status=attention",
      label: "Review " + issues.length + " deployments",
    })
  }
  for (const project of projects) {
    const reading = readings?.[project.id]
    if (!reading) continue
    const atLimit = metrics.filter(({ key }) => {
      const used = reading.usage[key],
        limit = reading.limits[key]
      return limit != null && limit > 0 && used != null && used >= limit
    })
    if (atLimit.length)
      links.push({
        to: "/projects/" + encodeURIComponent(project.id) + "/resources?env=dev",
        label:
          project.name +
          " · Development " +
          atLimit.map((m) => m.title).join(" and ") +
          " at limit · Review usage",
      })
  }
  links.sort((a, b) => Number(!!b.production) - Number(!!a.production))
  if (!links.length) return null
  return (
    <section
      aria-label="Needs attention"
      className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-warning/40 bg-warning-subtle px-4 py-3 text-sm"
    >
      <span className="flex items-center gap-2 font-semibold text-warning">
        <TriangleAlert className="size-4" />
        Needs attention
      </span>
      <div role="status" className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">
        {links.map((link) => (
          <Link
            key={link.to}
            className="focus-ring underline underline-offset-4 [overflow-wrap:anywhere]"
            to={link.to}
          >
            {link.label}
            {!!link.production && (
              <strong className="ml-1 rounded bg-environment-prod-subtle px-1.5 py-0.5 text-xs text-environment-prod">{link.production} in PROD</strong>
            )}
          </Link>
        ))}
      </div>
    </section>
  )
}
