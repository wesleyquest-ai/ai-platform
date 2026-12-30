import { Runs } from "./pipeline-runs"

import { ResourceHeader } from "@/components/common/page-toolbar"
import { CopyButton } from "@/components/operations/copy-button"
import { useRecentResource } from "@/hooks/use-recent-resource"
import { PipelineRelease } from "./pipeline-release"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { pipelineBase, pipelineLink, type PipelineItem } from "./pipeline-api"
import { RelativeTime } from "@/components/common/refresh"
import { sessionQuery } from "@/features/auth/api"
import { useQuery } from "@tanstack/react-query"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { ExternalLink } from "lucide-react"
import { apiQuery } from "@/lib/api"
import { QueryFeedback } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"

import { type Health, healthInterval } from "./pipeline-api"
export function PipelineDetail({ item }: { item: PipelineItem }) {
  const user = useQuery(sessionQuery).data?.user
  const { project, dag, environment = "dev" } = item
  const prod = environment === "prod"
  useRecentResource("pipeline", pipelineLink(item))
  const base = pipelineBase(project, environment)
  const catalog = useCatalog(project, environment)
  return (
    <div className="min-w-0 space-y-3">
      <ResourceHeader
        name={dag}
        badge={<EnvironmentBadge environment={environment} full />}
        actions={<CopyButton text={dag} label="Copy DAG ID" />}
      >
        {project}
        {item.health?.checked && <RelativeTime time={Date.parse(item.health.checked)} prefix="Checked " />}
        {item.health?.snapshot?.stamp && (
          <code title={item.health.snapshot.stamp}>DAG {item.health.snapshot.stamp.slice(0, 10)}</code>
        )}
      </ResourceHeader>
      <QueryFeedback query={catalog} />
      {catalog.data &&
        !catalog.error &&
        (catalog.data.dags.includes(dag) ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {(user?.admin || user?.roles?.[project] === "owner") && (
                <PipelineRelease project={project} dag={dag} prod={prod} />
              )}
              {user?.admin && catalog.data.url && (
                <Button size="sm" variant="outline" asChild>
                  <a href={catalog.data.url} target="_blank" rel="noopener noreferrer">
                    Open in Airflow
                    <ExternalLink />
                  </a>
                </Button>
              )}
            </div>
            <Runs
              key={base + dag}
              project={project}
              path={base + "/" + encodeURIComponent(dag) + "/runs"}
              canRun={catalog.data.can_run}
              prod={prod}
              dag={dag}
            />
          </>
        ) : (
          <p role="alert">Pipeline unavailable in this environment.</p>
        ))}
    </div>
  )
}
export function useCatalog(project: string | undefined, env: string) {
  const user = useQuery(sessionQuery).data?.user
  const base = pipelineBase(project ?? "", env)
  return useDashboardQuery({
    ...apiQuery<{
      dags: string[]
      can_run: boolean
      url?: string
      connected?: boolean
      health?: Record<string, Health>
    }>(base + "?health=true", [
      "pipeline-summary",
      base,
      user?.id,
      user?.admin,
      user?.roles?.[project ?? ""],
    ]),
    enabled: !!project,
    refetchInterval: (q) => healthInterval(Object.values(q.state.data?.health ?? {})),
    staleTime: 15000,
    retry: false,
  })
}
