import { useDashboardQuery } from "@/lib/dashboard-query"
import { Link } from "react-router"
import { useRecentResource } from "@/hooks/use-recent-resource"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import type { Release } from "../deployments/api"
import { apiQuery } from "@/lib/api"
import { type PipelineItem, pipelineLink } from "../pipelines/pipeline-api"
import { recentWorkspace } from "../workspaces/use-workspace-change"
import type { Mine } from "../workspaces/api"

export function ContinueWorking({
  user,
  deployments,
  mine,
}: {
  user: string
  deployments?: Release[]
  mine?: Mine
}) {
  const lastPipeline = useRecentResource("pipeline")
  const lastRelease = useRecentResource("deployment")
  const project = lastPipeline?.split("/")[2]
  const catalog = useDashboardQuery({
    ...apiQuery<{ items: PipelineItem[] }>("/pipelines?env=all&project=" + encodeURIComponent(project ?? "")),
    enabled: !!project,
    staleTime: 0,
    retry: false,
  })
  const dag =
    catalog.isFetchedAfterMount &&
    !catalog.error &&
    catalog.data?.items.find((item) => pipelineLink(item) === lastPipeline)
  const service = deployments?.find((r) => r.application === lastRelease)
  const last = recentWorkspace(user)
  const links: { label: string; project: string; name: string; to: string; env?: string }[] = []
  if (mine?.enabled && last)
    for (const [project, inventory] of Object.entries(mine.projects)) {
      const w = inventory?.items.find((item) => project + "/" + item.id === last)
      if (w)
        links.push({
          label: "Workspace",
          project,
          name: w.name,
          to: "/workspaces?" + new URLSearchParams({ project, workspace: w.id }),
        })
    }
  if (dag)
    links.push({
      label: "Pipeline",
      project: dag.project,
      name: dag.dag,
      env: dag.environment,
      to: pipelineLink(dag),
    })
  if (service)
    links.push({
      label: "Deployment",
      project: service.project,
      name: service.service,
      env: service.environment,
      to:
        "/deployments?" +
        new URLSearchParams({
          project: service.project,
          env: service.environment,
          release: service.application,
        }),
    })
  if (!links.length) return null
  return (
    <section aria-label="Continue working" className="space-y-2">
      <h2 className="text-sm font-medium">Continue working</h2>
      <div className="flex flex-wrap gap-2">
        {links.map((l) => (
          <Link
            key={l.label}
            to={l.to}
            className="focus-ring flex min-w-0 max-w-full items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
          >
            <span className="min-w-0">
              <span className="block truncate text-xs text-muted-foreground">
                {l.label} · {l.project}
              </span>
              <strong className="block truncate">{l.name}</strong>
            </span>
            {l.env && <EnvironmentBadge environment={l.env} />}
          </Link>
        ))}
      </div>
    </section>
  )
}
