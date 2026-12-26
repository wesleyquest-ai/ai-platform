import { QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Choice, choices, SearchField, ClearFilters } from "@/components/common/filters"
import { mineQuery } from "./api"
import { Workspaces as ProjectWorkspaces } from "./workspace-list"
import { projectsQuery } from "../projects/api"
import { useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { Terminal } from "lucide-react"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { Refresh } from "@/components/common/refresh"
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
  const projects=useDashboardQuery({ ...projectsQuery, refetchInterval: false })
  const query = useQuery({...workspacesQuery,enabled:!!projects.data?.demo})
  if (!projects.data) return <QueryFeedback query={projects} />
  if (!projects.data.demo) return <><QueryFeedback query={projects} /><PersonalWorkspaces /></>
  return <>
    <PageHeading title="Workspaces" description="Browse development environments and their current status." />
    <QueryFeedback query={query} />
    {query.data && <DataTable data={query.data.items} columns={columns} noun="workspaces" />}
  </>
}

function PersonalWorkspaces() {
  const query=useDashboardQuery(mineQuery)
  const [params,setParams]=useSearchParams()
  const project=params.get("project")??""
  const state=params.get("state")??""
  const search=params.get("q")??""
  function filter(key:string,value:string) {
    const next=new URLSearchParams(params)
    if (key === "project") next.delete("create")
    if(value) next.set(key,value)
    else next.delete(key)
    setParams(next,{replace:true})
  }
  if (!query.data) return <QueryFeedback query={query} />
  const entries=Object.entries(query.data.projects)
  const filtered = !!state || !!search.trim()
  const visible = entries.filter(([key])=>!project || project===key).map(([key,inv])=>{
    const items=inv?.items.filter(w=>(!state||state===w.state)&&w.name.toLowerCase().includes(search.trim().toLowerCase()))
    return [key,inv && {...inv,items:items ?? []}] as const
  }).filter(([,inv])=>!filtered || !inv || inv.items.length)
  const count = visible.reduce((n,[,inv])=>n+(inv?.items.length??0),0)
  return <>
    <PageHeading title="Workspaces" description="Your personal development environments" demo={false} action={<Refresh updated={query.dataUpdatedAt} />}/>
    <QueryFeedback query={query} />
    {!query.data.enabled ? <p>Workspaces are disabled.</p> : !entries.length ?
      <p>Workspace access requires the developer or owner role.</p> : <>
      <div className="flex flex-wrap gap-2">
        <SearchField label="Search workspaces" value={search} onChange={v=>filter("q",v)}/>
        <Choice searchable label="Project" value={project} onChange={v=>filter("project",v)}
          options={[["","All projects"],...choices(entries.map(([key])=>key).sort())]}/>
        <Choice label="State" value={state} onChange={v=>filter("state",v)}
          options={[["","All states"],...choices([...new Set([...entries.flatMap(([,inv])=>inv?.items.map(w=>w.state)??[]),state])].filter(Boolean))]}/>
        {(project || state || search) && <ClearFilters clear={()=>setParams({})}/>}
      </div>
      <p role="status" className="text-sm text-muted-foreground">{project && !(project in query.data.projects) ? "Project unavailable." :
        !visible.length ? "No matching workspaces." : count+" workspace"+(count===1?"":"s")}</p>
      {visible.map(([key,inv])=>{
        if(!inv)return <p key={key} role="alert">{key} · Workspaces unavailable</p>
        return <ProjectWorkspaces key={key} project={key} inventory={inv} refresh={()=>void query.refetch()}/>
      })}
    </>}
  </>
}
