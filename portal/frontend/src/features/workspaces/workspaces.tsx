import { projectsQuery } from "../projects/api"
import { Navigate } from "react-router"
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
  if(!projects.data.demo)return <Navigate replace to="/projects"/>
  return <>
    <PageHeading title="Workspaces" description="Browse development environments and their current status." />
    {query.isPending && <LoadingState />}
    {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {query.data && <DataTable data={query.data.items} columns={columns} noun="workspaces" />}
  </>
}
