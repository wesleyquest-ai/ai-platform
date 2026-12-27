import { canManageServices } from "@/config/navigation"
import { QuotaMeter } from "@/components/common/resource-meter"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Choice, environments } from "@/components/common/filters"
import { EnvironmentCard, productionQuery } from "./production"
import { Workspaces } from "../workspaces/workspace-list"
import { Pipelines } from "./pipelines"
import { RecentDeployments } from "../deployments/recent-deployments"
import { Deployments } from "../deployments/deployments"
import { Inventory, Pods } from "./development-resources"
import { QueryFeedback } from "@/components/common/feedback"
import { hasWorkspaceRole } from "@/config/navigation"
import { quantity, quotaLabel } from "@/lib/quota"
import { Favorite, usePreferences, useVisit, roleFor } from "./preferences"
import { RecentOperations } from "../activity/recent-operations"
import { SquareTerminal } from "lucide-react"
import { ProjectSettings } from "./project-manager"
import { ProjectRegistry } from "../registries/registries"
import { Members } from "./members"
import { sessionQuery } from "../auth/api"
import { Navigate, Link, useLocation, useNavigate, useSearchParams } from "react-router"
import { Refresh } from "@/components/common/refresh"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useQuery } from "@tanstack/react-query"
import { Badge } from "@/components/ui/badge"
import { PageHeading } from "@/components/common/page-heading"
import { Card, CardDescription, CardTitle } from "@/components/ui/card"
import type { KubernetesProjectDetail } from "./api"
import { ProjectUsage } from "./project-usage"

export function LiveProjectDetail({ data, updated }: {
  data: KubernetesProjectDetail; updated: number
}) {
  const navigate = useNavigate()
  const [, , , section, child] = useLocation().pathname.split("/")
  const tab = section || "overview"
  const [params,setParams] = useSearchParams()
  const prod = params.get("env")==="prod"
  const production=useDashboardQuery({...productionQuery(data.id),enabled:tab==="overview" || tab==="deployments" || (tab==="resources" && prod)})
  const base = "/projects/" + encodeURIComponent(data.id)
  const session = useQuery(sessionQuery)
  const user=session.data?.user
  const canWork = hasWorkspaceRole(user,data.id)
  useVisit(data.id,user)
  const prefs=usePreferences()
  const info=prefs.data?.[data.id]
  const admin = session.data?.user?.admin
  const manager = canManageServices(user,data.id)
  if (!session.isPending && ((tab==="workspaces" && !canWork) || (tab === "members" && !manager) || (tab === "settings" && !admin)))
    return <Navigate replace to={base} />
  if (["development","production","storage","workloads"].includes(tab)) {
    const next = new URLSearchParams(params)
    const legacy = child || tab
    const dest = legacy==="development" ? (canWork?"workspaces":"resources") :
      ["production","deployments"].includes(legacy) ? "deployments" : "resources"
    if (dest!=="workspaces") next.set("env",tab==="production"?"prod":"dev")
    if (legacy==="storage" || legacy==="workloads") next.set("section",legacy)
    return <Navigate replace to={{pathname:base+"/"+dest,search:next.toString()}}/>
  }
  return <>
    <PageHeading title={data.name ?? data.id} description={data.name && data.name !== data.id ? data.id : undefined}
      demo={false}
      action={<><Favorite id={data.id} info={info}/><Refresh updated={updated} /></>} />
    <Tabs value={tab} className="min-w-0 gap-4"
      onValueChange={next => {
        const env = params.get("env")
        const keep = ["deployments","resources"].includes(next) && (env==="dev" || env==="prod")
        navigate(next === "overview" ? base : base + "/" + next + (keep?"?env="+env:""))
      }}>
      <TabsList variant="line" aria-label="Project sections" className="max-w-full flex-wrap justify-start gap-y-2 group-data-[orientation=horizontal]/tabs:h-auto [&_button]:h-9 [&_button]:flex-none">
        <TabsTrigger value="overview">Overview</TabsTrigger>
        {canWork && <TabsTrigger value="workspaces">Workspaces</TabsTrigger>}
        <TabsTrigger value="pipelines">Pipelines</TabsTrigger>
        <TabsTrigger value="deployments">Deployments</TabsTrigger>
        <TabsTrigger value="resources">Resources</TabsTrigger>
        {manager && <TabsTrigger value="members">Members</TabsTrigger>}
        {admin && <TabsTrigger value="settings">Settings</TabsTrigger>}
      </TabsList>
      <TabsContent value="pipelines"><Pipelines key={data.id} project={data.id} /></TabsContent>
      {admin && <TabsContent value="settings"><ProjectRegistry key={data.id} project={data.id} /><ProjectSettings id={data.id} /></TabsContent>}
      {manager && <TabsContent value="members"><Members admin={!!admin} key={data.id} id={data.id} /></TabsContent>}
      <TabsContent value="overview" className="grid min-w-0 gap-4 @2xl/main:grid-cols-2">
        <Card className="min-w-0 gap-4 p-5 shadow-none @2xl/main:col-span-2">
          <CardTitle>Project information</CardTitle>
          <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{info?.description || (info?"No description provided.":prefs.isPending?"Loading…":"Project information unavailable.")}</p>
          <dl className="grid grid-cols-2 gap-4 text-sm @2xl/main:grid-cols-4">
            {[["Project ID",data.id],["My role",roleFor(user,data.id)],["Members",info?.members??"—"],
              ["Created",info?.created_at?new Date(info.created_at).toLocaleDateString():"—"]].map(([label,value])=>
              <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-all font-medium capitalize">{label==="Project ID"?<code className="normal-case">{value}</code>:value}</dd></div>)}
          </dl>
        </Card>
        <EnvironmentCard id={data.id} data={data} admin={!!admin}/>
        <QueryFeedback query={production} />
        {production.data && <EnvironmentCard id={data.id} production admin={!!admin} data={production.data.configured ? {
            namespace:production.data.namespace,quotas:production.data.quotas,
            status:production.data.state==="Active" ? production.data.status : production.data.state
          }:null}/>}
        {canWork && data.native_workspaces && <div className="col-span-full"><Workspaces project={data.id} compact/></div>}
        <div className="col-span-full"><RecentDeployments project={data.id}/></div>
        <div className="col-span-full"><RecentOperations project={data.id}/></div>
      </TabsContent>
      {canWork && <TabsContent value="workspaces"><Development data={data}/></TabsContent>}
      <TabsContent value="deployments" className="grid min-w-0 gap-4">
        {production.error && <QueryFeedback query={production} />}
        {prod && production.data?.configured===false && <EnvironmentCard id={data.id} production data={null} admin={!!admin}/>}
        <Deployments project={data.id} canRegister={!!manager} production={!!production.data?.configured}/>
      </TabsContent>
      <TabsContent value="resources" className="grid min-w-0 gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Choice label="Environment" options={environments} value={prod?"prod":"dev"} onChange={env=>setParams({env})}/>
          <span className="text-sm text-muted-foreground">{prod?production.data?.configured && production.data.namespace:data.namespace}</span>
        </div>
        {prod && <QueryFeedback query={production} />}
        {!prod ? <Resources key="dev" data={data}/> : !production.data ? null : !production.data.configured ?
          <EnvironmentCard id={data.id} production data={null} admin={!!admin}/> : !production.data.pods || !production.data.quotas ?
          <p role="status">Production resources unavailable.</p> :
          <Resources key="prod" production data={{id:data.id, demo:false, namespace:production.data.namespace,
            pods:production.data.pods, quotas:production.data.quotas,status:production.data.status}}/>}
      </TabsContent>
    </Tabs>
  </>
}

function Resources({data,production=false}:{data:KubernetesProjectDetail;production?:boolean}) {
  const [params] = useSearchParams()
  const value = params.get("section")
  const section = value==="events" || value==="storage" || value==="workloads" ? value : null
  const entries = data.quotas.flatMap(q=>q.entries).filter(e=>["requests.storage","persistentvolumeclaims"].includes(e.resource))
  return <>
    {!section && <ProjectUsage data={data} production={production}/>}
    {section && <Link className="text-sm text-primary underline" to={"?env="+(production?"prod":"dev")}>All resources</Link>}
    {(!section || section==="storage") && <Card className="min-w-0 gap-3 p-5 shadow-none">
      <CardTitle>Storage volumes</CardTitle>
      <CardDescription>Capacity is reserved space. Used is measured separately.</CardDescription>
      {(section || !data.quotas.some(q=>q.name==="project-capacity")) && entries.map(e=><div key={e.resource} className="space-y-1 text-sm">
        <p>{e.resource==="requests.storage"?"Storage requested":"PVC count"} · {quotaLabel(e.resource,quantity(e.used))} / {quotaLabel(e.resource,quantity(e.hard))}</p>
        <QuotaMeter label={e.resource} resource={e.resource} used={quantity(e.used)} hard={quantity(e.hard)}/>
      </div>)}
      <Inventory id={data.id} production={production} section="storage"/>
    </Card>}
    {(!section || section==="workloads") && <>
      <Card className="min-w-0 p-5 shadow-none"><CardTitle>Workloads</CardTitle>
        <Inventory id={data.id} section="workloads" production={production}/></Card>
      <Card className="min-w-0 p-5 shadow-none"><CardTitle>Pods</CardTitle><Pods data={data} production={production}/></Card>
    </>}
    {(!section || section==="workloads" || section==="events") && <Card className="min-w-0 p-5 shadow-none"><CardTitle>Events</CardTitle><Inventory id={data.id} section="events" production={production}/></Card>}
  </>
}

function Development({ data }: { data: KubernetesProjectDetail }) {
  return <>
    {data.native_workspaces && data.id && <Workspaces key={data.id} project={data.id} />}
    {!data.native_workspaces &&
    <Card className="flex-row flex-wrap items-center gap-3 p-5 shadow-none">
      <span className="rounded-lg bg-muted p-2.5"><SquareTerminal className="size-5" aria-hidden /></span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle><h2>Workspaces</h2></CardTitle>
          <Badge variant="secondary">Not configured</Badge>
        </div>
        <CardDescription>Workspaces are not enabled for this project.</CardDescription>
      </div>
    </Card>}

  </>
}
