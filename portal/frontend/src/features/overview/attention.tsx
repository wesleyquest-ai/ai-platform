import { usePipelineHealth } from "../projects/pipeline-api"
import { pipelineRows } from "../projects/pipeline-filters"
import { activityQuery } from "@/components/operations/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { TriangleAlert } from "lucide-react"
import { Link } from "react-router"
import { attention, failed, type Release } from "../deployments/api"
import type { ComputeResources } from "../infrastructure/api"
import { metrics } from "../infrastructure/utilization"

type Project = { id: string; name: string }
type Reading = { usage: ComputeResources; limits: ComputeResources }

export function OverviewAttention({
  workspaceIssues,
  projects,
  problemCount,
  deployments,
  readings,
}: {
  workspaceIssues: number
  projects: Project[]
  problemCount: number
  deployments?: Release[]
  readings?: Record<string, Reading>
}) {
  const pipelines = usePipelineHealth()
  const failures = useDashboardQuery({
    ...activityQuery("resource=pipeline&hours=24&status=Failed"),
    retry: false,
  })
  const issues = deployments?.filter(attention) ?? []
  const links: { to: string; label: string }[] = []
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
  if (states.rows.length)
    links.push({
      to: "/pipelines?status=Failed",
      label: states.rows.length + (states.rows.length === 1 ? " pipeline" : " pipelines") + " · Latest run failed",
    })
  if (pipelines.data?.unavailable.length || states.options.some((o) => o.value === "Unavailable" && o.count))
    links.push({ to: "/pipelines", label: "Check pipeline connections" })
  const count = failures.data?.counts?.failed
  if (count)
    links.push({
      to: "/activity?resource=pipeline&hours=24&status=Failed",
      label: count + " failed portal pipeline " + (count === 1 ? "operation" : "operations") + " · Last 24h",
    })
  if (problemCount)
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
      to: "/deployments?" + new URLSearchParams({ env: release.environment, release: release.application }),
      label: [release.project, release.service, release.environment, reason].join(" · "),
    })
  } else if (issues.length) {
    links.push({ to: "/deployments?status=attention", label: "Review " + issues.length + " deployments" })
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
          </Link>
        ))}
      </div>
    </section>
  )
}
