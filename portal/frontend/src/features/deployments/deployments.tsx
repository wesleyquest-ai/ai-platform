import { useProjectEnvironment } from "../projects/environment"
import { usePins } from "@/hooks/use-preference"
import { Pagination } from "@/components/common/pagination"
import { pageNumber } from "@/lib/list"
import { apiQuery } from "@/lib/api"
import { environmentFilter } from "@/components/common/environment-table"
import { canManageServices } from "@/config/navigation"
import { filterParams } from "@/lib/filter-params"
import { useQuery } from "@tanstack/react-query"
import { ProjectAction } from "@/components/common/project-action"
import { sessionQuery } from "../auth/api"
import { projectsQuery } from "../projects/api"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { CircleAlert, LoaderCircle } from "lucide-react"
import { EnvironmentFilters } from "@/components/common/environment-filters"
import { ServiceTable } from "./service-table"
import { ServiceOperations } from "./service-operations"
import { useLocation, useNavigate, useSearchParams } from "react-router"
import { type Release, releaseState, deploymentKey, refreshInterval } from "./api"
import { PageHeading } from "@/components/common/page-heading"
import { Refresh } from "@/components/common/refresh"
import { StatusFilters } from "@/components/common/status-filters"
import { RegisterService } from "./register-service"
import { DeploymentDetail } from "./deployment-detail"
import { SplitView, SummaryItem } from "@/components/common/split-view"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { imageVersion, ReleaseStatus } from "./release-status"

function RegisterInProject({ selected }: { selected?: string }) {
  const user = useQuery(sessionQuery).data?.user
  const allowed = !!user && (user.admin || Object.values(user.roles).includes("owner"))
  const query = useDashboardQuery({ ...projectsQuery, enabled: allowed, refetchInterval: false })
  if (!allowed || !query.data || query.data.demo) return null
  const projects = query.data.items.filter(
    (p) => (!selected || selected === p.id) && canManageServices(user, p.id),
  )
  return <ProjectAction projects={projects} action="service" />
}

export function Deployments({
  project,
  canRegister,
  production,
}: {
  project?: string
  canRegister?: boolean
  production?: boolean
}) {
  const { remember } = useProjectEnvironment()
  const bookmarks = usePins("service-pins")
  const [params, setParams] = useSearchParams()
  const environment = environmentFilter(params)
  const search = params.get("q") ?? ""
  const filter = ["attention", "Progressing", "Healthy"].find((v) => params.get("status") === v) ?? ""
  const sort = ["recent", "name"].find((s) => s === params.get("sort")) ?? ""
  const selected = project ?? params.get("project")
  const request = new URLSearchParams()
  if (project) request.set("project", project)
  if (!project || params.get("create") !== "service") {
    request.set("page", String(pageNumber(params.get("page"))))
    if (environment) request.set("env", environment)
    if (search) request.set("q", search)
    if (filter) request.set("status", filter)
    if (sort) request.set("sort", sort)
    if (!project && selected) request.set("scope", selected)
    if (params.get("release")) request.set("release", params.get("release")!)
    for (const pin of bookmarks.pins) request.append("pin", pin)
  }
  type Directory = {
    items: Release[]
    visible: string[]
    projects: string[]
    selected: Release | null
    counts: Record<string, number>
    total: number
    page: number
  }
  const query = useDashboardQuery({
    ...apiQuery<Directory | Release[]>("/deployments?" + request, [
      ...deploymentKey,
      "list",
      project ?? null,
      request.toString(),
    ]),
    refetchInterval: (q) =>
      refreshInterval({ state: { data: Array.isArray(q.state.data) ? q.state.data : q.state.data?.items } }),
    placeholderData: (previous, old) => (old?.queryKey[2] === (project ?? null) ? previous : undefined),
  })
  const page = Array.isArray(query.data) ? undefined : query.data
  const all = Array.isArray(query.data) ? query.data : (page?.items ?? [])
  const location = useLocation()
  const navigate = useNavigate()
  function update(key: string, value: string) {
    if (key === "release" && !value && location.state?.openedRelease) {
      void navigate(-1)
      return
    }
    if (key === "env") remember(project, value)
    const next = filterParams(params, key, value, key === "release" ? ["tab"] : ["release", "tab"])
    if (key !== "release" && key !== "page") next.delete("page")
    setParams(next, {
      replace: key === "q" || (key === "release" && (!value || params.has("release"))),
      state:
        key === "release" && value && (!params.has("release") || location.state?.openedRelease)
          ? { openedRelease: true }
          : null,
    })
  }
  const rows = all.filter((row) => !environment || row.environment === environment)
  const scoped = rows.filter(
    (r) =>
      (!selected || r.project === selected) &&
      [r.project, r.service, r.environment, ...r.images, ...r.history.map((h) => h.revision)]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  )
  const filtering = sort || environment || filter || search || (!project && selected)
  const activity = <ServiceOperations key={selected} project={selected ?? undefined} />
  const groups = [
    { label: "All deployments", value: "", count: scoped.length },
    {
      label: "Needs attention",
      value: "attention",
      count: scoped.filter((r) => releaseState(r) === "attention").length,
      icon: <CircleAlert className="size-4 text-destructive" />,
    },
    {
      label: "Progressing",
      value: "Progressing",
      count: scoped.filter((r) => releaseState(r) === "Progressing").length,
      icon: <LoaderCircle className="size-4 text-processing" />,
    },
    {
      label: "Healthy",
      value: "Healthy",
      count: scoped.filter((r) => releaseState(r) === "Healthy").length,
      icon: <span className="size-2 rounded-full bg-success" />,
    },
  ]
  const visible = page
    ? all.filter((r) => page.visible.includes(r.application))
    : scoped.filter((r) => !filter || releaseState(r) === filter)
  const detail =
    page?.selected?.application === params.get("release")
      ? page.selected
      : all.find((r) => r.application === params.get("release"))
  return (
    <>
      {!project && (
        <PageHeading
          title="Deployments"
          demo={false}
          action={
            <>
              <Refresh updated={query.dataUpdatedAt} />
              {activity}
              <RegisterInProject selected={selected ?? undefined} />
            </>
          }
        />
      )}
      {project && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {activity}
          {query.data && !query.isPlaceholderData && canRegister && (
            <RegisterService
              key={project}
              project={project}
              known={all
                .filter((row) => row.project === project)
                .flatMap((row) => row.images)
                .map((image) => image.split("@")[0].replace(/:[^/]+$/, ""))}
              production={!!production}
              env={environment}
            />
          )}
        </div>
      )}
      <QueryFeedback query={query} />
      {query.data && (
        <div className="grid min-w-0 gap-4">
          <StatusFilters
            options={groups.map((g) => ({ ...g, count: page?.counts[g.value] ?? g.count }))}
            value={filter}
            onChange={(value) => update("status", value)}
          />
          <EnvironmentFilters
            kind="deployments"
            environment={environment}
            project={selected ?? ""}
            q={search}
            status={filter}
            sort={sort}
            projects={project ? undefined : (page?.projects ?? all.map((row) => row.project))}
            change={update}
            clear={() => {
              remember(project, "")
              setParams({})
            }}
          />
          <div
            inert={query.isPlaceholderData}
            aria-busy={query.isPlaceholderData}
            className="min-w-0 space-y-3"
          >
            <SplitView
              name="Deployment"
              initial={35}
              selected={detail?.application}
              close={() => update("release", "")}
              detail={
                detail && (
                  <DeploymentDetail
                    key={detail.application}
                    release={detail}
                    initialTab={params.get("tab")}
                  />
                )
              }
              summary={
                detail && (
                  <DeploymentList rows={visible} selected={detail} select={(id) => update("release", id)} />
                )
              }
            >
              {!visible.length ? (
                <EmptyState
                  message={
                    filtering
                      ? "No deployments match these filters."
                      : "No service deployments registered yet."
                  }
                />
              ) : (
                <ServiceTable
                  bookmarks={bookmarks}
                  sort={sort}
                  rows={visible}
                  all={all}
                  environment={environment}
                  project={project}
                  select={(r) => update("release", r.application)}
                />
              )}
            </SplitView>
          </div>
          {page && page.total > 8 && (
            <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
              <span>{page.total} services total</span>
              <Pagination
                page={page.page}
                more={page.page * 8 < page.total}
                go={(n) => update("page", String(n))}
              />
            </div>
          )}
        </div>
      )}
    </>
  )
}

function DeploymentList({
  rows,
  selected,
  select,
}: {
  rows: Release[]
  selected: Release
  select: (id: string) => void
}) {
  const outside = !rows.some((row) => row.application === selected.application)
  return (
    <>
      {(outside ? [selected, ...rows] : rows).map((row) => (
        <SummaryItem
          key={row.application}
          selected={row.application === selected.application}
          label={[row.project, row.service, row.environment, row.health].join(" ")}
          choose={() => select(row.application)}
        >
          <span className="flex items-start justify-between gap-2">
            <strong>{row.service}</strong>
            <EnvironmentBadge environment={row.environment} />
          </span>
          <span className="block text-xs text-muted-foreground">
            {row.project} · {row.images[0] ? imageVersion(row.images[0]) : "Pending image"}
          </span>
          <ReleaseStatus row={row} />
          {outside && row === selected && (
            <span className="block text-xs text-muted-foreground">Outside current filters</span>
          )}
        </SummaryItem>
      ))}
    </>
  )
}
