import { ArrowRight, SquareTerminal } from "lucide-react"
import { ProjectSettings } from "./project-manager"
import { Members } from "./members"
import { sessionQuery } from "../auth/api"
import { Navigate, Link, useLocation, useNavigate } from "react-router"
import { Refresh } from "@/components/common/refresh"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useQuery } from "@tanstack/react-query"
import { overviewUsageQuery } from "../overview/api"
import { metrics, Utilization } from "../infrastructure/utilization"
import { Badge } from "@/components/ui/badge"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import type { KubernetesProjectDetail } from "./api"
import { ProjectUsage } from "./project-usage"

export function LiveProjectDetail({ data, updated, busy, refresh }: {
  data: KubernetesProjectDetail; updated: number; busy: boolean; refresh: () => void
}) {
  const navigate = useNavigate()
  const tab = useLocation().pathname.split("/")[3] || "overview"
  const base = "/projects/" + encodeURIComponent(data.namespace)
  const summary = useQuery({ ...overviewUsageQuery, enabled: tab === "overview", refetchInterval: 30_000 })
  const session = useQuery(sessionQuery)
  const admin = session.data?.user?.admin
  const manager = admin || session.data?.user?.roles?.[data.namespace] === "owner"
  if (!session.isPending && ((tab === "members" && !manager) || (tab === "settings" && !admin)))
    return <Navigate replace to={base} />
  const resources = summary.data?.status === "live" ? summary.data.projects?.[data.namespace] : null
  return <>
    <PageHeading title={data.name ?? data.namespace} description={data.name ? data.namespace + " · Project environments and resources" : "Project environments and resources"}
      demo={false} status={tab === "production" ? undefined : <StatusBadge status={data.status} />}
      action={<Refresh updated={updated} busy={busy || summary.isFetching} refresh={() => {
        refresh()
        if (tab === "overview") void summary.refetch()
      }} />} />
    <Tabs value={tab} className="min-w-0 gap-4"
      onValueChange={next => navigate(next === "overview" ? base : base + "/" + next)}>
      <TabsList variant="line" aria-label="Project environments" className="max-w-full overflow-x-auto">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="development">Development</TabsTrigger>
        <TabsTrigger value="production">Production</TabsTrigger>
        {manager && <TabsTrigger value="members">Members</TabsTrigger>}
        {admin && <TabsTrigger value="settings">Settings</TabsTrigger>}
      </TabsList>
      {admin && <TabsContent value="settings"><ProjectSettings id={data.namespace} /></TabsContent>}
      {manager && <TabsContent value="members"><Members admin={!!admin} key={data.namespace} id={data.namespace} /></TabsContent>}
      <TabsContent value="overview" className="grid gap-4 @2xl/main:grid-cols-2">
        <Card className="min-w-0 gap-4 p-5 shadow-none">
          <CardTitle><Link className="focus-ring inline-flex items-center gap-2 hover:underline" to={base + "/development"}>Development <ArrowRight className="size-4" aria-hidden /></Link></CardTitle>
          <CardDescription>Namespace {data.namespace} · {data.pods.length} {data.pods.length === 1 ? "pod" : "pods"} · Usage / quota limits</CardDescription>
          {summary.isError && <p role="status">Resource measurements may be unavailable or out of date.</p>}
          {resources ? metrics.map(metric => <Utilization key={metric.key} metric={metric}
            usage={resources.usage} limit={resources.limits} />)
            : <p className="text-sm text-muted-foreground">{summary.isPending ? "Loading…" : "No measurements available"}</p>}
        </Card>
        <Production />
      </TabsContent>
      <TabsContent value="production"><Production /></TabsContent>
      <TabsContent value="development" className="grid min-w-0 gap-4">
        <p className="text-sm text-muted-foreground">Development · Namespace {data.namespace}</p>
        <Development data={data} />
      </TabsContent>
    </Tabs>
  </>
}

function Production() {
  return <Card className="gap-3 p-5 shadow-none">
    <CardTitle>Production</CardTitle>
    <CardDescription>Not provisioned</CardDescription>
    <p className="text-sm text-muted-foreground">No production namespace is registered for this project.</p>
  </Card>
}

function Development({ data }: { data: KubernetesProjectDetail }) {
  return <>
    <Card className="flex-row flex-wrap items-center gap-3 p-5 shadow-none">
      <span className="rounded-lg bg-muted p-2.5"><SquareTerminal className="size-5" aria-hidden /></span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle><h2>Workspaces</h2></CardTitle>
          {!data.coder_url && <Badge variant="secondary">Not configured</Badge>}
        </div>
        <CardDescription>{data.coder_url ? "Manage development environments in Coder." : "Coder is not connected to this project."}</CardDescription>
      </div>
      {data.coder_url && <a className="inline-flex items-center gap-2 text-sm font-medium underline"
        href={data.coder_url} target="_blank" rel="noreferrer">Open Coder <ArrowRight className="size-4" /></a>}
    </Card>
    <ProjectUsage data={data} />
  </>
}
