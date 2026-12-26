import { hasWorkspaceRole } from "@/config/navigation"
import { WorkspaceSummary } from "../projects/workspaces"
import { RecentDeployments } from "../projects/deployments"
import { UsageHistory } from "@/components/charts/usage-history"
import { sessionQuery } from "../auth/api"
import { RecentOperations } from "../activity/recent-operations"
import { Shortcuts,ServiceSummary } from "./shortcuts"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { ArrowRight, ArrowUpRight, FolderKanban, CircleCheck, TriangleAlert } from "lucide-react"
import { Link } from "react-router"
import { EmptyState, ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Badge } from "@/components/ui/badge"
import { Refresh } from "@/components/common/refresh"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { metrics, Utilization } from "../infrastructure/utilization"
import { projectsQuery } from "@/features/projects/api"
import { ProjectTable } from "@/features/projects/projects"
import { useProjectResources } from "../projects/project-resources"
import { activitiesQuery, servicesQuery } from "./api"
import { ResourceTrend } from "./resource-panel"

const activityTime = new Intl.DateTimeFormat("en", {
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false,
})

function OverviewProjects({ query }: { query: ReturnType<typeof useProjects> }) {
  const projectCount = query.data?.items.length

  return <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>Project health</h2></CardTitle>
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
    {query.isPending && <LoadingState />}
    {query.isError && !query.data && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {query.data && <ProjectTable projects={query.data} preview />}
  </Card>
}

function RecentActivity() {
  const query = useQuery(activitiesQuery)
  return <Card className="min-w-0 gap-0 py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>Recent activity</h2></CardTitle>
      <CardDescription>Pipeline, model, and workspace events</CardDescription>
      {query.data?.demo && <CardAction><Badge variant="outline">Demo data</Badge></CardAction>}
    </CardHeader>
    {query.isPending && <LoadingState />}
    {query.isError && !query.data && <ErrorState error={query.error} retry={() => void query.refetch()} />}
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
  const query = useQuery(servicesQuery)
  return <Card className="min-w-0 gap-0 py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>Platform services</h2></CardTitle>
      <CardDescription>Integration status</CardDescription>
      {query.data?.demo && <CardAction><Badge variant="outline">Demo data</Badge></CardAction>}
    </CardHeader>
    {query.isPending && <LoadingState />}
    {query.isError && !query.data && <ErrorState error={query.error} retry={() => void query.refetch()} />}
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

function useProjects() {
  return useQuery({ ...projectsQuery, refetchInterval: 30_000 })
}

export function Overview() {
  const projects = useProjects()
  const items = projects.data?.items
  const user=useQuery(sessionQuery).data?.user
  const admin=user?.admin && projects.data?.demo===false
  const usage = useProjectResources(projects.data?.demo === false)
  const data = usage.data?.status === "live" ? usage.data : null
  const mine = data?.membership
  const client = useQueryClient()
  const busy = projects.isFetching || usage.isFetching
  function refresh() {
    void projects.refetch()
    void client.invalidateQueries({queryKey:["cluster-history"]})
    void client.invalidateQueries({queryKey:["preferences"]})
    if(admin){
      void client.invalidateQueries({queryKey:["operations","list"]})
      void client.invalidateQueries({queryKey:["/infrastructure"]})
    }
    if (projects.data?.demo === false) void usage.refetch()
  }

  return <>
    <PageHeading title="Overview" description="Project health and resource usage" demo={!!projects.data?.demo}
      action={<Refresh busy={busy} refresh={refresh} updated={projects.dataUpdatedAt} />} />
    {(projects.isRefetchError || usage.isRefetchError) &&
      <p role="status" className="text-sm text-destructive">Refresh failed. Some values may be out of date.</p>}
    {projects.data?.demo===false && <Shortcuts projects={projects.data}/>}
    {items && <section aria-label="Project summary" className="grid grid-cols-3 gap-2 sm:gap-4">
      {[
        { icon:FolderKanban, title: admin||projects.data?.demo?"Projects":"My projects", path: "/projects", count: items.length },
        { icon:TriangleAlert, title: "Needs attention", path: "/projects?status=attention", count: items.filter(p => ["Unavailable", "Needs attention", "Provisioning"].includes(p.status)).length },
        { icon:CircleCheck, title: "Healthy projects", path: "/projects?status=Healthy", count: items.filter(p => p.status === "Healthy").length },
      ].map(({ title, count, path, icon:Icon }) => <Link to={path} key={title} className="focus-ring flex flex-col justify-between gap-2 rounded-xl border bg-card p-3 hover:bg-muted/50 sm:p-5">
        <span className="flex items-center justify-between text-xs font-medium text-muted-foreground sm:text-sm">{title}<Icon aria-hidden className="hidden size-5 sm:block"/></span>
        <strong className={`text-2xl font-semibold tracking-tight sm:text-3xl ${title === "Needs attention" && count ? "text-amber-600" : ""}`}>{count}</strong>
      </Link>)}
    </section>}
    {items?.length===0 ? <Card className="gap-2 p-5 shadow-none">
      <CardTitle>{admin?"No projects yet":"No assigned projects"}</CardTitle>
      {admin?<Link className="text-sm text-primary underline" to="/projects/new">Create a project</Link>
        :<p className="text-sm text-muted-foreground">Ask a project owner to add your account. Your projects will appear here.</p>}
    </Card> : <OverviewProjects query={projects} />}
    {projects.data?.demo === false && usage.isPending && <LoadingState />}
    {usage.isError && !usage.data && <ErrorState error={usage.error} retry={refresh} />}
    {projects.data?.demo===false && hasWorkspaceRole(user) && <WorkspaceSummary/>}
    {projects.data?.demo===false && <RecentDeployments/>}
    {usage.data?.status === "disabled" && <EmptyState message="Live usage metrics are disabled." />}
    {data && <>
      <section aria-label="Resource usage" className={admin?"grid gap-4 @2xl/main:grid-cols-2":"grid gap-4"}>
        {[
          { title: "Cluster usage", path: "/infrastructure", description: "All containers / allocatable across nodes", values: data, limit: data.allocatable },
          { title: "My resource usage", path: "/projects", description: `${mine?.project_count ?? "—"} assigned ${mine?.project_count === 1 ? "project" : "projects"} / combined quota limits`, values: mine, limit: mine?.limits },
        ].filter(item=>admin || item.path!=="/infrastructure").sort((a,b)=>admin?0:Number(b.values===mine)-Number(a.values===mine)).map(({ title, path, description, values, limit }) => <Card key={title} className="gap-5 p-5 shadow-none">
          <div>
            <h2 className="font-semibold"><Link className="focus-ring flex items-center justify-between hover:underline" to={path}>
              {title}<ArrowUpRight className="size-4 text-muted-foreground" />
            </Link></h2>
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          </div>
          {!values || !limit ? <EmptyState message="Project metrics unavailable." />
            : "project_count" in values && !values.project_count ? <EmptyState message="No assigned projects." />
            : <div className="grid gap-4 @4xl/main:grid-cols-2">{metrics.map(metric => <Utilization large key={metric.key} metric={metric} usage={values.usage} limit={limit} />)}</div>}
        </Card>)}
      </section>
      <p className="text-xs text-muted-foreground">CPU 5m average · Memory working set · Evaluated {new Date(data.evaluated_at).toLocaleString("en")} · Current values refresh every 30s while visible</p>
      {admin && <UsageHistory />}
    </>}
    {admin && <div className="grid min-w-0 gap-4 @2xl/main:grid-cols-2"><RecentOperations/><ServiceSummary/></div>}
    {projects.data?.demo && <>
      <div className="grid items-start gap-4 @3xl/main:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <ResourceTrend />
        <RecentActivity />
      </div>
      <PlatformServices />
    </>}
  </>
}
