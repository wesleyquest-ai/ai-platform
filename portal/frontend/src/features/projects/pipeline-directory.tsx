import { Link, useSearchParams } from "react-router"
import { useSummary, SnapshotView } from "./pipeline-summary"
import { StatusFilters } from "@/components/common/status-filters"
import { matches, pipelineRows } from "./pipeline-filters"
import { active } from "./pipeline-state"
import { pageNumber } from "@/lib/list"
import { filterParams } from "@/lib/filter-params"
import { Pagination } from "@/components/common/pagination"
import { Choice, ScopeFilters, SearchField, ClearFilters } from "@/components/common/filters"
import { PageHeading } from "@/components/common/page-heading"
import { QueryFeedback, EmptyState } from "@/components/common/feedback"
import { Refresh } from "@/components/common/refresh"
import { SplitView, SummaryItem } from "@/components/common/split-view"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { Table, TableHeader, TableHead, TableRow, TableCell, TableBody } from "@/components/ui/table"
import { PipelineDetail, useCatalog } from "./pipelines"
import { envs, usePipelineHealth, pipelineLink, type PipelineItem } from "./pipeline-api"

export default function PipelineDirectory({ project }: { project?: string }) {
  const [params, set] = useSearchParams()
  const filter = params.get("env")
  const env = filter === "dev" || filter === "prod" ? filter : ""
  const scope = project ?? params.get("project") ?? ""
  const status = params.get("status") ?? ""
  const sort = params.get("sort") ?? ""
  const directory = usePipelineHealth(scope, env, !project)
  const dev = useCatalog(env === "prod" ? undefined : project, "dev"),
    prod = useCatalog(env === "dev" ? undefined : project, "prod")
  const catalogs = { dev, prod }
  const items: PipelineItem[] = project
    ? envs.flatMap((environment) =>
        (catalogs[environment].data?.dags ?? []).map((dag) => ({
          project,
          dag,
          environment,
          health: catalogs[environment].data?.health?.[dag],
        })),
      )
    : (directory.data?.items ?? [])
  const columns = envs.filter((e) => !env || env === e)
  const q = params.get("q") ?? ""
  const { rows, options, pending } = pipelineRows(items, scope, env, q, status, sort)
  const page = Math.min(Math.max(1, Math.ceil(rows.length / 8)), pageNumber(params.get("page")))
  const visible = rows.slice((page - 1) * 8, page * 8)
  const summaries = { dev: useSummary(visible, "dev"), prod: useSummary(visible, "prod") }
  const loading = project
    ? columns.some((e) => catalogs[e].isPending && !catalogs[e].isFetched)
    : directory.isPending
  const target = env || params.get("target")
  const selectedEnv = target === "prod" ? "prod" : "dev"
  const requested = params.get("dag")
  const selectedProject = project ?? params.get("source") ?? scope
  const selected =
    requested && selectedProject
      ? items.find(
          (i) => i.project === selectedProject && i.dag === requested && (i.environment ?? "dev") === selectedEnv,
        )
      : undefined
  const single =
    project &&
    !loading &&
    !requested &&
    !q &&
    !env &&
    !status &&
    items.length === 1 &&
    rows.length === 1 &&
    !params.has("list")
      ? items[0]
      : undefined
  const detail = selected ?? single
  const reset = ["dag", "source", "target", "run", "list"]
  function change(key: string, value: string) {
    const next = filterParams(params, key, value, [...reset, ...(key === "page" ? [] : ["page"])])
    next.set("list", "1")
    set(next, { replace: true })
  }
  function select(item?: PipelineItem) {
    const next = new URLSearchParams(params)
    reset.forEach((key) => next.delete(key))
    if (item) {
      next.set("dag", item.dag)
      next.set("target", item.environment ?? "dev")
      if (!project) next.set("source", item.project)
    } else next.set("list", "1")
    set(next, { replace: !!detail })
  }
  function state(item: PipelineItem) {
    const summary = summaries[item.environment ?? "dev"]
    if (item.health) {
      if (item.health.stale) return <span className="text-xs text-warning">Outdated · Refresh pending</span>
      return <SnapshotView data={item.health.snapshot} loading={!item.health.checked} />
    }
    return <SnapshotView data={summary.items.get(item)} loading={summary.query.isPending} />
  }
  function missing(key: string, e: (typeof envs)[number]) {
    const bindings = directory.data?.bindings
    const binding = bindings?.find((b) => b.project === key && b.environment === e)
    if (catalogs[e].error || binding?.status === "Unavailable") return "Unavailable"
    if (loading) return "Loading…"
    if (
      project
        ? catalogs[e].data?.connected === false
        : bindings && (!binding || binding.status === "Not connected")
    )
      return "Not connected"
    return e === "prod" ? "Not deployed" : "Not registered"
  }
  const filtering = q || status || sort || env || (!project && scope)
  return (
    <>
      {!project && (
        <PageHeading title="Pipelines" demo={false} action={<Refresh updated={directory.dataUpdatedAt} />} />
      )}
      <div className="grid min-w-0 gap-4">
        <StatusFilters options={options} value={status} onChange={(v) => change("status", v)} />
        <div className="flex flex-wrap gap-2">
          <SearchField label="Search pipelines" value={q} onChange={(v) => change("q", v)} />
          <ScopeFilters
            environment={env}
            project={scope}
            projects={project ? undefined : (directory.data?.projects ?? items.map((i) => i.project))}
            change={change}
          />
          <Choice
            label="Sort pipelines"
            value={sort}
            options={[
              ["", "Name"],
              ["failed", "Failed first"],
              ["recent", "Most recent"],
            ]}
            onChange={(v) => change("sort", v)}
          />
          {filtering && <ClearFilters clear={() => set({ list: "1" })} />}
        </div>
        {pending > 0 && (
          <span role="status" className="text-xs text-muted-foreground">
            Checking {pending} · Counts may change
          </span>
        )}
        {!project && <QueryFeedback query={directory} />}
        {project && loading && !items.length && (
          <span role="status" className="text-sm text-muted-foreground">
            Loading pipelines…
          </span>
        )}
        {project &&
          columns.map((e) =>
            catalogs[e].error ? (
              <div key={e} className="flex items-center gap-2">
                <EnvironmentBadge environment={e} />
                <QueryFeedback query={catalogs[e]} />
              </div>
            ) : null,
          )}
        {!project && !!directory.data?.unavailable.length && (
          <p role="status" className="text-sm text-warning">
            Connection unavailable · {directory.data.unavailable.join(", ")}
          </p>
        )}
        {columns.map(
          (e) =>
            summaries[e].query.error && (
              <div key={e}>
                <EnvironmentBadge environment={e} />
                <QueryFeedback query={summaries[e].query} />
              </div>
            ),
        )}
        {requested && !selected && !loading && !pending && !directory.error && (
          <p role="alert">Pipeline unavailable in {selectedEnv.toUpperCase()}.</p>
        )}
        <SplitView
          name="Pipeline"
          initial={35}
          selected={detail && pipelineLink(detail)}
          close={() => select()}
          detail={detail && <PipelineDetail key={pipelineLink(detail)} item={detail} />}
          summary={
            detail &&
            visible.flatMap((g) =>
              columns.map((e) => {
                const item = g[e]
                if (!item) return null
                return (
                  <SummaryItem
                    key={pipelineLink(item)}
                    selected={detail === item}
                    label={[item.project, item.dag, e].join(" ")}
                    choose={() => select(item)}
                  >
                    <span className="flex justify-between gap-2">
                      <strong className="break-all">{item.dag}</strong>
                      <EnvironmentBadge environment={e} />
                    </span>
                    {!project && <span className="block text-xs text-muted-foreground">{item.project}</span>}
                    {state(item)}
                  </SummaryItem>
                )
              }),
            )
          }
        >
          {visible.length ? (
            <div className="overflow-hidden rounded-xl border bg-card">
              <Table className="table-fixed @max-3xl/main:block [&_td]:whitespace-normal">
                <TableHeader className="bg-muted/40 @max-3xl/main:sr-only">
                  <TableRow className="[&_th]:px-4 [&_th]:text-xs [&_th]:text-muted-foreground">
                    <TableHead className="w-[26%]">Pipeline</TableHead>
                    {columns.map((e) => (
                      <TableHead key={e}>
                        <EnvironmentBadge environment={e} />
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody className="@max-3xl/main:block">
                  {visible.map((g) => {
                    const entries = columns.flatMap((e) => (g[e] ? [g[e]] : []))
                    const latest = (item: PipelineItem) =>
                      (item.health?.snapshot ?? summaries[item.environment ?? "dev"].items.get(item))?.runs[0]
                        ?.state
                    const failed = [...entries].reverse().find((i) => latest(i) === "failed")
                    const primary =
                      (status ? entries.find((i) => matches(i, status)) : undefined) ??
                      failed ??
                      entries.find((i) => active(latest(i) ?? "")) ??
                      entries[0]
                    return (
                      <TableRow
                        key={g.project + ":" + g.dag}
                        className="@max-3xl/main:grid @max-3xl/main:grid-cols-2 [&_td]:px-4 [&_td]:py-3"
                      >
                        <TableCell className="min-w-0 @max-3xl/main:col-span-full">
                          {project ? (
                            <strong className="break-all">{g.dag}</strong>
                          ) : (
                            <>
                              <Link className="break-all font-semibold hover:underline" to={pipelineLink(primary)}>
                                {g.dag}
                              </Link>
                              <p className="text-xs text-muted-foreground">{g.project}</p>
                            </>
                          )}
                        </TableCell>
                        {columns.map((e) => {
                          const item = g[e]
                          return (
                            <TableCell key={e} className={"min-w-0 " + (env ? "@max-3xl/main:col-span-full" : "")}>
                              <span className="mb-1 block @3xl/main:hidden">
                                <EnvironmentBadge environment={e} />
                              </span>
                              {item ? (
                                <button
                                  type="button"
                                  data-split-item
                                  className="focus-ring block w-full cursor-pointer rounded-lg p-2 text-left hover:bg-muted"
                                  aria-label={item.dag + " " + e + " details"}
                                  onClick={() => select(item)}
                                >
                                  {state(item)}
                                </button>
                              ) : (
                                <span className="text-xs text-muted-foreground">{missing(g.project, e)}</span>
                              )}
                            </TableCell>
                          )
                        })}
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          ) : (
            !loading &&
            !pending &&
            !directory.error && (
              <EmptyState
                message={filtering ? "No pipelines match these filters." : "No connected pipelines available."}
              />
            )
          )}
        </SplitView>
        {rows.length > 8 && (
          <div className="flex justify-end">
            <Pagination page={page} more={page * 8 < rows.length} go={(n) => change("page", String(n))} />
          </div>
        )}
      </div>
    </>
  )
}
