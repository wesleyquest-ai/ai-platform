import type { ColumnDef } from "@tanstack/react-table"
import { Link } from "react-router"
import { FolderKanban } from "lucide-react"
import { QuotaMeter } from "@/components/common/resource-meter"
import { StatusBadge } from "@/components/common/status-badge"
import { Favorite, type ProjectInfo } from "./preferences"
import { attentionStatuses, type KubernetesProject, type Project } from "./api"
type ProjectRow = (Project | KubernetesProject) & { info?: ProjectInfo }

const projectColumn: ColumnDef<ProjectRow> = {
  id: "name",
  accessorFn: (row) => row.name + " " + row.id,
  header: "Project",
  cell: ({ row }) => (
    <div className="flex min-w-0 items-center gap-1 @lg/table:min-w-48">
      <Favorite id={row.original.id} info={row.original.info} />
      <Link
        title={row.original.info?.description}
        className="focus-ring inline-flex max-w-full items-center gap-2 font-semibold whitespace-normal hover:text-primary"
        to={`/projects/${encodeURIComponent(row.original.id)}`}
      >
        <span className="hidden size-7 shrink-0 place-items-center rounded-md bg-muted/70 text-primary @lg/table:grid">
          <FolderKanban className="size-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {row.original.name}
          {row.original.name !== row.original.id && (
            <span className="block text-xs font-normal text-muted-foreground">{row.original.id}</span>
          )}
          {"pod_count" in row.original && row.original.pod_count != null && (
            <span className="block text-xs font-normal text-muted-foreground @lg/table:hidden">
              {row.original.development_status && (
                <span className="block">Dev · {row.original.development_status}</span>
              )}
              {row.original.production_status && (
                <span className="block">Prod · {row.original.production_status}</span>
              )}
              Pods · {row.original.pod_count}
              {row.original.pod_quota && " / " + row.original.pod_quota}
            </span>
          )}
        </span>
      </Link>
    </div>
  ),
}

const namespaceColumn: ColumnDef<ProjectRow> = { accessorKey: "namespace", header: "Namespace" }
const statusColumn: ColumnDef<ProjectRow> = {
  accessorKey: "status",
  header: "Status",
  filterFn: (row, _, value) =>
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

const podColumn: ColumnDef<ProjectRow> = {
  accessorKey: "pod_count",
  header: "Pods",
  cell: ({ row }) =>
    "pod_count" in row.original ? (
      row.original.pod_count == null ? (
        "Unavailable"
      ) : (
        <div className="min-w-20 space-y-2 text-xs tabular-nums">
          {row.original.pod_count}
          {row.original.pod_quota ? " / " + row.original.pod_quota : ""}
          <QuotaMeter
            resource="pods"
            label={row.original.id + " pod quota"}
            used={row.original.pod_count}
            hard={row.original.pod_quota ?? null}
          />
        </div>
      )
    ) : null,
}

const demoPreviewColumns = [projectColumn, statusColumn]
const secondaryColumns = [
  "dev",
  "prod",
  "updated",
  "team",
  "environment",
  "namespace",
  "lifecycle",
  "pod_count",
  "role",
  "members",
  "workspaces",
]

export type { ProjectRow }
export { projectColumn, statusColumn, podColumn, demoColumns, demoPreviewColumns, secondaryColumns }
