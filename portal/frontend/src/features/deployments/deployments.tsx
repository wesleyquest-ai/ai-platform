import { useQuery } from "@tanstack/react-query"
import { ProjectAction } from "@/components/common/project-action"
import { sessionQuery } from "../auth/api"
import { projectsQuery } from "../projects/api"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { CircleAlert, LoaderCircle } from "lucide-react"
import { Choice, choices, environments, SearchField, ClearFilters } from "@/components/common/filters"
import { ServiceTable } from "./service-table"
import { ServiceOperations } from "./service-operations"
import { useLocation, useNavigate, useSearchParams } from "react-router"
import { attention, deploymentQuery, refreshInterval } from "./api"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { StatusFilters } from "@/components/common/status-filters"
import { RegisterService } from "./register-service"
import { DeploymentSheet } from "./deployment-sheet"

function RegisterInProject({ selected }: { selected?: string }) {
  const user = useQuery(sessionQuery).data?.user
  const allowed = !!user && (user.admin || Object.values(user.roles).includes("owner"))
  const query = useDashboardQuery({ ...projectsQuery, enabled: allowed, refetchInterval: false })
  if (!allowed || !query.data || query.data.demo) return null
  const projects = query.data.items.filter(p => (!selected || selected === p.id) && (user.admin || user.roles[p.id] === "owner"))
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
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== "release") next.delete("release")
    setParams(next, {
      replace: key === "q" || (key === "release" && !value),
      state: key === "release" && value ? { openedRelease: true } : null,
    })
  }
  const env = params.get("env")
  const environment = env==="dev" || env==="prod" ? env : ""
  const rows = (query.data ?? []).filter(row=>!environment || row.environment===environment)
  const search = params.get("q") ?? ""
  const filter = params.get("status") ?? ""
  const selected = project ?? params.get("project")
  const scoped = rows.filter(r => (!selected || r.project === selected) &&
    [r.project,r.service,r.environment,...r.images,...r.history.map(h=>h.revision)].join(" ").toLowerCase().includes(search.trim().toLowerCase()))
  const filtering=environment || filter || search || (!project && selected)
  const activity = <ServiceOperations key={selected} project={selected ?? undefined} />
  const groups = [
    {label:"All deployments", value:"", count:scoped.length},
    {label:"Needs attention", value:"attention", count:scoped.filter(attention).length, icon:<CircleAlert className="size-4 text-destructive" />},
    {label:"Progressing", value:"Progressing", count:scoped.filter(r => !attention(r) && r.health==="Progressing").length, icon:<LoaderCircle className="size-4 text-processing" />},
    {label:"Healthy", value:"Healthy", count:scoped.filter(r => !attention(r) && r.health==="Healthy").length, icon:<span className="size-2 rounded-full bg-success" />},
  ]
  const visible = scoped.filter(r => !filter || (filter==="attention" ? attention(r) : !attention(r) && r.health===filter))
  const detail = scoped.find(r => r.application === params.get("release"))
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
          <Choice label="Environment" value={environment} onChange={v=>update("env",v)}
            options={[["","All environments"],...environments]}/>
          {!project && <Choice searchable label="Project" value={selected ?? ""} onChange={v=>update("project",v)}
            options={[["","All projects"],...choices([...new Set((query.data ?? []).map(r=>r.project))].sort())]}/>}
          {filtering && <ClearFilters clear={()=>setParams(prev=>{
            const next = new URLSearchParams(prev)
            for (const key of ["q","project","env","status","release"]) next.delete(key)
            return next
          })}/>}
        </div>
        {!visible.length ? <EmptyState message={filtering ? "No deployments match these filters." : "No service deployments registered yet."} /> :
          <ServiceTable rows={visible} all={query.data} environment={environment} project={project} select={r=>update("release",r.application)}/>}
        {detail && <DeploymentSheet key={detail.application} release={detail} close={()=>update("release","")}/>}
      </div>}
  </>
}
