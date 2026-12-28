import { SummaryCards } from "@/components/common/summary-cards"
import { ViewTabs } from "@/components/common/view-tabs"
import { Tabs, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { operationLabels } from "@/components/operations/labels"
import { QuotaMeter } from "@/components/common/resource-meter"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Favorite, roleFor, usePreferences, type ProjectInfo } from "./preferences"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { useMemo } from "react"
import { apiQuery } from "@/lib/api"
import { pageNumber } from "@/lib/list"
import { keepPreviousData } from "@tanstack/react-query"
import { useNavigate, useSearchParams } from "react-router"
import { Button } from "@/components/ui/button"
import { sessionQuery } from "../auth/api"
import { Ellipsis, Plus } from "lucide-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { Editor } from "./project-manager"
import { latestProjects } from "@/components/operations/api"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { FolderKanban } from "lucide-react"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { Refresh } from "@/components/common/refresh"
import { mineQuery } from "../workspaces/api"
import { hasWorkspaceRole } from "@/config/navigation"
import { type KubernetesProject, type Project, type ProjectDirectory } from "./api"

import { metrics } from "../infrastructure/utilization"
import type { ComputeResources } from "../infrastructure/api"
export type ProjectUsage = Record<string, { usage: ComputeResources }>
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
const attentionStatuses = new Set(["Needs attention", "Unavailable", "Provisioning"])

export function ProjectTable({
  projects,
  usage,
  preview = false,
  edit,
}: {
  edit?: (editor: Editor) => void
  projects: ProjectDirectory
  usage?: ProjectUsage
  preview?: boolean
}) {
  const user = useQuery(sessionQuery).data?.user
  const prefs = usePreferences(!preview && !projects.demo)
  const [scope, setScope] = useUrlFilter("scope", "all")
  const jobs = useDashboardQuery({ ...latestProjects, enabled: !!edit, refetchInterval: false })
  const mine = useDashboardQuery({
    ...mineQuery,
    enabled: !preview && !projects.demo && hasWorkspaceRole(user),
  })
  const liveColumns: ColumnDef<ProjectRow>[] = [projectColumn, statusColumn]
  if (!preview) {
    for (const env of ["dev", "prod"] as const) {
      liveColumns.push({
        id: env,
        header: env === "dev" ? "Development" : "Production",
        cell: ({ row }) => {
          const item = row.original
          if (!("pod_count" in item)) return null
          const state = env === "dev" ? (item.development_status ?? item.status) : item.production_status
          return state ? (
            <Link className="focus-ring" to={"/projects/" + item.id + "/resources?env=" + env}>
              <StatusBadge status={state} />
            </Link>
          ) : (
            "—"
          )
        },
      })
    }
    liveColumns.push(
      {
        id: "role",
        accessorFn: (row) => roleFor(user, row.id),
        enableGlobalFilter: false,
        sortUndefined: "last",
        header: "My role",
        cell: ({ row }) => roleFor(user, row.original.id),
      },
      {
        id: "members",
        accessorFn: (row) => row.info?.members,
        enableGlobalFilter: false,
        sortUndefined: "last",
        header: "Members",
        cell: ({ row }) => row.original.info?.members ?? "—",
      },
    )
    if (hasWorkspaceRole(user))
      liveColumns.push({
        id: "workspaces",
        header: "My workspaces",
        cell: ({ row }) => {
          const id = row.original.id
          const inventory = mine.data?.projects[id]
          return inventory ? (
            <Link className="underline" to={"/projects/" + id + "/workspaces"}>
              {inventory.items.length}
            </Link>
          ) : (
            "—"
          )
        },
      })
  } else {
    liveColumns.push({ ...podColumn, header: "Dev pods" })
    if (usage && Object.keys(usage).length)
      liveColumns.push({
        id: "usage",
        header: "Dev usage",
        cell: ({ row }) => {
          const values = usage[row.original.id]?.usage
          return values ? (
            <span className="text-xs tabular-nums">
              {metrics
                .map(({ key, format }) => (values[key] == null ? "—" : format(values[key])))
                .join(" · ")}
            </span>
          ) : (
            "—"
          )
        },
      })
  }
  if (edit) {
    liveColumns.splice(2, 0, {
      id: "lifecycle",
      header: "Project state",
      cell: ({ row }) => {
        const op = jobs.data?.items.find((j) => j.project === row.original.id)
        const status = ("lifecycle" in row.original && row.original.lifecycle) || "Unavailable"
        if (!op) return <StatusBadge status={status} />
        return (
          <Link
            className="focus-ring"
            to={"/activity?" + new URLSearchParams({ resource: "project", operation: op.id })}
            aria-label={"View latest operation for " + op.project}
          >
            <StatusBadge
              status={
                op.status === "Running"
                  ? op.kind === "delete"
                    ? "Deleting"
                    : op.kind === "create"
                      ? "Provisioning"
                      : "Updating"
                  : status
              }
            />
          </Link>
        )
      },
    })
  }
  if (!preview)
    liveColumns.push({
      id: "updated",
      accessorFn: (row) => row.info?.updated_at,
      enableGlobalFilter: false,
      sortUndefined: "last",
      header: "Last change",
      cell: ({ row }) =>
        row.original.info?.updated_at ? (
          <time title="Last verified portal change">
            {new Date(row.original.info.updated_at).toLocaleDateString()}
          </time>
        ) : (
          "—"
        ),
    })
  if (edit)
    liveColumns.push({
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      cell: ({ row }) => {
        const id = row.original.id
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon" variant="ghost" aria-label={`Actions for ${id}`}>
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link to={`/projects/${id}`}>View details</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to={`/projects/${id}/resources`}>Resources</Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link to={`/projects/${id}/members`}>Members</Link>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => edit({ id, mode: "edit" })}>Edit project</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => edit({ id, mode: "resources" })}>
                Manage resources
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => edit({ id, mode: "delete" })}>
                Permanently delete project
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )
      },
    })
  const columns = projects.demo ? (preview ? demoPreviewColumns : demoColumns) : liveColumns
  const data = useMemo(() => {
    const rows = projects.items.map((row) => ({
      ...row,
      info: projects.demo ? undefined : prefs.data?.[row.id],
    }))
    if (preview)
      return rows
        .sort((a, b) => Number(attentionStatuses.has(b.status)) - Number(attentionStatuses.has(a.status)))
        .slice(0, 5)

    if(scope==="recent" && !projects.demo){
      return rows.filter(row=>row.info?.visited_at)
        .sort((a,b)=>Date.parse(b.info!.visited_at!)-Date.parse(a.info!.visited_at!)).slice(0,10)
    }
    return rows.filter(
      (row) =>
        projects.demo ||
        (scope === "favorites"
          ? row.info?.favorite
          : scope === "mine"
            ? user?.projects.includes(row.id)
            : true),
    )
  }, [preview, projects.items, projects.demo, prefs.data, scope, user])
  const table = (
    <DataTable<ProjectRow>
      server={
        !preview && !projects.demo && projects.page
          ? { page: projects.page, total: projects.total!, statuses: Object.keys(projects.counts!) }
          : undefined
      }
      key={scope}
      data={data}
      columns={columns}
      noun="projects"
      preview={preview}
      extraStatuses={["attention"]}
      secondaryColumns={secondaryColumns}
    />
  )
  if (projects.demo || preview || !user) return table
  const views = [
    ["all", "All projects"],
    ["favorites", "Favorites"],
    ["recent", "Recent"],
    ...(user.admin ? [["mine", "My projects"]] : []),
  ]
  const active = views.some(([key]) => key === scope) ? scope : "all"
  return (
    <Tabs value={active} onValueChange={setScope} className="min-w-0 gap-4">
      <ViewTabs label="Project views" value={active}>
        {views.map(([key, label]) => (
          <TabsTrigger key={key} value={key}>
            {label}
          </TabsTrigger>
        ))}
      </ViewTabs>
      {prefs.isError && (
        <span role="status" className="text-sm text-destructive">
          Preferences unavailable
        </span>
      )}
      <TabsContent className="min-w-0" value={active}>
        {table}
      </TabsContent>
    </Tabs>
  )
}

function RecentOperations() {
  const query = useDashboardQuery(latestProjects)
  const items = query.data?.items.filter((op) => op.status !== "Succeeded") ?? []
  if (!items.length) return <QueryFeedback query={query} />
  return (
    <section className="rounded-xl border bg-card p-4 text-sm">
      <div className="mb-2 flex justify-between">
        <strong>Project operations</strong>
        <Link className="text-primary underline" to="/activity?resource=project">
          View activity
        </Link>
      </div>
      <QueryFeedback query={query} />
      {items.map((op) => (
        <Link
          className="flex flex-wrap items-center gap-3 py-2 hover:underline"
          key={op.id}
          to={"/activity?" + new URLSearchParams({ resource: "project", operation: op.id })}
        >
          <StatusBadge status={op.status} />
          <span>{operationLabels(op).title}</span>
          {op.project}
        </Link>
      ))}
    </section>
  )
}

export function Projects() {
  const navigate = useNavigate()
  const session = useQuery(sessionQuery)
  const [params] = useSearchParams()
  const sort = params.get("order") ?? ""
  const size = params.get("size") ?? "10"
  const server =
    (!params.get("scope") || params.get("scope") === "all") &&
    ["", "name", "namespace", "status"].includes(sort)
  const filters = new URLSearchParams({
    page: String(pageNumber(params.get("page"))),
    size: ["10", "25", "50"].includes(size) ? size : "10",
    sort,
    desc: String(params.get("desc") === "1"),
    q: params.get("q") ?? "",
    status: params.get("status") ?? "",
  })
  const url = server ? "/projects?" + filters : "/projects"
  const query = useDashboardQuery({
    ...apiQuery<ProjectDirectory>(url, ["/projects", "directory", session.data?.user?.id, url]),
    placeholderData: keepPreviousData,
  })

  const projects = query.data
  const counts = projects && !projects.demo ? projects.counts : undefined
  const total = counts ? Object.values(counts).reduce((n, v) => n + v, 0) : projects?.items.length
  const operator = projects?.demo === false && session.data?.user?.admin
  return (
    <>
      <PageHeading
        title="Projects"
        demo={projects?.demo ?? false}
        action={
          <>
            {operator && (
              <Button onClick={() => navigate("/projects/new")}>
                <Plus /> New project
              </Button>
            )}
            <Refresh updated={query.dataUpdatedAt} />
          </>
        }
      />
      <QueryFeedback query={query} />

      {projects && !projects.demo && (
        <SummaryCards
          items={[
            ["Total projects", total],
            [
              "Healthy projects",
              counts ? (counts.Healthy ?? 0) : projects.items.filter((p) => p.status === "Healthy").length,
            ],
            [
              "No workloads",
              counts
                ? (counts["No workloads"] ?? 0)
                : projects.items.filter((p) => p.status === "No workloads").length,
            ],
            [
              "Needs attention",
              counts
                ? Array.from(attentionStatuses).reduce((n, s) => n + (counts[s] ?? 0), 0)
                : projects.items.filter((p) => attentionStatuses.has(p.status)).length,
            ],
          ]}
        />
      )}
      {operator && <RecentOperations />}
      {projects && !total && (
        <EmptyState
          message={
            operator ? "Create a project to begin." : "Ask a project owner to add your account to a project."
          }
        />
      )}
      {projects && !!total && (
        <ProjectTable
          projects={projects}
          edit={operator ? ({ id, mode }) => navigate(`/projects/${id}/settings?section=${mode}`) : undefined}
        />
      )}
    </>
  )
}
