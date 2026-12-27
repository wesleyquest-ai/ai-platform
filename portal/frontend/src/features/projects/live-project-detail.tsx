import Applications from "../applications/applications"
import {useEffect,useRef} from "react"
import {Activity} from "../activity/activity"
import {PipelineLinks} from "../pipelines/pipeline-links"
import {ProjectMenu,ProjectTabs} from "./project-navigation"
import {useProjectEnvironment} from "./environment"
import { resourceSections,hasWorkspaceRole,canManageServices,canOpenSection } from "@/config/navigation"
import { QuotaMeter } from "@/components/common/resource-meter"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Choice, environments } from "@/components/common/filters"
import { EnvironmentCard, productionQuery } from "./production"
import { Workspaces } from "../workspaces/workspace-list"
import Pipelines from "../pipelines/pipeline-directory"
import { RecentDeployments } from "../deployments/recent-deployments"
import { Deployments } from "../deployments/deployments"
import { Inventory, Pods } from "./development-resources"
import { QueryFeedback } from "@/components/common/feedback"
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
import { Tabs, TabsContent } from "@/components/ui/tabs"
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
  const {path,remember}=useProjectEnvironment()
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
  const managing=tab==="members"||tab==="integrations"||tab==="settings"
  if(!session.isPending && (managing||tab==="workspaces") && !canOpenSection(user,data.id,tab))return <Navigate replace to={base}/>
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
      action={<><Favorite id={data.id} info={info}/><Refresh updated={updated} compact={manager} />{manager && <ProjectMenu base={base} admin={!!admin} section={tab}/>}</>} />
    <Tabs value={tab} activationMode="manual" className="min-w-0 gap-4" onValueChange={next=>navigate(path(data.id,next,params))}>
      <ProjectTabs section={tab} workspaces={canWork}/>
      {managing && <h2 className="font-semibold capitalize">{tab}</h2>}
      <TabsContent value="activity" className="grid min-w-0 gap-4"><Activity scope={data.id}/></TabsContent>
      <TabsContent value="pipelines"><Pipelines key={data.id} project={data.id} /></TabsContent>
      {manager&&<TabsContent className="grid gap-3" value="integrations"><Applications manage key={data.id} project={data.id}/></TabsContent>}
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
        <PipelineLinks project={data.id}/>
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
          <Choice label="Environment" options={environments} value={prod?"prod":"dev"} onChange={env=>{remember(data.id,env);const next=new URLSearchParams(params);next.set("env",env);setParams(next)}}/>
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
  const sections=resourceSections
  const section=value && sections.includes(value)?value:"usage"
  const nav=useRef<HTMLElement>(null)
  useEffect(()=>{
    const node=nav.current
    if(!node)return
    function reveal(){
      const current=node?.querySelector<HTMLElement>('[aria-current="page"]')
      if(node&&current)node.scrollLeft=current.offsetLeft-(node.clientWidth-current.offsetWidth)/2
    }
    const resize=new ResizeObserver(reveal)
    resize.observe(node)
    reveal()
    return ()=>resize.disconnect()
  },[section])
  const entries = data.quotas.flatMap(q=>q.entries).filter(e=>["requests.storage","persistentvolumeclaims"].includes(e.resource))
  return <>
    <nav ref={nav} aria-label="Resource sections" className="relative flex gap-1 overflow-x-auto pb-1">
      {sections.map(key=><Link key={key} aria-current={key===section?"page":undefined}
        className="focus-ring rounded-md px-3 py-2 text-sm capitalize hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:font-semibold"
        to={"?env="+(production?"prod":"dev")+"&section="+key}>{key}</Link>)}
    </nav>
    {section==="usage" && <ProjectUsage data={data} production={production}/>}
    {section==="storage" && <Card className="min-w-0 gap-3 p-5 shadow-none">
      <CardTitle>Storage volumes</CardTitle>
      <CardDescription>Capacity is reserved space. Used is measured separately.</CardDescription>
      {entries.map(e=><div key={e.resource} className="space-y-1 text-sm">
        <p>{e.resource==="requests.storage"?"Storage requested":"PVC count"} · {quotaLabel(e.resource,quantity(e.used))} / {quotaLabel(e.resource,quantity(e.hard))}</p>
        <QuotaMeter label={e.resource} resource={e.resource} used={quantity(e.used)} hard={quantity(e.hard)}/>
      </div>)}
      <Inventory id={data.id} production={production} section="storage"/>
    </Card>}
    {section==="workloads" && <>
      <Card className="min-w-0 p-5 shadow-none"><CardTitle>Workloads</CardTitle>
        <Inventory id={data.id} section="workloads" production={production}/></Card>
    </>}
    {section==="pods" && <>
      <Card className="min-w-0 p-5 shadow-none"><CardTitle>Pods</CardTitle><Pods data={data} production={production}/></Card>
    </>}
    {section==="events" && <Card className="min-w-0 p-5 shadow-none"><CardTitle>Events</CardTitle><Inventory id={data.id} section="events" production={production}/></Card>}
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
