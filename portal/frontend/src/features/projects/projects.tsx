import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { FolderKanban } from "lucide-react"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Badge } from "@/components/ui/badge"
import { projectsQuery, type KubernetesProject, type Project, type ProjectDirectory } from "./api"

type ProjectRow = Project | KubernetesProject

const projectColumn: ColumnDef<ProjectRow> = {
  accessorKey: "name", header: "Project", cell: ({ row }) => (
    <Link className="focus-ring inline-flex max-w-full items-center gap-2 font-semibold whitespace-normal hover:text-primary"
      to={`/projects/${encodeURIComponent(row.original.id)}`}>
      <span className="hidden size-7 shrink-0 place-items-center rounded-md bg-muted/70 text-primary @lg/table:grid">
        <FolderKanban className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{row.original.name}</span>
    </Link>
  ),
}

const namespaceColumn: ColumnDef<ProjectRow> = { accessorKey: "namespace", header: "Namespace" }
const statusColumn: ColumnDef<ProjectRow> = {
  accessorKey: "status", header: "Status", filterFn: "equalsString",
  cell: ({ row }) => <StatusBadge status={row.original.status} />,
}

const demoColumns: ColumnDef<ProjectRow>[] = [
  projectColumn,
  statusColumn,
  { accessorKey: "team", header: "Team" },
  { accessorKey: "environment", header: "Environment" },
  namespaceColumn,
]

const podColumn: ColumnDef<ProjectRow> = { accessorKey: "pod_count", header: "Pods", cell: ({ row }) => (
  "pod_count" in row.original ? row.original.pod_count ?? "Unavailable" : null
) }

const liveColumns: ColumnDef<ProjectRow>[] = [
  projectColumn,
  statusColumn,
  podColumn,
  namespaceColumn,
]

const demoPreviewColumns = [projectColumn, statusColumn]
const livePreviewColumns = [projectColumn, statusColumn, podColumn]
const secondaryColumns = ["team", "environment", "namespace", "pod_count"]
const attentionStatuses = new Set(["Needs attention", "Unavailable", "Provisioning"])

export function ProjectTable({ projects, preview = false }: { projects: ProjectDirectory; preview?: boolean }) {
  const columns = projects.demo
    ? (preview ? demoPreviewColumns : demoColumns)
    : (preview ? livePreviewColumns : liveColumns)
  const data = preview ? [...projects.items].sort((a, b) =>
    Number(attentionStatuses.has(b.status)) - Number(attentionStatuses.has(a.status)),
  ).slice(0, 5) : projects.items
  return <DataTable data={data} columns={columns} noun="projects" preview={preview} secondaryColumns={secondaryColumns} />
}

export function Projects() {
  const query = useQuery(projectsQuery)
  const projects = query.data
  return <>
    <PageHeading title="Projects" description="Browse project namespaces, workloads, and resource quotas."
      demo={projects?.demo ?? false}
      action={projects && !projects.demo ? <Badge variant="outline">Kubernetes</Badge> : undefined} />
    {query.isPending && <LoadingState />}
    {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {projects && <ProjectTable projects={projects} />}
  </>
}
