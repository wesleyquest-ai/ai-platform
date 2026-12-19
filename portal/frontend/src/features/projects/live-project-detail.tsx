import { Inventory, Pods } from "./development-resources"
import { UsageHistory } from "@/components/charts/usage-history"
import { QuotaMeter,quantity } from "./quota-meter"
import { Favorite, usePreferences, useVisit, roleFor } from "./preferences"
import { RecentOperations } from "../activity/recent-operations"
import { ArrowRight, SquareTerminal } from "lucide-react"
import { ProjectSettings } from "./project-manager"
import { Members } from "./members"
import { sessionQuery } from "../auth/api"
import { Navigate, Link, useLocation, useNavigate } from "react-router"
import { Refresh } from "@/components/common/refresh"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useQuery } from "@tanstack/react-query"
import { overviewUsageQuery } from "../overview/api"
import { metrics } from "../infrastructure/utilization"
import { Button } from "@/components/ui/button"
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
  const user=session.data?.user
  useVisit(data.namespace,user)
  const prefs=usePreferences()
  const info=prefs.data?.[data.namespace]
  const admin = session.data?.user?.admin
  const manager = admin || session.data?.user?.roles?.[data.namespace] === "owner"
  if (!session.isPending && ((tab === "members" && !manager) || (tab === "settings" && !admin)))
    return <Navigate replace to={base} />
  const resources = summary.data?.status === "live" ? summary.data.projects?.[data.namespace] : null
  const entries = data.quotas.find(q => q.name === "project-capacity")?.entries
  const pods = entries?.find(e => e.resource === "pods")
  const pending = data.pods.filter(p => p.phase === "Pending").length
  const nodes = new Set(data.pods.map(p => p.node_name).filter(Boolean))
  return <>
    <PageHeading title={data.name ?? data.namespace} description={data.name ? data.namespace + " · Project environments and resources" : "Project environments and resources"}
      demo={false} status={tab === "production" ? undefined : <StatusBadge status={data.status} />}
      action={<><Favorite id={data.namespace} info={info}/><Refresh updated={updated} busy={busy || summary.isFetching} refresh={() => {
        refresh()
        if (tab === "overview") { void summary.refetch(); void prefs.refetch() }
      }} /></>} />
    <Tabs value={tab} className="min-w-0 gap-4"
      onValueChange={next => navigate(next === "overview" ? base : base + "/" + next)}>
      <TabsList variant="line" aria-label="Project environments" className="max-w-full justify-start overflow-x-auto [&_button]:flex-none">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        <TabsTrigger value="development">Workspaces</TabsTrigger>
        <TabsTrigger value="workloads">Workloads</TabsTrigger>
        <TabsTrigger value="storage">Storage</TabsTrigger>
        <TabsTrigger value="production">Production</TabsTrigger>
        {manager && <TabsTrigger value="members">Members</TabsTrigger>}
        {admin && <TabsTrigger value="settings">Settings</TabsTrigger>}
      </TabsList>
      {admin && <TabsContent value="settings"><ProjectSettings id={data.namespace} /></TabsContent>}
      {manager && <TabsContent value="members"><Members admin={!!admin} key={data.namespace} id={data.namespace} /></TabsContent>}
      <TabsContent value="overview" className="grid min-w-0 gap-4 @2xl/main:grid-cols-2">
        <Card className="min-w-0 gap-4 p-5 shadow-none @2xl/main:col-span-2">
          <CardTitle>Project information</CardTitle>
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{info?.description || (info?"No description provided.":prefs.isPending?"Loading…":"Project information unavailable.")}</p>
          <dl className="grid grid-cols-2 gap-4 text-sm @2xl/main:grid-cols-4">
            {[["Project ID",data.namespace],["My role",roleFor(user,data.namespace)],["Members",info?.members??"—"],
              ["Created",info?.created_at?new Date(info.created_at).toLocaleDateString():"—"]].map(([label,value])=>
              <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-all font-medium capitalize">{label==="Project ID"?<code className="normal-case">{value}</code>:value}</dd></div>)}
          </dl>
        </Card>
        <Card className="col-span-full min-w-0 gap-4 p-5 shadow-none">
          <CardTitle><Link className="focus-ring inline-flex items-center gap-2 hover:underline" to={base + "/development"}>Development <ArrowRight className="size-4" aria-hidden /></Link></CardTitle>
          <CardDescription>Requests against quota · Shared across all development workloads</CardDescription>
          {summary.isError && <p role="status">Resource measurements may be unavailable or out of date.</p>}
          <div className="grid gap-6 @2xl/main:grid-cols-3">{metrics.map(metric => {
            const key = metric.key === "cpu_cores" ? "cpu" : "memory"
            const entry = entries?.find(e => e.resource === "requests." + key || e.resource === key)
            const used = quantity(entry?.used)
            const hard = quantity(entry?.hard)
            const actual = resources?.usage[metric.key]
            return <section key={key} className="space-y-2 text-sm tabular-nums">
              <h3 className="font-medium">{metric.title}</h3>
              <QuotaMeter label={metric.title + " requests"} resource={key} used={used} hard={hard} />
              <p>{used == null ? "—" : metric.format(used)} / {hard == null ? "—" : metric.format(hard)}</p>
              <p className="text-xs text-muted-foreground">Remaining {hard == null || used == null ? "—" : metric.format(Math.max(0, hard - used))}
                {" · Usage "}{actual == null ? "—" : metric.format(actual)}</p>
            </section>
          })}
          {pods && <div className="space-y-3"><h3 className="text-sm font-medium">Pod quota</h3>
            <QuotaMeter label="Pod quota" resource="pods" used={quantity(pods.used)} hard={quantity(pods.hard)}/>
            <p className="text-sm">{pods.used??"—"} / {pods.hard}</p></div>}
          </div>
          <Link className="border-t pt-3 text-sm text-muted-foreground hover:underline" to={base+"/production"}>Production · Not provisioned</Link>
        </Card>
        <Card className="col-span-full min-w-0 gap-3 p-5 shadow-none">
          <CardTitle><Link to={base + "/workloads"} className="inline-flex items-center gap-2 hover:underline">
            Pod placement <ArrowRight className="size-4" aria-hidden /></Link></CardTitle>
          <CardDescription>{data.pods.length} pods · {nodes.size} assigned nodes
            {pending > 0 && <span className="font-medium text-amber-700 dark:text-amber-400"> · {pending} pending</span>}
          </CardDescription>
          {data.pods.length > 0 && <div className="max-h-64 overflow-auto"><Pods data={data} /></div>}
        </Card>
        <div className="col-span-full min-w-0"><UsageHistory id={data.namespace}/></div>
        {admin && <div className="@2xl/main:col-span-2"><RecentOperations project={data.namespace}/></div>}
      </TabsContent>
      <TabsContent value="workloads" className="grid min-w-0 gap-4">
        <Card className="min-w-0 gap-3 p-4 shadow-none"><CardTitle>Development workloads</CardTitle>
          <Inventory id={data.namespace} section="workloads" />
        </Card>
        <Card className="min-w-0 gap-3 p-4 shadow-none"><CardTitle>Pod placement</CardTitle>
          <Pods data={data} />
        </Card>
      </TabsContent>
      <TabsContent value="storage" className="min-w-0">
        <Card className="gap-3 p-4 shadow-none"><CardTitle>Persistent volume claims</CardTitle>
          <CardDescription>Development · Volume capacity does not measure disk usage.</CardDescription>
          {entries?.filter(e => ["requests.storage","persistentvolumeclaims"].includes(e.resource)).map(e => {
            const label = e.resource === "requests.storage" ? "Storage requested" : "PVC count"
            return <div key={e.resource} className="space-y-1 text-sm">
              <p>{label} · {e.used ?? "—"} / {e.hard}</p>
              <QuotaMeter label={label} resource={e.resource} used={quantity(e.used)} hard={quantity(e.hard)} />
            </div>
          })}
          <Inventory id={data.namespace} section="storage" />
        </Card>
      </TabsContent>
      <TabsContent value="production"><Production /></TabsContent>
      <TabsContent value="development" className="grid min-w-0 gap-4">
        <p className="text-sm text-muted-foreground">Development · Namespace {data.namespace}</p>
        <Development data={data} restricted={!admin && user?.roles[data.namespace]==="viewer"} />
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

function Development({ data, restricted }: { data: KubernetesProjectDetail; restricted:boolean }) {
  return <>
    <Card className="flex-row flex-wrap items-center gap-3 p-5 shadow-none">
      <span className="rounded-lg bg-muted p-2.5"><SquareTerminal className="size-5" aria-hidden /></span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle><h2>Workspaces</h2></CardTitle>
          {!data.coder_url && <Badge variant="secondary">{restricted?"Access restricted":"Not configured"}</Badge>}
        </div>
        <CardDescription>{data.coder_url ? "Manage development environments in Coder." : restricted?"Workspace access requires the developer or owner role.":"Coder is not connected to this project."}</CardDescription>
      </div>
      {data.coder_create_url && <Button size="sm" asChild>
        <a href={data.coder_create_url} target="_blank" rel="noreferrer">Create workspace <ArrowRight /></a>
      </Button>}
      {data.coder_url && <a className="inline-flex items-center gap-2 text-sm font-medium underline"
        href={data.coder_url} target="_blank" rel="noreferrer">Open Coder <ArrowRight className="size-4" /></a>}
    </Card>
    <ProjectUsage data={data} />
  </>
}
