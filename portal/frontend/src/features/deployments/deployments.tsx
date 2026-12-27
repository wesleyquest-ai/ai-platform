import { environmentFilter } from "@/components/common/environment-table"
import { canManageServices } from "@/config/navigation"
import { filterParams } from "@/lib/filter-params"
import { useQuery } from "@tanstack/react-query"
import { ProjectAction } from "@/components/common/project-action"
import { sessionQuery } from "../auth/api"
import { projectsQuery } from "../projects/api"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { CircleAlert, LoaderCircle } from "lucide-react"
import { Choice, ScopeFilters, SearchField, ClearFilters } from "@/components/common/filters"
import { ServiceTable } from "./service-table"
import { ServiceOperations } from "./service-operations"
import { useLocation, useNavigate, useSearchParams } from "react-router"
import { type Release, releaseState, deploymentQuery, refreshInterval } from "./api"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { StatusFilters } from "@/components/common/status-filters"
import { RegisterService } from "./register-service"
import { DeploymentDetail } from "./deployment-detail"
import { SplitView, SummaryItem } from "@/components/common/split-view"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { imageVersion, ReleaseStatus } from "./release-status"

function RegisterInProject({ selected }: { selected?: string }) {
  const user = useQuery(sessionQuery).data?.user
  const allowed = !!user && (user.admin || Object.values(user.roles).includes("owner"))
  const query = useDashboardQuery({ ...projectsQuery, enabled: allowed, refetchInterval: false })
  if (!allowed || !query.data || query.data.demo) return null
  const projects = query.data.items.filter(p => (!selected || selected === p.id) && canManageServices(user,p.id))
  return <ProjectAction projects={projects} action="service" />
}

export function Deployments({project,canRegister,production}: {project?: string; canRegister?: boolean; production?: boolean}) {
  const query = useDashboardQuery({...deploymentQuery(project), refetchInterval: refreshInterval})
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  function update(key: string, value: string) {
    if (key === "release" && !value && location.state?.openedRelease) {
      void navigate(-1)
      return
    }
    const next = filterParams(params, key, value, key === "release" ? ["tab"] : ["release","tab"])
    setParams(next, {
      replace: key === "q" || (key === "release" && (!value || params.has("release"))),
      state: key === "release" && value && (!params.has("release") || location.state?.openedRelease) ? { openedRelease: true } : null,
    })
  }
  const environment=environmentFilter(params)
  const rows = (query.data ?? []).filter(row=>!environment || row.environment===environment)
  const search = params.get("q") ?? ""
  const filter = params.get("status") ?? ""
  const selected = project ?? params.get("project")
  const scoped = rows.filter(r => (!selected || r.project === selected) &&
    [r.project,r.service,r.environment,...r.images,...r.history.map(h=>h.revision)].join(" ").toLowerCase().includes(search.trim().toLowerCase()))
  const sort=["recent","name"].find(s=>s===params.get("sort"))??""
  const filtering=sort || environment || filter || search || (!project && selected)
  const activity = <ServiceOperations key={selected} project={selected ?? undefined} />
  const groups = [
    {label:"All deployments", value:"", count:scoped.length},
    {label:"Needs attention", value:"attention", count:scoped.filter(r => releaseState(r)==="attention").length, icon:<CircleAlert className="size-4 text-destructive" />},
    {label:"Progressing", value:"Progressing", count:scoped.filter(r => releaseState(r)==="Progressing").length, icon:<LoaderCircle className="size-4 text-processing" />},
    {label:"Healthy", value:"Healthy", count:scoped.filter(r => releaseState(r)==="Healthy").length, icon:<span className="size-2 rounded-full bg-success" />},
  ]
  const visible = scoped.filter(r => !filter || releaseState(r)===filter)
  const detail = query.data?.find(r => r.application === params.get("release"))
  return <>
    {!project && <PageHeading title="Deployments" demo={false}
      action={<><Refresh updated={query.dataUpdatedAt} />{activity}<RegisterInProject selected={selected ?? undefined} /></>} />}
    {project && <div className="flex flex-wrap items-center justify-end gap-2">
      {activity}
      {query.data && canRegister && <RegisterService key={project} project={project}
        known={query.data.filter(row=>row.project===project).flatMap(row=>row.images)
          .map(image=>image.split("@")[0].replace(/:[^/]+$/,""))} production={!!production} env={environment}/>}
    </div>}
    <QueryFeedback query={query} />
    {query.data && <div className="grid min-w-0 gap-4">
        <StatusFilters options={groups} value={filter} onChange={value=>update("status",value)} />
        <div className="flex flex-wrap gap-2">
          <SearchField label="Search deployments" placeholder="Search service, image or revision" value={search} onChange={v=>update("q",v)}/>
          <ScopeFilters environment={environment} project={selected??""} projects={project?undefined:query.data.map(row=>row.project)} change={update}/>
          <Choice label="Sort deployments" value={sort} options={[["","Attention first"],["name","Name"],["recent","Most recent"]]} onChange={v=>update("sort",v)}/>
          {filtering && <ClearFilters clear={()=>setParams(prev=>{
            const next = new URLSearchParams(prev)
            for (const key of ["q","project","env","status","sort","release","tab"]) next.delete(key)
            return next
          })}/>}
        </div>
        <SplitView name="Deployment" initial={35} selected={detail?.application} close={()=>update("release","")}
          detail={detail && <DeploymentDetail key={detail.application} release={detail} initialTab={params.get("tab")}/>}
          summary={detail && <DeploymentList rows={visible} selected={detail} select={id=>update("release",id)}/>}>
          {!visible.length ? <EmptyState message={filtering ? "No deployments match these filters." : "No service deployments registered yet."} /> :
            <ServiceTable sort={sort} rows={visible} all={query.data} environment={environment} project={project} select={r=>update("release",r.application)}/>}
        </SplitView>
      </div>}
  </>
}

function DeploymentList({rows,selected,select}: {rows:Release[];selected:Release;select:(id:string)=>void}) {
  const outside = !rows.some(row=>row.application===selected.application)
  return <>{(outside ? [selected,...rows] : rows).map(row=>
    <SummaryItem key={row.application} selected={row.application===selected.application}
      label={[row.project,row.service,row.environment,row.health].join(" ")} choose={()=>select(row.application)}>
      <span className="flex items-start justify-between gap-2"><strong>{row.service}</strong>
        <EnvironmentBadge environment={row.environment}/></span>
      <span className="block text-xs text-muted-foreground">{row.project} · {row.images[0] ? imageVersion(row.images[0]) : "Pending image"}</span>
      <ReleaseStatus row={row}/>
      {outside && row===selected && <span className="block text-xs text-muted-foreground">Outside current filters</span>}
    </SummaryItem>
  )}</>
}
