import { useQuery } from "@tanstack/react-query"
import { ProjectAction } from "@/components/common/project-action"
import { sessionQuery } from "../auth/api"
import { projectsQuery } from "../projects/api"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { modeName } from "./service-exposure"
import { Choice, choices, environments, SearchField, ClearFilters } from "@/components/common/filters"
import { Promote } from "./promotion"
import { ServiceOperations } from "./service-operations"
import { Link, useLocation, useNavigate, useSearchParams } from "react-router"
import { attention, deploymentQuery, failed, refreshInterval, type Release } from "./api"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { StatusBadge } from "@/components/common/status-badge"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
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

function imageVersion(image: string) {
  const name = image.split("/").pop() ?? image
  const [version, digest] = name.split("@sha256:")
  if (version.includes(":")) return version.slice(version.lastIndexOf(":") + 1)
  return digest ? digest.slice(0, 12) : version
}

function ServiceTable({rows,select,project,filtering}:{rows: Release[];filtering:boolean;select:(row:Release)=>void;project?:string}){
  const groups = new Map<string, {service:string;project:string;dev?:Release;prod?:Release}>()
  for(const row of rows){
    const key=row.project+"/"+row.service
    const group=groups.get(key)??{service:row.service,project:row.project}
    groups.set(key,{...group,[row.environment]:row})
  }
  function cell(row?:Release){
    if(!row)return <span className="text-xs text-muted-foreground">{filtering ? "Filtered or absent" : "Not deployed"}</span>
    return <><button className="focus-ring flex w-full flex-col items-start gap-1 rounded-lg p-2 text-left hover:bg-muted"
      onClick={()=>select(row)} aria-label={[row.service,row.environment,row.health,row.sync,failed(row)?row.operation:""].join(" ")}>
      <span className="flex flex-wrap items-center gap-2"><StatusBadge status={row.health}/>
        {row.ready!=null && <span>{row.ready} / {row.desired} ready</span>}
        <span className={row.sync==="Synced"?"text-muted-foreground":"text-warning"}>{row.sync}</span>
      </span>
      {failed(row) && <span className="text-destructive">Last sync · {row.operation}</span>}
      <span title={row.images.join(", ")} className="order-first block max-w-full truncate font-semibold">
        {row.images[0]?imageVersion(row.images[0]):"Pending image"}{row.images.length>1 && " +"+(row.images.length-1)}
      </span>
      {row.history[0] && <span className="text-xs text-muted-foreground">
        {row.history[0].deployed && new Date(row.history[0].deployed!).toLocaleString()}
      </span>}
    </button>
    {row.external_url ? <a href={row.external_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-medium underline">
      {modeName(row.exposure)} · Open ↗
    </a> : row.managed && row.exposure==="internal" && <span className="text-xs text-muted-foreground">Internal</span>}</>
  }
  return <Table className="table-fixed @max-3xl/main:block @max-3xl/main:[&_td]:block [&_td]:whitespace-normal [&_td]:align-top [&_td]:[overflow-wrap:anywhere]">
    <TableHeader className="@max-3xl/main:sr-only"><TableRow>{["Service","Development","Production","Action"].map(h=><TableHead key={h} className={h === "Action" ? "w-28" : h === "Development" ? "text-environment-dev" :
        h === "Production" ? "bg-environment-prod-subtle text-environment-prod" : undefined}>{h}</TableHead>)}</TableRow></TableHeader>
    <TableBody className="@max-3xl/main:block">{Array.from(groups,([key,g])=><TableRow className="@max-3xl/main:block" key={key}>
      <TableCell><button className="focus-ring font-medium underline underline-offset-4" onClick={()=>select((g.dev??g.prod)!)}>{g.service}</button>
      {!project&&<Link className="block text-xs text-muted-foreground hover:underline" to={"/projects/"+g.project+"/deployments"}>{g.project}</Link>}</TableCell>
      <TableCell><span className="text-xs font-medium text-environment-dev @3xl/main:hidden">Development </span>{cell(g.dev)}</TableCell><TableCell className="bg-environment-prod-subtle"><span className="text-xs font-medium text-environment-prod @3xl/main:hidden">Production </span>{cell(g.prod)}</TableCell>
      <TableCell>{g.dev && g.prod && g.dev.images.length > 0 && g.dev.images.length === g.prod.images.length && g.dev.images.every((image, i) => image === g.prod?.images[i]) && g.prod.health==="Healthy" && !attention(g.prod)
        ? <span className="text-xs text-muted-foreground">Same image</span> : g.dev && <Promote row={g.dev}/>}</TableCell>
    </TableRow>)}</TableBody>
  </Table>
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
  const groups = [
    {label:"All deployments", value:"", count:scoped.length},
    {label:"Healthy", value:"Healthy", count:scoped.filter(r => !attention(r) && r.health==="Healthy").length},
    {label:"Progressing", value:"Progressing", count:scoped.filter(r => !attention(r) && r.health==="Progressing").length},
    {label:"Needs attention", value:"attention", count:scoped.filter(attention).length},
  ]
  const visible = scoped.filter(r => !filter || (filter==="attention" ? attention(r) : !attention(r) && r.health===filter))
  const detail = scoped.find(r => r.application === params.get("release"))
  return <>
    {!project && <PageHeading title="Deployments" demo={false} description="GitOps sync and runtime health across your projects"
      action={<><RegisterInProject selected={selected ?? undefined} /><Refresh updated={query.dataUpdatedAt} /></>} />}
    <ServiceOperations key={selected} project={selected ?? undefined}/>
    <QueryFeedback query={query} />
      {query.data && <Card className="min-w-0 gap-4 p-5 shadow-none">
        <div className="flex flex-wrap gap-2">
          {groups.map(g=><button key={g.value} aria-pressed={filter===g.value}
            className="focus-ring rounded-md border px-3 py-2 text-sm hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            onClick={()=>update("status",g.value)}>{g.label} · {g.count}</button>)}
          {project && canRegister && <RegisterService key={project} project={project}
            known={query.data.filter(row=>row.project===project).flatMap(row=>row.images)
              .map(image=>image.split("@")[0].replace(/:[^/]+$/,""))} production={!!production} env={environment}/>}
        </div>
        <div className="flex flex-wrap gap-2">
          <SearchField label="Search deployments" value={search} onChange={v=>update("q",v)}/>
          <Choice label="Environment" value={environment} onChange={v=>update("env",v)}
            options={[["","All environments"],...environments]}/>
          {!project && <Choice searchable label="Project" value={selected ?? ""} onChange={v=>update("project",v)}
            options={[["","All projects"],...choices([...new Set((query.data ?? []).map(r=>r.project))].sort())]}/>}
          {filtering && <ClearFilters clear={()=>setParams({})}/>}
        </div>
        {filtering && visible.length>0 && <p className="text-xs text-muted-foreground" role="status">
          Showing {visible.length} matching deployments. Clear filters to compare both environments.
        </p>}
        {!visible.length ? <EmptyState message={filtering ? "No deployments match these filters." : "No service deployments registered yet."} /> :
          <ServiceTable rows={visible} filtering={!!filtering} project={project} select={r=>update("release",r.application)}/>}
        {detail && <DeploymentSheet key={detail.application} release={detail} close={()=>update("release","")}/>}
      </Card>}
  </>
}
