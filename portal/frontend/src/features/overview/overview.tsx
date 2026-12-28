import { useState } from "react"
import { canManageServices, hasWorkspaceRole } from "@/config/navigation"
import { usePipelineHealth,pipelineLink } from "../pipelines/pipeline-api"
import { useRecentResource } from "@/hooks/use-recent-resource"
import { ContinueWorking } from "./continue-working"
import { MyProjects } from "./my-projects"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { ProjectAction } from "@/components/common/project-action"
import {mineQuery,workspaceIssue} from "../workspaces/api"
import { WorkspaceSummary } from "./workspace-summary"
import { OverviewAttention } from "./attention"
import { deploymentQuery, refreshInterval } from "../deployments/api"
import { DeploymentSummary } from "../deployments/recent-deployments"
import { UsageHistory } from "@/components/charts/usage-history"
import { sessionQuery } from "../auth/api"
import { RecentOperations } from "../activity/recent-operations"
import { Shortcuts,ServiceSummary } from "./shortcuts"
import { useQuery } from "@tanstack/react-query"
import { ArrowRight, ArrowUpRight, FolderKanban, CircleCheck, TriangleAlert } from "lucide-react"
import { Link } from "react-router"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Badge } from "@/components/ui/badge"
import { Refresh } from "@/components/common/refresh"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { metrics, Utilization } from "../infrastructure/utilization"
import { projectsQuery } from "@/features/projects/api"
import { ProjectTable,type ProjectUsage } from "@/features/projects/projects"
import { activitiesQuery, overviewUsageQuery, servicesQuery } from "./api"
import { ResourceTrend } from "./resource-panel"

const activityTime = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false,
})

function OverviewProjects({ query, usage }: { usage?:ProjectUsage; query: ReturnType<typeof useProjects> }) {
  const projectCount = query.data?.items.length

  return <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>{query.data?.demo ? "Project health" : "Projects"}</h2></CardTitle>
      <CardDescription>
        {projectCount === undefined ? "Project namespaces and workload status" : (
          <>{projectCount} {projectCount === 1 ? "project" : "projects"} · {query.data?.demo ? "Demo data" : "Kubernetes"}</>
        )}
      </CardDescription>
      <CardAction>
        <Button variant="ghost" size="sm" asChild>
          <Link to="/projects">All projects <ArrowRight aria-hidden="true" /></Link>
        </Button>
      </CardAction>
    </CardHeader>
    <QueryFeedback query={query} />
    {query.data && <ProjectTable projects={query.data} usage={usage} preview />}
  </Card>
}

function RecentActivity() {
  const query = useDashboardQuery(activitiesQuery)
  return <Card className="min-w-0 gap-0 py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>Recent activity</h2></CardTitle>
      <CardDescription>Pipeline, model, and workspace events</CardDescription>
      {query.data?.demo && <CardAction><Badge variant="outline">Demo data</Badge></CardAction>}
    </CardHeader>
    <QueryFeedback query={query} />
    {query.data?.items.length === 0 && <EmptyState message="No recent activity." />}
    <CardContent className="px-4 sm:px-5">
      <ul className="divide-y">
        {query.data?.items.map(event => <li key={event.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{event.title}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {event.project} · <time dateTime={event.occurred_at}>{activityTime.format(new Date(event.occurred_at))} UTC</time>
            </p>
          </div>
          <StatusBadge status={event.status} />
        </li>)}
      </ul>
    </CardContent>
  </Card>
}

function PlatformServices() {
  const query = useDashboardQuery(servicesQuery)
  return <Card className="min-w-0 gap-0 py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>Platform services</h2></CardTitle>
      <CardDescription>Integration status</CardDescription>
      {query.data?.demo && <CardAction><Badge variant="outline">Demo data</Badge></CardAction>}
    </CardHeader>
    <QueryFeedback query={query} />
    {query.data?.items.length === 0 && <EmptyState message="No services available." />}
    <CardContent className="p-3 sm:p-4">
      <ul className="grid gap-2 @xl/main:grid-cols-2 @4xl/main:grid-cols-3">
        {query.data?.items.map(service => <li key={service.name} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md bg-background px-3 py-2.5">
          <div className="min-w-0">
            {service.url
              ? <a className="focus-ring inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                  href={service.url} target="_blank" rel="noreferrer">{service.name}<ArrowUpRight className="size-3" aria-hidden="true" /></a>
              : <p className="text-sm font-medium">{service.name}</p>}
            <p className="text-xs text-muted-foreground">{service.category}</p>
          </div>
          <StatusBadge status={service.status} />
        </li>)}
      </ul>
    </CardContent>
  </Card>
}

function UsageTimestamp({ time }: { time: string }) {
  return <p className="text-xs text-muted-foreground">CPU 5m average · Memory working set · Evaluated {new Date(time).toLocaleString("en")}</p>
}

function useProjects() {
  return useDashboardQuery(projectsQuery)
}

export function Overview() {
  const [historyOpen,setHistoryOpen]=useState(false)
  const projects = useProjects()
  const items = projects.data?.items
  const user=useQuery(sessionQuery).data?.user
  const live = projects.data?.demo === false
  const admin = live && !!user?.admin
  const personal = live && !admin
  const hasProjects = !!items?.length
  const showSummary = live && (admin || hasProjects)
  const lastPipeline=useRecentResource("pipeline")
  const focus=lastPipeline?.match(/^\/projects\/([a-z0-9-]+)\/pipelines\?(.+)$/)
  const dag=focus && new URLSearchParams(focus[2]).get("dag")
  const pipelines=usePipelineHealth("","",showSummary,"overview",focus && dag && dag.length<=250 ? new URLSearchParams({source:focus[1],dag}) : undefined)
  const recentPipeline=pipelines.isError ? undefined : (pipelines.data?.selected ?? pipelines.data?.items)?.find(item=>pipelineLink(item)===lastPipeline)
  const usage = useDashboardQuery({
    ...overviewUsageQuery, enabled: showSummary,
    refetchInterval: query => query.state.data?.status === "disabled" ? false : dashboardRefreshMs,
  })
  const data = usage.data?.status === "live" ? usage.data : null
  const mine = data?.membership
  const deployments = useDashboardQuery({ ...deploymentQuery(), enabled: showSummary, refetchInterval: refreshInterval })
  const attention = items?.filter(p => ["Unavailable", "Needs attention", "Provisioning"].includes(p.status)).length ?? 0
  const managed = items?.filter(p => canManageServices(user,p.id)) ?? []
  const eligible = items?.filter(item => hasWorkspaceRole(user, item.id)) ?? []
  const personalWorkspaces=useDashboardQuery({...mineQuery,enabled:!!live && !!user && eligible.length>0})
  const workspaceIssues=eligible.reduce((n,p)=>n+(personalWorkspaces.data?.projects[p.id]?.items.filter(workspaceIssue).length??0),0)
  const workspace = live && user && eligible.length > 0 &&
    <WorkspaceSummary query={personalWorkspaces} key={user.id} userId={user.id} eligible={eligible} managed={managed} />

  const shortcuts = <>
    {showSummary && user && <ContinueWorking pipeline={recentPipeline} user={user.id} deployments={deployments.isError ? undefined : deployments.data} mine={eligible.length && !personalWorkspaces.isError ? personalWorkspaces.data : undefined} />}
    {live && projects.data && <Shortcuts projects={projects.data}/>}
  </>
  return <>
    <PageHeading title="Overview" demo={!!projects.data?.demo}
      action={<Refresh updated={projects.dataUpdatedAt} />} />
    {showSummary && <OverviewAttention pipelines={pipelines} administrator={admin} workspaceIssues={workspaceIssues} projects={items ?? []} problemCount={attention}
      deployments={deployments.data} readings={personal ? data?.projects : undefined} />}
    {admin && <nav aria-label="Platform actions" className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-4 text-sm font-medium">
      <h2 className="mr-auto text-base font-semibold">Platform</h2>
      <Link className="underline" to="/infrastructure/allocation">Plan capacity</Link>
      <Link className="underline" to="/activity?section=statistics">Statistics</Link>
      <Link className="underline" to="/audit">Audit logs</Link>
    </nav>}
    {personal && shortcuts}
    {personal && workspace}
    {personal && !eligible.length && managed.length > 0 && <div><ProjectAction projects={managed} action="service" /></div>}
    {items && !personal && <section aria-label="Project summary" className="grid gap-2 sm:grid-cols-3 sm:gap-4">
      {[
        { icon:FolderKanban, title: "Projects", path: "/projects", count: items.length },
        { icon:TriangleAlert, title: "Projects needing attention", path: "/projects?status=attention", count: attention },
        { icon:CircleCheck, title: "Healthy projects", path: "/projects?status=Healthy", count: items.filter(p => p.status === "Healthy").length },
      ].map(({ title, count, path, icon:Icon }) => <Link to={path} key={title} className="focus-ring flex items-center justify-between gap-2 rounded-xl border bg-card p-3 hover:bg-muted/50 sm:p-4">
        <span className="flex min-w-0 items-center gap-2.5 text-sm font-medium text-muted-foreground">
          <Icon aria-hidden className="size-5 shrink-0" />
          <span>{title}</span>
        </span>
        <strong className={`text-2xl font-semibold tracking-tight sm:text-3xl ${Icon === TriangleAlert && count ? "text-warning" : ""}`}>{count}</strong>
      </Link>)}
    </section>}
    {admin && <>
      <QueryFeedback query={usage} />
      <section aria-label="Cluster overview" className="grid items-start gap-4 @4xl/main:grid-cols-2">
        {data ? <Card className="gap-4 p-5">
          <h2><Link className="flex items-center justify-between hover:underline" to="/infrastructure">
            Cluster usage <ArrowUpRight className="size-4 text-muted-foreground" />
          </Link></h2>
          <p className="text-sm text-muted-foreground">Usage / allocatable</p>
          {metrics.map(metric => <Utilization key={metric.key} metric={metric} usage={data.usage} limit={data.allocatable} />)}
          <UsageTimestamp time={data.evaluated_at} />
        </Card> : usage.data?.status === "disabled" && <EmptyState message="Live usage metrics are disabled." />}
        <ServiceSummary />
      </section>
    </>}

    {admin && <h2 className="border-t pt-4 text-base font-semibold">My work</h2>}
    {admin && shortcuts}
    {items?.length===0 ? <Card className="gap-2 p-5 shadow-none">
      <CardTitle>{admin?"No projects yet":"No assigned projects"}</CardTitle>
      {admin?<Link className="text-sm text-primary underline" to="/projects/new">Create a project</Link>
        :<p className="text-sm text-muted-foreground">Ask a project owner for access. Workspaces require the developer or owner role.</p>}
    </Card> : personal && projects.data ? <>
      <QueryFeedback query={projects} />
      <MyProjects deployments={deployments.data} projects={projects.data} resources={data?.projects} />
    </> : <OverviewProjects query={projects} usage={data?.projects} />}
    {personal && hasProjects && <QueryFeedback query={usage} />}
    {personal && hasProjects && data && !!Object.keys(data.projects ?? {}).length && <UsageTimestamp time={data.evaluated_at} />}
    {showSummary && <section className="grid min-w-0 items-start gap-4 @4xl/main:grid-cols-2" aria-label="Recent work">
      <RecentOperations />
      <DeploymentSummary query={deployments} />
    </section>}
    {showSummary && data && mine && (mine.project_count > 1 || (admin && mine.project_count === 1)) && <details className="rounded-lg border bg-card p-4">
      <summary className="cursor-pointer text-sm font-medium">My resource usage · {mine.project_count} {mine.project_count === 1 ? "project" : "projects"} · combined limits</summary>
      <div className="my-4 grid gap-4 @3xl/main:grid-cols-2">
        {metrics.map(metric => <Utilization large key={metric.key} metric={metric} usage={mine.usage} limit={mine.limits} />)}
      </div>
      <UsageTimestamp time={data.evaluated_at} />
    </details>}
    {admin && <>
      {data && <details onToggle={event=>setHistoryOpen(event.currentTarget.open)} className="rounded-xl border bg-card p-4"><summary className="cursor-pointer font-medium">Cluster usage history</summary>{historyOpen && <UsageHistory/>}</details>}
      {workspace}
    </>}
    {projects.data?.demo && <>
      <div className="grid items-start gap-4 @3xl/main:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ResourceTrend />
        <RecentActivity />
      </div>
      <PlatformServices />
    </>}
  </>
}
