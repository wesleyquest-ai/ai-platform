import { modeName } from "./service-exposure"
import { Choice, choices, environments, SearchField, ClearFilters } from "@/components/common/filters"
import { Promote } from "./promotion"
import { ServiceOperations } from "./service-operations"
import { useQuery } from "@tanstack/react-query"
import { Link, useSearchParams } from "react-router"
import { apiQuery } from "@/lib/api"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { StatusBadge } from "@/components/common/status-badge"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

import { RegisterService } from "./register-service"
import { DeploymentSheet, refreshInterval } from "./deployment-sheet"

export type Release = {
  exposure?:string; external_url?:string
  managed?:boolean; production_configured?:boolean
  project: string; service: string; application: string; environment: string; namespace: string
  health: string; sync: string; revision: string | null; operation: string | null
  ready: number | null; desired: number | null; images: string[]; conditions: string[]
  history: {revision: string | null; deployed: string | null}[]
}

export const deploymentQuery = (project?: string) =>
  apiQuery<Release[]>("/deployments" + (project ? "?project=" + encodeURIComponent(project) : ""))

const failed = (r:Release) => ["Failed","Error"].includes(r.operation ?? "")
const attention = (r: Release) => r.sync !== "Synced" || failed(r) ||
  (r.health==="Healthy" && r.ready!=null && r.desired!=null && r.ready<r.desired) ||
  !["Healthy","Progressing"].includes(r.health)

function imageVersion(image: string) {
  const name = image.split("/").pop() ?? image
  return name.replace(/@sha256:([a-f0-9]{12})[a-f0-9]{52}$/, "@$1")
}

function ServiceTable({rows,select,project}:{rows: Release[];select:(row:Release)=>void;project?:string}){
  const groups = new Map<string, {service:string;project:string;dev?:Release;prod?:Release}>()
  for(const row of rows){
    const key=row.project+"/"+row.service
    const group=groups.get(key)??{service:row.service,project:row.project}
    groups.set(key,{...group,[row.environment]:row})
  }
  function cell(row?:Release){
    if(!row)return <span className="text-muted-foreground">—</span>
    return <><button className="focus-ring flex max-w-full flex-col items-start gap-1 text-left hover:underline"
      onClick={()=>select(row)} aria-label={[row.service,row.environment,row.health,row.sync,failed(row)?row.operation:""].join(" ")}>
      <span className="flex flex-wrap items-center gap-2"><StatusBadge status={row.health}/>
        {row.ready!=null && <span>{row.ready} / {row.desired} ready</span>}
        <span className={row.sync==="Synced"?"text-muted-foreground":"text-amber-700 dark:text-amber-400"}>{row.sync}</span>
      </span>
      {failed(row) && <span className="text-destructive">Last sync · {row.operation}</span>}
      <code title={row.images.join(", ")} className="block max-w-full truncate text-xs">
        {row.images[0]?imageVersion(row.images[0]):"Pending image"}{row.images.length>1 && " +"+(row.images.length-1)}
      </code>
      {row.history[0] && <span className="text-xs text-muted-foreground">
        {row.history[0].revision?.slice(0,8)} {row.history[0].deployed && new Date(row.history[0].deployed!).toLocaleString()}
      </span>}
    </button>
    {row.external_url ? <a href={row.external_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-medium underline">
      {modeName(row.exposure)} · Open ↗
    </a> : row.managed && row.exposure==="internal" && <span className="text-xs text-muted-foreground">Internal</span>}</>
  }
  return <Table className="table-fixed @max-3xl/main:block @max-3xl/main:[&_td]:block [&_td]:whitespace-normal [&_td]:align-top [&_td]:[overflow-wrap:anywhere]">
    <TableHeader className="@max-3xl/main:sr-only"><TableRow>{["Service","Development","Production","Action"].map(h=><TableHead key={h} className={h==="Action"?"w-28":undefined}>{h}</TableHead>)}</TableRow></TableHeader>
    <TableBody className="@max-3xl/main:block">{Array.from(groups,([key,g])=><TableRow className="@max-3xl/main:block" key={key}>
      <TableCell><button className="focus-ring font-medium underline underline-offset-4" onClick={()=>select((g.dev??g.prod)!)}>{g.service}</button>
      {!project&&<Link className="block text-xs text-muted-foreground hover:underline" to={"/projects/"+g.project+"/deployments"}>{g.project}</Link>}</TableCell>
      <TableCell><span className="text-xs text-muted-foreground @3xl/main:hidden">Development </span>{cell(g.dev)}</TableCell><TableCell><span className="text-xs text-muted-foreground @3xl/main:hidden">Production </span>{cell(g.prod)}</TableCell>
      <TableCell>{g.dev && g.prod && g.dev.images[0] && g.dev.images[0]===g.prod.images[0] && g.prod.health==="Healthy" && !attention(g.prod)
        ? <span className="text-xs text-muted-foreground">Same image</span> : g.dev && <Promote row={g.dev}/>}</TableCell>
    </TableRow>)}</TableBody>
  </Table>
}

export function Deployments({project,canRegister,production}: {project?: string; canRegister?: boolean; production?: boolean}) {
  const query = useQuery({...deploymentQuery(project), refetchInterval: refreshInterval})
  const [params, setParams] = useSearchParams()
  function update(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== "release") next.delete("release")
    setParams(next, {replace: key === "q"})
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
      action={<Refresh busy={query.isFetching} updated={query.dataUpdatedAt} refresh={()=>void query.refetch()} />} />}
    <ServiceOperations key={selected} project={selected ?? undefined}/>
    {query.isPending ? <LoadingState/> : query.isError ?
      <ErrorState error={query.error} retry={()=>void query.refetch()}/> :
      <Card className="min-w-0 gap-4 p-5 shadow-none">
        <div className="flex flex-wrap gap-2">
          {groups.map(g=><button key={g.value} aria-pressed={filter===g.value}
            className="focus-ring rounded-md border px-3 py-2 text-sm hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            onClick={()=>update("status",g.value)}>{g.label} · {g.count}</button>)}
          {project && canRegister && <RegisterService project={project} production={!!production} env={environment}/>}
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
          Showing {visible.length} matching deployments. A dash means no match in that environment.
        </p>}
        {!visible.length ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">
          {filtering ? "No deployments match these filters." : "No service deployments registered yet."}</p> :
          <ServiceTable rows={visible} project={project} select={r=>update("release",r.application)}/>}
        {detail && <DeploymentSheet key={detail.application} release={detail} close={()=>update("release","")}/>}
      </Card>}
  </>
}

export function RecentDeployments({project}:{project?:string}) {
  const query = useQuery({...deploymentQuery(project),refetchInterval:30_000})
  const items = [...(query.data ?? [])].filter(r=>r.history[0]?.deployed)
    .sort((a,b)=>Date.parse(b.history[0].deployed!)-Date.parse(a.history[0].deployed!)).slice(0,4)
  const base = project ? "/projects/"+project+"/deployments" : "/deployments"
  return <Card className="min-w-0 gap-3 p-5 text-sm shadow-none">
    <div className="flex justify-between"><h2 className="font-semibold">Recent deployments</h2>
      <Link className="text-primary hover:underline" to={base}>View all</Link></div>
    {query.data?.some(attention) && <Link className="text-amber-700 underline dark:text-amber-400" to={base+"?status=attention"}>
      Needs attention · {query.data.filter(attention).length}
    </Link>}
    {!items.length && <p className="text-muted-foreground">{query.isPending?"Loading…":query.isError?"Deployments unavailable.":"No deployments yet."}</p>}
    {items.map(r=><Link key={r.application} className="flex flex-wrap items-center gap-2 border-t pt-3 hover:underline"
      to={base+"?env="+r.environment+"&release="+r.application}>
      <strong className="break-all">{r.service}</strong><span>{!project && r.project+" · "}{r.environment}</span>
      <StatusBadge status={r.health}/>{failed(r) && <span className="text-destructive">Last sync · {r.operation}</span>}<time className="ml-auto text-xs text-muted-foreground">{new Date(r.history[0].deployed!).toLocaleString()}</time>
    </Link>)}
  </Card>
}
