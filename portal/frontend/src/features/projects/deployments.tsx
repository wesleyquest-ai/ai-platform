import { Promote } from "./promotion"
import { ServiceOperations } from "./service-operations"
import { useQuery } from "@tanstack/react-query"
import { Link, useSearchParams } from "react-router"
import { apiQuery } from "@/lib/api"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { Badge } from "@/components/ui/badge"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

import { RegisterService } from "./register-service"
import { DeploymentSheet, refreshInterval } from "./deployment-sheet"

export type Release = {
  managed?:boolean; production_configured?:boolean
  project: string; service: string; application: string; environment: string; namespace: string
  health: string; sync: string; revision: string | null; operation: string | null
  ready: number | null; desired: number | null; images: string[]; conditions: string[]
  history: {revision: string | null; deployed: string | null}[]
}

export const deploymentQuery = (project?: string) =>
  apiQuery<Release[]>("/deployments" + (project ? "?project=" + encodeURIComponent(project) : ""))

const control = "h-9 rounded-md border bg-background px-3 text-sm"
const attention = (r: Release) => r.sync !== "Synced" || ["Failed","Error"].includes(r.operation ?? "") ||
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
    return <button className="focus-ring flex flex-col items-start gap-1 text-left hover:underline"
      onClick={()=>select(row)} aria-label={row.service+" "+row.environment}>
      <span className="flex items-center gap-2"><Badge variant={row.health==="Healthy"?"secondary":"outline"}>{row.health}</Badge>
      {row.ready!=null && <span>{row.ready} / {row.desired}</span>}{row.sync!=="Synced"&&row.sync}</span>
      <code title={row.images[0]} className="text-xs">{row.images[0]?imageVersion(row.images[0]):"Pending image"}</code>
    </button>
  }
  return <Table>
    <TableHeader><TableRow>{["Service","Development","Production","Action"].map(h=><TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{Array.from(groups,([key,g])=><TableRow key={key}>
      <TableCell><button className="focus-ring font-medium underline underline-offset-4" onClick={()=>select((g.dev??g.prod)!)}>{g.service}</button>
      {!project&&<Link className="block text-xs text-muted-foreground hover:underline" to={"/projects/"+g.project+"/deployments"}>{g.project}</Link>}</TableCell>
      <TableCell>{cell(g.dev)}</TableCell><TableCell>{cell(g.prod)}</TableCell>
      <TableCell>{g.dev && g.prod && g.dev.images[0] && g.dev.images[0]===g.prod.images[0] && g.prod.health==="Healthy" && g.prod.sync==="Synced"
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
    [r.project,r.service,r.environment,...r.images,...r.history.map(h=>h.revision)].join(" ").toLowerCase().includes(search.toLowerCase()))
  const overview=!environment && !filter && !search
  const groups = [
    {label:"All deployments", value:"", count:scoped.length},
    {label:"Healthy", value:"Healthy", count:scoped.filter(r => r.health==="Healthy").length},
    {label:"Progressing", value:"Progressing", count:scoped.filter(r => r.health==="Progressing").length},
    {label:"Needs attention", value:"attention", count:scoped.filter(attention).length},
  ]
  const visible = scoped.filter(r => !filter || (filter==="attention" ? attention(r) : r.health===filter))
  const detail = rows.find(r => r.application === params.get("release"))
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
          <input className={control+" min-w-0 flex-1"} type="search" aria-label="Search deployments"
            placeholder="Search services, projects, images or revisions" value={search} onChange={e=>update("q",e.target.value)}/>
          <select className={control} aria-label="Environment" value={environment} onChange={e=>update("env",e.target.value)}>
            <option value="">All environments</option><option value="dev">Development</option><option value="prod">Production</option>
          </select>
          {!project && <select className={control} aria-label="Project" value={selected ?? ""} onChange={e=>update("project",e.target.value)}>
            <option value="">All projects</option>
            {[...new Set((query.data ?? []).map(r=>r.project))].sort().map(id=><option key={id}>{id}</option>)}
          </select>}
        </div>
        {!visible.length ? <p role="status" className="py-10 text-center text-sm text-muted-foreground">
          {rows.length ? "No deployments match these filters." : "No service deployments registered yet."}</p> :
          overview ? <ServiceTable rows={visible} project={project} select={r=>update("release",r.application)}/> :
          <Table>
            <TableHeader><TableRow>{["Service","Environment","Image","Deployed GitOps","Sync","Health","Ready pods","Last deployment"].map(h=>
              <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{visible.map(r=><TableRow key={r.application} data-state={detail===r?"selected":undefined}>
              <TableCell><button className="focus-ring font-medium underline underline-offset-4" aria-expanded={detail===r}
                onClick={()=>update("release",detail===r?"":r.application)}>{r.service}</button> {r.environment==="dev" && <Promote row={r}/>}
                {!project && <Link className="block text-xs text-muted-foreground hover:underline"
                  to={"/projects/"+r.project+"/deployments?env="+r.environment}>{r.project}</Link>}</TableCell>
              <TableCell>{r.environment==="prod"?"Production":"Development"}</TableCell>
              <TableCell className="max-w-56 truncate" title={r.images.join(", ")}>{r.images[0] ? imageVersion(r.images[0]) : "—"}
                {r.images.length>1 && <span> +{r.images.length-1}</span>}</TableCell>
              <TableCell><code title={r.history[0]?.revision ?? undefined}>{r.history[0]?.revision?.slice(0,8) || "—"}</code></TableCell>
              <TableCell><Badge variant={r.sync==="Synced"?"secondary":"outline"}>{r.sync}</Badge></TableCell>
              <TableCell className={r.health==="Healthy"?"text-emerald-700 dark:text-emerald-400":r.health==="Degraded"?"text-destructive":""}>
                {r.health}{["Failed","Error"].includes(r.operation ?? "") && <div className="text-destructive">Sync {r.operation}</div>}</TableCell>
              <TableCell>{r.ready==null?"—":r.ready+" / "+r.desired}</TableCell>
              <TableCell>{r.history[0]?.deployed ? new Date(r.history[0].deployed).toLocaleString():"—"}</TableCell>
            </TableRow>)}</TableBody>
          </Table>}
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
    {!items.length && <p className="text-muted-foreground">{query.isPending?"Loading…":query.isError?"Deployments unavailable.":"No deployments yet."}</p>}
    {items.map(r=><Link key={r.application} className="flex flex-wrap items-center gap-2 border-t pt-3 hover:underline"
      to={base+"?env="+r.environment+"&release="+r.application}>
      <strong className="break-all">{r.service}</strong><span>{!project && r.project+" · "}{r.environment}</span>
      <Badge variant="outline">{r.health}</Badge><time className="ml-auto text-xs text-muted-foreground">{new Date(r.history[0].deployed!).toLocaleString()}</time>
    </Link>)}
  </Card>
}
