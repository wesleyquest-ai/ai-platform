import { DemoOverview } from "./demo-overview"
import { canManageServices, hasWorkspaceRole } from "@/config/navigation"
import { usePipelineHealth, pipelineLink } from "../pipelines/pipeline-api"
import { useRecentResource } from "@/hooks/use-recent-resource"
import { MyProjects } from "./my-projects"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { ClusterSummary, UsageTimestamp } from "./cluster-summary"
import { QueryFeedback } from "@/components/common/feedback"
import { ProjectAction } from "@/components/common/project-action"
import { mineQuery, workspaceIssue } from "../workspaces/api"
import { WorkspaceSummary } from "./workspace-summary"
import { OverviewAttention } from "./attention"
import { deploymentSummaryQuery, refreshInterval } from "../deployments/api"
import { sessionQuery } from "../auth/api"
import { RecentOperations } from "../activity/recent-operations"
import { Shortcuts } from "./shortcuts"
import { useQuery } from "@tanstack/react-query"
import { FolderKanban, CircleCheck, TriangleAlert } from "lucide-react"
import { Link } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { Card, CardHeader, CardTitle } from "@/components/ui/card"
import { metrics, Utilization } from "../infrastructure/utilization"
import { attentionStatuses, projectsQuery } from "@/features/projects/api"
import { ProjectTable, type ProjectUsage } from "@/features/projects/project-table"
import { overviewUsageQuery } from "./api"

function OverviewProjects({
  query,
  usage,
  attention,
}: {
  attention: number
  usage?: ProjectUsage
  query: ReturnType<typeof useProjects>
}) {
  const items = query.data?.items
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
      <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
        <CardTitle>
          <h2>{query.data?.demo ? "Project health" : "Projects"}</h2>
        </CardTitle>
        {items && (
          <section aria-label="Project summary" className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {[
              { icon: FolderKanban, title: "All projects", path: "/projects", count: items.length },
              {
                icon: TriangleAlert,
                title: "Needs attention",
                path: "/projects?status=attention",
                count: attention,
              },
              {
                icon: CircleCheck,
                title: "Healthy",
                path: "/projects?status=Healthy",
                count: items.filter((p) => p.status === "Healthy").length,
              },
            ].map(({ title, count, path, icon: Icon }) => (
              <Link
                to={path}
                key={title}
                className="focus-ring flex items-center gap-1.5 rounded py-1 text-xs hover:underline"
              >
                <span className="flex min-w-0 items-center gap-2 font-medium text-muted-foreground">
                  <Icon aria-hidden className="size-4 shrink-0" />
                  <span>{title}</span>
                </span>
                <strong
                  className={`font-semibold tabular-nums ${Icon === TriangleAlert && count ? "text-warning" : ""}`}
                >
                  {count}
                </strong>
              </Link>
            ))}
          </section>
        )}
      </CardHeader>
      <QueryFeedback query={query} />
      {query.data && <ProjectTable projects={query.data} usage={usage} preview />}
    </Card>
  )
}

function useProjects() {
  return useDashboardQuery(projectsQuery)
}

export function Overview() {
  const projects = useProjects()
  const items = projects.data?.items
  const user = useQuery(sessionQuery).data?.user
  const live = projects.data?.demo === false
  const admin = live && !!user?.admin
  const personal = live && !admin
  const hasProjects = !!items?.length
  const showSummary = live && (admin || hasProjects)
  const lastPipeline = useRecentResource("pipeline")
  const focus = lastPipeline?.match(/^\/projects\/([a-z0-9-]+)\/pipelines\?(.+)$/)
  const dag = focus && new URLSearchParams(focus[2]).get("dag")
  const pipelines = usePipelineHealth(
    "",
    "",
    showSummary,
    "overview",
    focus && dag && dag.length <= 250 ? new URLSearchParams({ source: focus[1], dag }) : undefined,
  )
  const recentPipeline = pipelines.isError
    ? undefined
    : (pipelines.data?.selected ?? pipelines.data?.items)?.find((item) => pipelineLink(item) === lastPipeline)
  const usage = useDashboardQuery({
    ...overviewUsageQuery,
    enabled: showSummary,
    refetchInterval: (query) => (query.state.data?.status === "disabled" ? false : dashboardRefreshMs),
  })
  const data = usage.data?.status === "live" ? usage.data : null
  const mine = data?.membership
  const deployments = useDashboardQuery({
    ...deploymentSummaryQuery,
    enabled: showSummary,
    refetchInterval: refreshInterval,
  })
  const attention = items?.filter((p) => attentionStatuses.has(p.status)).length ?? 0
  const managed = items?.filter((p) => canManageServices(user, p.id)) ?? []
  const eligible = items?.filter((item) => hasWorkspaceRole(user, item.id)) ?? []
  const personalWorkspaces = useDashboardQuery({
    ...mineQuery,
    enabled: !!live && !!user && eligible.length > 0,
  })
  const workspaceIssues = eligible.reduce(
    (n, p) => n + (personalWorkspaces.data?.projects[p.id]?.items.filter(workspaceIssue).length ?? 0),
    0,
  )
  const workspace = live && user && eligible.length > 0 && (
    <WorkspaceSummary
      query={personalWorkspaces}
      key={user.id}
      userId={user.id}
      eligible={eligible}
      managed={managed}
    />
  )

  const shortcuts = (
    <div className="flex flex-wrap items-center gap-2 empty:hidden">
      {showSummary && user && projects.data && (
        <Shortcuts
          projects={projects.data}
          pipeline={recentPipeline}
          deployments={deployments.isError ? undefined : deployments.data}
        />
      )}
    </div>
  )
  return (
    <>
      <PageHeading
        title="Overview"
        demo={!!projects.data?.demo}
        action={<Refresh updated={projects.dataUpdatedAt} />}
      />
      {showSummary && (
        <OverviewAttention
          pipelines={pipelines}
          administrator={admin}
          workspaceIssues={workspaceIssues}
          projects={items ?? []}
          problemCount={attention}
          deployments={deployments.data}
          readings={personal ? data?.projects : undefined}
        />
      )}
      {personal && shortcuts}
      {personal && workspace}
      {personal && !eligible.length && managed.length > 0 && (
        <div>
          <ProjectAction projects={managed} action="service" />
        </div>
      )}
      {admin && <ClusterSummary usage={usage} />}

      {admin && shortcuts}
      <div
        className={
          showSummary
            ? "grid min-w-0 items-start gap-4 @5xl/main:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
            : "grid min-w-0"
        }
      >
        <div className="grid min-w-0 gap-3">
          {items?.length === 0 ? (
            <Card className="gap-2 p-5 shadow-none">
              <CardTitle>{admin ? "No projects yet" : "No assigned projects"}</CardTitle>
              {admin ? (
                <Link className="text-sm text-primary underline" to="/projects/new">
                  Create a project
                </Link>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Ask a project owner for access. Workspaces require the developer or owner role.
                </p>
              )}
            </Card>
          ) : personal && projects.data ? (
            <>
              <QueryFeedback query={projects} />
              <MyProjects
                deployments={deployments.data}
                projects={projects.data}
                resources={data?.projects}
              />
            </>
          ) : (
            <OverviewProjects attention={attention} query={projects} usage={data?.projects} />
          )}
          {personal && hasProjects && <QueryFeedback query={usage} />}
          {personal && hasProjects && data && !!Object.keys(data.projects ?? {}).length && (
            <UsageTimestamp time={data.evaluated_at} />
          )}
        </div>
        {showSummary && <RecentOperations />}
      </div>
      {showSummary && data && mine && mine.project_count > 1 && (
        <details className="rounded-lg border bg-card p-4">
          <summary className="cursor-pointer text-sm font-medium">
            My resource usage · {mine.project_count} projects · combined limits
          </summary>
          <div className="my-4 grid gap-4 @3xl/main:grid-cols-2">
            {metrics.map((metric) => (
              <Utilization large key={metric.key} metric={metric} usage={mine.usage} limit={mine.limits} />
            ))}
          </div>
          <UsageTimestamp time={data.evaluated_at} />
        </details>
      )}
      {admin && workspace}
      {projects.data?.demo && <DemoOverview />}
    </>
  )
}
