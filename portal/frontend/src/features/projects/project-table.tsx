import { ViewTabs } from "@/components/common/view-tabs"
import { Tabs, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { roleFor, usePreferences } from "./preferences"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { useMemo } from "react"
import { Button } from "@/components/ui/button"
import { sessionQuery } from "../auth/api"
import { Ellipsis } from "lucide-react"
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
import {projectColumn,statusColumn,podColumn,demoColumns,demoPreviewColumns,secondaryColumns,type ProjectRow} from "./project-columns"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { StatusBadge } from "@/components/common/status-badge"
import { mineQuery } from "../workspaces/api"
import { hasWorkspaceRole } from "@/config/navigation"
import { attentionStatuses, type ProjectDirectory } from "./api"

import { metrics } from "../infrastructure/utilization"
import type { ComputeResources } from "../infrastructure/api"
export type ProjectUsage = Record<string, { usage: ComputeResources }>
export function ProjectTable({
  projects,
  usage,
  busy, preview = false,
  edit,
}: {
  edit?: (editor: Editor) => void
  projects: ProjectDirectory
  usage?: ProjectUsage
  busy?: boolean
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

    if (scope === "recent" && !projects.demo) {
      return rows
        .filter((row) => row.info?.visited_at)
        .sort((a, b) => Date.parse(b.info!.visited_at!) - Date.parse(a.info!.visited_at!))
        .slice(0, 10)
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
      busy={busy}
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
