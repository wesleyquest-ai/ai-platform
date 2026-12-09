import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { projectsQuery, type Project } from "./api"

const columns: ColumnDef<Project>[] = [
  { accessorKey: "name", header: "Project", cell: ({ row }) => (
    <Link className="focus-ring font-semibold text-primary underline-offset-4 hover:underline"
      to={`/projects/${encodeURIComponent(row.original.id)}`}>{row.original.name}</Link>
  ) },
  { accessorKey: "team", header: "Team" },
  { accessorKey: "environment", header: "Environment" },
  { accessorKey: "namespace", header: "Namespace" },
  { accessorKey: "status", header: "Status", filterFn: "equalsString", cell: ({ row }) => <StatusBadge status={row.original.status} /> },
]

export function Projects() {
  const query = useQuery(projectsQuery)
  return <>
    <PageHeading title="Projects" description="Browse project namespaces, workloads, and resource quotas." />
    {query.isPending && <LoadingState />}
    {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {query.data && <DataTable data={query.data.items} columns={columns} noun="projects" />}
  </>
}
