import { Pagination } from "@/components/common/pagination"
import { PageToolbar } from "@/components/common/page-toolbar"
import { pageNumber } from "@/lib/list"
import { WorkspacePage, useWorkspaceSelection } from "./workspace-detail"
import { StatusFilters } from "@/components/common/status-filters"
import { Button } from "@/components/ui/button"
import { usePreference, useVisibility } from "@/hooks/use-preference"
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu"
import { filterParams } from "@/lib/filter-params"
import { QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { Choice, choices, SearchField, ClearFilters } from "@/components/common/filters"
import { mineQuery, workspaceIssue } from "./api"
import { Workspaces as ProjectWorkspaces } from "./workspace-list"
import { projectsQuery } from "../projects/api"
import { useSearchParams } from "react-router"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import { Columns3, History, Terminal } from "lucide-react"
import { Link } from "react-router"
import { DataTable } from "@/components/common/data-table"
import { Refresh } from "@/components/common/refresh"
import { PageHeading } from "@/components/common/page-heading"
import { StatusBadge } from "@/components/common/status-badge"
import { apiQuery, type DemoList } from "@/lib/api"

type Workspace = {
  id: string
  name: string
  project: string
  owner: string
  template: string
  status: string
}
const workspacesQuery = apiQuery<DemoList<Workspace>>("/workspaces")
const columns: ColumnDef<Workspace>[] = [
  {
    accessorKey: "name",
    header: "Workspace",
    cell: ({ row }) => (
      <span className="inline-flex items-center gap-2.5 font-semibold">
        <span className="grid size-8 place-items-center rounded-lg border bg-muted/50 text-muted-foreground">
          <Terminal className="size-4" aria-hidden="true" />
        </span>
        {row.original.name}
      </span>
    ),
  },
  {
    accessorKey: "project",
    header: "Project",
    cell: ({ row }) => (
      <Link
        className="focus-ring text-primary underline-offset-4 hover:underline"
        to={`/projects/${encodeURIComponent(row.original.project)}`}
      >
        {row.original.project}
      </Link>
    ),
  },
  { accessorKey: "owner", header: "Owner" },
  { accessorKey: "template", header: "Template" },
  {
    accessorKey: "status",
    header: "Status",
    filterFn: "equalsString",
    cell: ({ row }) => <StatusBadge status={row.original.status} />,
  },
]

export function Workspaces() {
  const projects = useDashboardQuery({ ...projectsQuery, refetchInterval: false })
  const query = useQuery({ ...workspacesQuery, enabled: !!projects.data?.demo })
  if (!projects.data) return <QueryFeedback query={projects} />
  if (!projects.data.demo)
    return (
      <>
        <QueryFeedback query={projects} />
        <PersonalWorkspaces />
      </>
    )
  return (
    <>
      <PageHeading title="Workspaces" />
      <QueryFeedback query={query} />
      {query.data && <DataTable data={query.data.items} columns={columns} noun="workspaces" />}
    </>
  )
}

function PersonalWorkspaces() {
  const query = useDashboardQuery(mineQuery)
  const [params, setParams] = useSearchParams()
  const project = params.get("project") ?? ""
  const [savedState, saveState] = usePreference("workspace-status")
  const state = params.get("state") ?? (params.size === 0 ? savedState : "")
  const search = params.get("q") ?? ""
  const [resources, setResources] = useVisibility("workspace-resources")
  const [gpu, setGpu] = useVisibility("workspace-gpu")
  const [requested, setRequested] = useVisibility("workspace-requested", false)
  function filter(key: string, value: string) {
    const reset = key === "project" ? ["create", "page"] : key === "page" ? [] : ["page"]
    if (key === "state") saveState(value)
    const current = new URLSearchParams(params)
    if (state) current.set("state", state)
    setParams(filterParams(current, key, value, [...reset, "workspace", "workspaceProject"]), {
      replace: true,
    })
  }
  const nav = useWorkspaceSelection(!!query.data)
  if (!query.data) return <QueryFeedback query={query} />
  const entries = Object.entries(query.data.projects)
  if (nav.id && !params.has("create")) {
    const matches = entries.flatMap(([project, inv]) =>
      !nav.scope || nav.scope === project
        ? (inv?.items ?? []).filter((w) => w.id === nav.id).map((workspace) => ({ project, workspace }))
        : [],
    )
    return (
      <WorkspacePage
        key={nav.id}
        available={query.isSuccess && !query.isFetching && !!nav.scope && !!query.data.projects[nav.scope]}
        entry={matches.length === 1 ? matches[0] : undefined}
        close={nav.close}
      >
        <div className="flex justify-end">
          <Refresh compact updated={query.dataUpdatedAt} />
        </div>
        <QueryFeedback query={query} />
      </WorkspacePage>
    )
  }
  if (params.get("create") === "workspace" && project) {
    const inventory = query.data.projects[project]
    if (inventory)
      return (
        <ProjectWorkspaces
          key={project}
          project={project}
          inventory={inventory}
          resources={resources}
          gpu={gpu}
          requested={requested}
        />
      )
  }
  const filtered = !!state || !!search.trim()
  const scoped = entries
    .filter(([id]) => !project || id === project)
    .map(([id, inv]) => {
      const items = inv?.items.filter((w) => w.name.toLowerCase().includes(search.trim().toLowerCase()))
      return [id, inv && { ...inv, items: items ?? [] }] as const
    })
  const items = scoped.flatMap(([, inv]) => inv?.items ?? [])
  const states = new Set(["Running", "Stopped", ...items.map((w) => w.state)])
  if (state && state !== "attention") states.add(state)
  const options = [
    { label: "All", value: "", count: items.length },
    { label: "Issues", value: "attention", count: items.filter(workspaceIssue).length },
    ...[...states].map((value) => ({
      label: value,
      value,
      count: items.filter((w) => w.state === value).length,
    })),
  ]
  const visible = scoped
    .map(([id, inv]) => {
      const items = inv?.items
        .filter((w) => (state === "attention" ? workspaceIssue(w) : !state || state === w.state))
        .sort((a, b) => Number(workspaceIssue(b)) - Number(workspaceIssue(a)))
      return [id, inv && { ...inv, items: items ?? [] }] as const
    })
    .filter(([, inv]) => !filtered || !inv || inv.items.length)
  const size = 8
  const pages = Math.max(1, Math.ceil(visible.length / size))
  const page = Math.min(pages, pageNumber(params.get("page")))
  const pageRows = visible.slice((page - 1) * size, page * size)
  const count = visible.reduce((n, [, inv]) => n + (inv?.items.length ?? 0), 0)
  return (
    <>
      <PageHeading
        title="Workspaces"
        demo={false}
        action={
          <>
            <Refresh updated={query.dataUpdatedAt} />
            <Button asChild variant="outline">
              <Link
                aria-label="Workspace activity"
                to={
                  "/activity?" +
                  new URLSearchParams({
                    resource: "workspace",
                    ...(project ? { project } : {}),
                  })
                }
              >
                <History />
                Activity
              </Link>
            </Button>
          </>
        }
      />
      <QueryFeedback query={query} />
      {!query.data.enabled ? (
        <p>Workspaces are disabled.</p>
      ) : !entries.length ? (
        <p>Workspace access requires the developer or owner role.</p>
      ) : (
        <>
          <StatusFilters options={options} value={state} onChange={(v) => filter("state", v)} />
          <PageToolbar>
            <SearchField label="Search workspaces" value={search} onChange={(v) => filter("q", v)} />
            <Choice
              searchable
              label="Project"
              value={project}
              onChange={(v) => filter("project", v)}
              options={[["", "All projects"], ...choices(entries.map(([key]) => key).sort())]}
            />
            <Button variant="outline" onClick={() => setResources(!resources)}>
              {resources ? "Hide resources" : "Show resources"}
            </Button>
            {resources && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" aria-label="Columns">
                    <Columns3 />
                    <span className="hidden sm:inline">Columns</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuCheckboxItem checked={gpu} onCheckedChange={setGpu}>
                    GPU
                  </DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem checked={requested} onCheckedChange={setRequested}>
                    Home storage
                  </DropdownMenuCheckboxItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {(project || state || search) && (
              <ClearFilters
                clear={() => {
                  saveState("")
                  setParams({})
                }}
              />
            )}
          </PageToolbar>
          <p role="status" className={visible.length ? "sr-only" : "text-sm text-muted-foreground"}>
            {project && !(project in query.data.projects)
              ? "Project unavailable."
              : !visible.length
                ? "No matching workspaces."
                : count + " workspace" + (count === 1 ? "" : "s")}
          </p>
          {pages > 1 && (
            <nav aria-label="Workspace projects" className="flex items-center gap-3 text-sm">
              <Pagination page={page} more={page < pages} go={(value) => filter("page", String(value))} />
            </nav>
          )}
          <div className="grid min-w-0 gap-4">
            {pageRows.map(([key, inv]) => {
              if (!inv)
                return (
                  <p key={key} role="alert">
                    {key} · Workspaces unavailable
                  </p>
                )
              return (
                <ProjectWorkspaces
                  key={key}
                  resources={resources}
                  project={key}
                  inventory={inv}
                  gpu={gpu}
                  requested={requested}
                />
              )
            })}
          </div>
        </>
      )}
    </>
  )
}
