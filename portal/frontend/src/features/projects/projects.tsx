import { useMemo } from "react"
import { useNavigate } from "react-router"
import { Button } from "@/components/ui/button"
import { sessionQuery } from "../auth/api"
import { Ellipsis, Plus } from "lucide-react"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"
import type { Editor } from "./project-manager"
import { DeletionHistory, deletionQuery } from "./deletions"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { FolderKanban } from "lucide-react"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Refresh } from "@/components/common/refresh"
import { metrics } from "../infrastructure/utilization"
import { ProjectResource, useProjectResources } from "./project-resources"
import { projectsQuery, type KubernetesProject, type Project, type ProjectDirectory } from "./api"

type ProjectRow = (Project | KubernetesProject) & { measured?: {cpu_cores:number|null; memory_bytes:number|null} }

const projectColumn: ColumnDef<ProjectRow> = {
  id: "name", accessorFn: row => row.name + " " + row.id, header: "Project", cell: ({ row }) => (
    <Link className="focus-ring inline-flex max-w-full items-center gap-2 font-semibold whitespace-normal hover:text-primary"
      to={`/projects/${encodeURIComponent(row.original.id)}`}>
      <span className="hidden size-7 shrink-0 place-items-center rounded-md bg-muted/70 text-primary @lg/table:grid">
        <FolderKanban className="size-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{row.original.name}
        {row.original.name !== row.original.id && <span className="block text-xs font-normal text-muted-foreground">{row.original.id}</span>}
        {"pod_count" in row.original && row.original.pod_count != null &&
          <span className="block text-xs font-normal text-muted-foreground @lg/table:hidden">
            Pods · {row.original.pod_count}{row.original.pod_quota && " / " + row.original.pod_quota}
          </span>}
      </span>
    </Link>
  ),
}

const namespaceColumn: ColumnDef<ProjectRow> = { accessorKey: "namespace", header: "Namespace" }
const statusColumn: ColumnDef<ProjectRow> = {
  accessorKey: "status", header: "Status", filterFn: (row, _, value) =>
    value === "attention" ? attentionStatuses.has(row.original.status) : row.original.status === value,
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
  "pod_count" in row.original ? row.original.pod_count == null ? "Unavailable" : row.original.pod_count + (row.original.pod_quota ? " / " + row.original.pod_quota : "") : null
) }

const demoPreviewColumns = [projectColumn, statusColumn]
const secondaryColumns = ["team", "environment", "namespace", "lifecycle", "pod_count", "cpu_cores", "memory_bytes"]
const attentionStatuses = new Set(["Needs attention", "Unavailable", "Provisioning"])

export function ProjectTable({ projects, preview = false, usage, edit }: {
  edit?: (editor: Editor) => void
  projects: ProjectDirectory; preview?: boolean; usage: ReturnType<typeof useProjectResources>
}) {
  const jobs = useQuery({...deletionQuery, enabled:!!edit})
  const liveColumns: ColumnDef<ProjectRow>[] = [projectColumn, statusColumn, podColumn]
  if (!preview) liveColumns.splice(1, 0, { id: "environment", header: "Environments", cell: ({row}) => <div className="text-xs">
    <Link className="hover:underline" to={`/projects/${row.original.id}/development`}>Development</Link>
    <div className="text-muted-foreground">Production · Not provisioned</div>
  </div> })
  for (const metric of metrics) {
    liveColumns.push({
      id: metric.key,
      enableGlobalFilter: false,
      accessorFn: row => row.measured?.[metric.key] ?? undefined,
      sortUndefined: "last", sortDescFirst: true,
      header: ({column}) => {
        const sort = column.getIsSorted()
        const Icon = sort === "desc" ? ArrowDown : sort ? ArrowUp : ArrowUpDown
        return preview ? metric.title : <button className="focus-ring flex items-center gap-1" type="button"
          aria-label={"Sort by " + metric.title + " usage"} onClick={column.getToggleSortingHandler()}>
          {metric.title} <Icon aria-hidden size={13} /></button>
      },
      cell: ({ row }) => <ProjectResource query={usage} id={row.original.id} metric={metric} />,
    })
  }
  if (edit) {
    liveColumns.splice(2, 0, { id:"lifecycle", header:"Project state", cell: ({row}) => <StatusBadge status={jobs.data?.jobs.find(j => j.project===row.original.id)?.state || ("lifecycle" in row.original && row.original.lifecycle) || "Unavailable"} /> })
    liveColumns[liveColumns.indexOf(statusColumn)] = {...statusColumn, header:"Workloads"}
  }
  if (edit) liveColumns.push({ id: "actions", header: () => <span className="sr-only">Actions</span>, cell: ({row}) => {
    const id = row.original.id
    return <DropdownMenu>
      <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`Actions for ${id}`}><Ellipsis /></Button></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild><Link to={`/projects/${id}`}>View details</Link></DropdownMenuItem>
        <DropdownMenuItem onSelect={() => edit({id, mode:"edit"})}>Edit project</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => edit({id, mode:"resources"})}>Manage resources</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => edit({id, mode:"delete"})}>Permanently delete project</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  }})
  const columns = projects.demo ? (preview ? demoPreviewColumns : demoColumns) : liveColumns
  const data = useMemo(() => {
    if (preview) return [...projects.items].sort((a,b) =>
      Number(attentionStatuses.has(b.status)) - Number(attentionStatuses.has(a.status)),
    ).slice(0,5)
    const readings = usage.data?.status === "live" ? usage.data.projects : undefined
    return projects.items.map(row => ({ ...row, measured: readings?.[row.id]?.usage }))
  }, [preview,projects.items,usage.data])
  return <DataTable data={data} columns={columns} noun="projects" preview={preview} extraStatuses={["attention"]} secondaryColumns={secondaryColumns} />
}

export function Projects() {
  const navigate = useNavigate()
  const session = useQuery(sessionQuery)
  const query = useQuery({ ...projectsQuery, refetchInterval: 30_000 })
  const usage = useProjectResources(query.data?.demo === false)
  const projects = query.data
  const operator = projects?.demo === false && session.data?.user?.admin
  return <>
    <PageHeading title="Projects" description={projects?.demo ? "Browse projects and workloads." : "Development usage / quota limits · Refreshes every 30s"}
      demo={projects?.demo ?? false}
      action={<>
        {operator && <Button onClick={() => navigate("/projects/new")}>
          <Plus /> New project
        </Button>}
        <Refresh busy={query.isFetching || usage.isFetching} updated={query.dataUpdatedAt}
        refresh={() => { void query.refetch(); if (projects?.demo === false) void usage.refetch() }} />
      </>} />
    {query.isPending && <LoadingState />}
    {query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
    {usage.isError && <p role="status">Resource measurements may be unavailable or out of date.</p>}
    {projects && !projects.demo && <dl className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-4">
      {[
        ["Total projects",projects.items.length],
        ["Healthy workloads",projects.items.filter(p=>p.status==="Healthy").length],
        ["No workloads",projects.items.filter(p=>p.status==="No workloads").length],
        ["Needs attention",projects.items.filter(p=>attentionStatuses.has(p.status)).length],
      ].map(([label,value]) => <div key={label} className="rounded-xl border bg-card p-4">
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      </div>)}
    </dl>}
    {operator && <DeletionHistory />}
    {projects && <ProjectTable projects={projects} usage={usage} edit={operator ? ({id, mode}) => navigate(`/projects/${id}/settings?section=${mode}`) : undefined} />}
  </>
}
