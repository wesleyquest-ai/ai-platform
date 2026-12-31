import { Pin } from "@/components/common/pin"
import { usePins } from "@/hooks/use-preference"
import {
  EnvironmentTable,
  EnvironmentValue,
  Comparison,
  environmentFilter,
} from "@/components/common/environment-table"
import { useEnvironmentFilters } from "../projects/environment"
import { Link } from "react-router"
import { SnapshotView } from "./pipeline-summary"
import { StatusFilters } from "@/components/common/status-filters"
import { matches, pipelineRows, version } from "./pipeline-filters"

import { pageNumber } from "@/lib/list"
import { Pagination } from "@/components/common/pagination"
import { EnvironmentFilters } from "@/components/common/environment-filters"
import { PageHeading } from "@/components/common/page-heading"
import { QueryFeedback, EmptyState } from "@/components/common/feedback"
import { Refresh } from "@/components/common/refresh"
import { ResourcePage, useResourceNavigation } from "@/components/common/resource-page"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { TableRow, TableCell } from "@/components/ui/table"
import { PipelineDetail, useCatalog } from "./pipelines"
import { envs, usePipelineHealth, pipelineLink, type PipelineItem } from "./pipeline-api"

import { catalogQuery, launchLinks } from "../applications/api"
import { sessionQuery } from "../auth/api"
import { useQuery } from "@tanstack/react-query"
import { ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"

function AirflowLinks({ env }: { env: string }) {
  const user = useQuery(sessionQuery).data?.user
  const catalog = useQuery({ ...catalogQuery(user), enabled: !!user?.admin })
  const app = catalog.data?.items.find((item) => item.id === "airflow")
  if (!user?.admin || !app) return null
  return launchLinks(app)
    .filter((link) => !env || env === link.env)
    .map(({ label, url }) => (
      <Button key={label} size="sm" variant="outline" asChild>
        <a href={url} target="_blank" rel="noopener noreferrer" aria-label={"Open " + label}>
          {label} <ExternalLink />
        </a>
      </Button>
    ))
}

export default function PipelineDirectory({ project }: { project?: string }) {
  const { pins, toggle } = usePins("pipeline-pins")
  const { params, reset, change, clear } = useEnvironmentFilters(project, "dag")
  const env = environmentFilter(params)
  const scope = project ?? params.get("project") ?? ""
  const status = ["Failed", "Running", "Paused", "Unavailable"].find((s) => params.get("status") === s) ?? ""
  const sort = ["failed", "recent"].find((s) => params.get("sort") === s) ?? ""
  const filters = new URLSearchParams(params)
  filters.delete("pin")
  if (!sort) for (const key of pins) filters.append("pin", key)
  filters.set("sort", sort)
  filters.set("status", status)
  filters.set("page", String(pageNumber(params.get("page"))))
  const requested = params.get("dag")
  const directory = usePipelineHealth(scope, requested ? "" : env, !project, "list", filters)
  const dev = useCatalog(!requested && env === "prod" ? undefined : project, "dev"),
    prod = useCatalog(!requested && env === "dev" ? undefined : project, "prod")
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
  const result = project ? undefined : directory.data
  const paged = result?.counts !== undefined
  const local = pipelineRows(items, scope, env, q, paged ? "" : status, paged ? "server" : sort)
  const rows =
    paged || sort
      ? local.rows
      : [...local.rows].sort(
          (a, b) => Number(pins.has(b.project + "/" + b.dag)) - Number(pins.has(a.project + "/" + a.dag)),
        )
  const options = local.options.map((o) => ({ ...o, count: result?.counts?.[o.value] ?? o.count }))
  const pending = result?.pending ?? local.pending
  const page =
    result?.page ?? Math.min(Math.max(1, Math.ceil(rows.length / 8)), pageNumber(params.get("page")))
  const total = result?.total ?? rows.length
  const visible = paged ? rows : rows.slice((page - 1) * 8, page * 8)
  const loading = project
    ? columns.some((e) => catalogs[e].isPending && !catalogs[e].isFetched)
    : directory.isPending
  const target = params.get("target") || env
  const selectedEnv = target === "prod" ? "prod" : "dev"
  const selectedProject = project ?? params.get("source") ?? scope
  const nav = useResourceNavigation("dag", reset, !loading)
  function select(item: PipelineItem) {
    nav.open(item.dag, { target: item.environment ?? "dev", ...(!project ? { source: item.project } : {}) })
  }
  if (requested) {
    const environments = items
      .concat(result?.selected ?? [])
      .filter((i) => i.project === selectedProject && i.dag === requested)
    const selected = environments.find((i) => (i.environment ?? "dev") === selectedEnv)
    const other = environments.find((i) => (i.environment ?? "dev") !== selectedEnv)
    const query = project ? catalogs[selectedEnv] : directory
    return (
      <ResourcePage
        key={selectedProject + "/" + requested + "/" + selectedEnv}
        name="Pipeline"
        removed={
          !selected &&
          query.isSuccess &&
          !query.isFetching &&
          (project
            ? !!catalogs[selectedEnv].data?.connected
            : !!result?.bindings?.some(
                (b) =>
                  b.project === selectedProject &&
                  b.environment === selectedEnv &&
                  ["Configured", "No pipelines"].includes(b.status),
              ))
        }
        back="Pipelines"
        close={nav.close}
        environment={selectedEnv}
        switchTo={selected && other ? () => select(other) : undefined}
        actions={!project && <Refresh updated={query.dataUpdatedAt} />}
      >
        {project ? <QueryFeedback query={catalogs[selectedEnv]} /> : <QueryFeedback query={directory} />}
        {selected ? (
          <PipelineDetail key={pipelineLink(selected)} item={selected} />
        ) : (
          !query.isPending &&
          !query.error && <p role="alert">Pipeline unavailable in {selectedEnv.toUpperCase()}.</p>
        )}
      </ResourcePage>
    )
  }
  function state(item: PipelineItem) {
    if (item.health) {
      return (
        <SnapshotView
          previous={item.health.previous}
          stale={item.health.stale}
          data={item.health.snapshot}
          loading={!item.health.checked}
        />
      )
    }
    return <SnapshotView loading={false} />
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
        <PageHeading
          title="Pipelines"
          demo={false}
          action={
            <>
              <AirflowLinks env={env} />
              <Refresh updated={directory.dataUpdatedAt} />
            </>
          }
        />
      )}
      <div className="grid min-w-0 gap-4">
        <StatusFilters options={options} value={status} onChange={(v) => change("status", v)} />
        <EnvironmentFilters
          kind="pipelines"
          environment={env}
          project={scope}
          q={q}
          status={status}
          sort={sort}
          projects={project ? undefined : (directory.data?.projects ?? items.map((i) => i.project))}
          change={change}
          clear={clear}
        />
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
        {visible.length ? (
          <EnvironmentTable title="Pipeline" columns={columns}>
            {visible.map((g) => {
              const key = g.project + "/" + g.dag
              const entries = columns.flatMap((e) => (g[e] ? [g[e]] : []))

              const failed = [...entries].reverse().find((i) => matches(i, "Failed"))
              const primary =
                (status ? entries.find((i) => matches(i, status)) : undefined) ??
                failed ??
                entries.find((i) => matches(i, "Running")) ??
                entries[0]
              return (
                <TableRow
                  key={g.project + ":" + g.dag}
                  className={
                    "@max-3xl/main:grid @max-3xl/main:p-3 [&_td]:p-0 @3xl/main:[&_td]:p-4 " +
                    (failed ? "bg-destructive-subtle/50 shadow-[inset_3px_0_var(--destructive)]" : "")
                  }
                >
                  <TableCell className="min-w-0 @max-3xl/main:col-span-full">
                    <Pin label={g.dag} pinned={pins.has(key)} toggle={() => toggle(key)} />
                    <button
                      data-resource-key={key}
                      type="button"
                      className="focus-ring break-all text-left font-semibold hover:underline"
                      onClick={() => select(primary)}
                    >
                      {g.dag}
                    </button>
                    {!project && (
                      <Link
                        className="block text-xs text-muted-foreground hover:underline"
                        to={"/projects/" + g.project + "/pipelines"}
                      >
                        {g.project}
                      </Link>
                    )}
                    {!env && (g.prod || missing(g.project, "prod") === "Not deployed") && (
                      <Comparison
                        dev={version(g.dev)}
                        prod={version(g.prod)}
                        pending={entries.some((i) => i.health && !i.health.checked)}
                        first={
                          !g.prod &&
                          (project
                            ? !!prod.data?.connected
                            : !!result?.bindings?.some(
                                (b) =>
                                  b.project === g.project &&
                                  b.environment === "prod" &&
                                  ["Configured", "No pipelines"].includes(b.status),
                              ))
                        }
                      />
                    )}
                  </TableCell>
                  {columns.map((e) => {
                    const item = g[e]
                    return (
                      <TableCell key={e} className="min-w-0 @max-3xl/main:col-span-full">
                        <EnvironmentValue env={e}>
                          {item ? (
                            <button
                              type="button"
                              data-resource-key={pipelineLink(item)}
                              className="focus-ring block w-full cursor-pointer rounded-lg p-2 text-left hover:bg-muted"
                              aria-label={item.dag + " " + e + " details"}
                              onClick={() => select(item)}
                            >
                              {state(item)}
                            </button>
                          ) : (
                            <span className="text-xs text-muted-foreground">{missing(g.project, e)}</span>
                          )}
                        </EnvironmentValue>
                      </TableCell>
                    )
                  })}
                </TableRow>
              )
            })}
          </EnvironmentTable>
        ) : (
          !loading &&
          !pending &&
          !directory.error && (
            <EmptyState
              message={
                filtering
                  ? "No pipelines match these filters."
                  : "No connected pipelines available. Check the project’s Airflow connection."
              }
            />
          )
        )}

        {total > 8 && (
          <div className="flex justify-end">
            <Pagination page={page} more={page * 8 < total} go={(n) => change("page", String(n))} />
          </div>
        )}
      </div>
    </>
  )
}
