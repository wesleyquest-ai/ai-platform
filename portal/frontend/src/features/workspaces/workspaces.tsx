import { mineQuery, Workspaces as ProjectWorkspaces } from "../projects/workspaces"
import { projectsQuery } from "../projects/api"
import { useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { Terminal } from "lucide-react"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { apiQuery, type DemoList } from "@/lib/api"

type Workspace = { id: string; name: string; project: string; owner: string; template: string; status: string }
const workspacesQuery = apiQuery<DemoList<Workspace>>("/workspaces")
const columns: ColumnDef<Workspace>[] = [
  { accessorKey: "name", header: "Workspace", cell: ({ row }) => (
    <span className="inline-flex items-center gap-2.5 font-semibold">
      <span className="grid size-8 place-items-center rounded-lg border bg-muted/50 text-muted-foreground">
        <Terminal className="size-4" aria-hidden="true" />
      </span>
      {row.original.name}
    </span>
  ) },
  { accessorKey: "project", header: "Project", cell: ({ row }) => (
    <Link className="focus-ring text-primary underline-offset-4 hover:underline"
      to={`/projects/${encodeURIComponent(row.original.project)}`}>{row.original.project}</Link>
  ) },
  { accessorKey: "owner", header: "Owner" },
  { accessorKey: "template", header: "Template" },
  { accessorKey: "status", header: "Status", filterFn: "equalsString", cell: ({ row }) => <StatusBadge status={row.original.status} /> },
]

export function Workspaces() {
  const projects=useQuery(projectsQuery)
  const query = useQuery({...workspacesQuery,enabled:!!projects.data?.demo})
  if(projects.isError)return <ErrorState error={projects.error} retry={()=>void projects.refetch()}/>
  if(!projects.data)return <LoadingState/>
  if(!projects.data.demo)return <PersonalWorkspaces/>
  return <>
    <PageHeading title="Workspaces" description="Browse development environments and their current status." />
    {query.isPending && <LoadingState />}
    {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {query.data && <DataTable data={query.data.items} columns={columns} noun="workspaces" />}
  </>
}

function PersonalWorkspaces() {
  const query=useQuery({...mineQuery,refetchInterval:15000})
  const [params,setParams]=useSearchParams()
  const project=params.get("project")??""
  const state=params.get("state")??""
  const search=params.get("q")??""
  function filter(key:string,value:string) {
    const next=new URLSearchParams(params)
    if(value) next.set(key,value)
    else next.delete(key)
    setParams(next,{replace:true})
  }
  if(query.isPending)return <LoadingState/>
  if(query.isError)return <ErrorState error={query.error} retry={()=>void query.refetch()}/>
  const entries=Object.entries(query.data.projects)
  const control="h-9 min-w-0 rounded-md border bg-background px-3 text-sm"
  const visible=entries.filter(([key])=>!project || project===key)
  return <>
    <PageHeading title="Workspaces" description="Your personal development environments" demo={false}/>
    {!query.data.enabled ? <p>Workspaces are disabled.</p> : !entries.length ?
      <p>Workspace access requires the developer or owner role.</p> : <>
      <div className="flex flex-wrap gap-2">
        <select className={control} aria-label="Project" value={project} onChange={e=>filter("project",e.target.value)}>
          <option value="">All projects</option>{entries.map(([key])=><option key={key}>{key}</option>)}
        </select>
        <select className={control} aria-label="State" value={state} onChange={e=>filter("state",e.target.value)}>
          <option value="">All states</option>{[...new Set([...entries.flatMap(([,inv])=>inv?.items.map(w=>w.state)??[]),state])].filter(Boolean).map(s=><option key={s}>{s}</option>)}
        </select>
        <input type="search" className={control+" flex-1"} placeholder="Search workspaces" aria-label="Search workspaces" value={search} onChange={e=>filter("q",e.target.value)}/>
      </div>
      {!visible.length && <p>Project unavailable.</p>}
      {visible.map(([key,inv])=>{
        if(!inv)return <p key={key} role="alert">{key} · Workspaces unavailable</p>
        const items=inv.items.filter(w=>(!state||state===w.state)&&w.name.toLowerCase().includes(search.toLowerCase()))
        return <ProjectWorkspaces key={key} project={key} filtered={!!state || !!search} inventory={{...inv,items}} refresh={()=>void query.refetch()}/>
      })}
    </>}
  </>
}
