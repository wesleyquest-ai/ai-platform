import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Badge } from "@/components/ui/badge"
import { projectsQuery, type KubernetesProject, type Project } from "./api"

type ProjectRow = Project | KubernetesProject

const projectColumn: ColumnDef<ProjectRow> = {
  accessorKey: "name", header: "Project", cell: ({ row }) => (
    <Link className="focus-ring font-semibold text-primary underline-offset-4 hover:underline"
      to={`/projects/${encodeURIComponent(row.original.id)}`}>{row.original.name}</Link>
  ),
}

const namespaceColumn: ColumnDef<ProjectRow> = { accessorKey: "namespace", header: "Namespace" }
const statusColumn: ColumnDef<ProjectRow> = {
  accessorKey: "status", header: "Status", filterFn: "equalsString",
  cell: ({ row }) => <StatusBadge status={row.original.status} />,
}

const demoColumns: ColumnDef<ProjectRow>[] = [
  projectColumn,
  { accessorKey: "team", header: "Team" },
  { accessorKey: "environment", header: "Environment" },
  namespaceColumn,
  statusColumn,
]

const liveColumns: ColumnDef<ProjectRow>[] = [
  projectColumn,
  namespaceColumn,
  { accessorKey: "pod_count", header: "Pods", cell: ({ row }) => (
    "pod_count" in row.original ? row.original.pod_count ?? "Unavailable" : null
  ) },
  statusColumn,
]

export function Projects() {
  const query = useQuery(projectsQuery)
  const projects = query.data
  return <>
    <PageHeading title="Projects" description="Browse project namespaces, workloads, and resource quotas."
      demo={projects?.demo ?? false}
      action={projects && !projects.demo ? <Badge variant="outline">Kubernetes</Badge> : undefined} />
    {query.isPending && <LoadingState />}
    {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {projects && <DataTable data={projects.items} columns={projects.demo ? demoColumns : liveColumns} noun="projects" />}
  </>
}
