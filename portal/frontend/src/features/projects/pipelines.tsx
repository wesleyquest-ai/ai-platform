import { PipelineRelease } from "./pipeline-release"
import { Link, useSearchParams } from "react-router"
import { EnvironmentBadge } from "@/components/common/environment-badge"
import { pipelineBase, type PipelineItem } from "./pipeline-api"
import { TaskGraph } from "./task-graph"
import { activityKey } from "@/components/operations/api"
import { sessionQuery } from "@/features/auth/api"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useDashboardQuery, runningRefreshMs, dashboardRefreshMs } from "@/lib/dashboard-query"
import { ExternalLink, Play, RotateCw } from "lucide-react"
import { ApiError, apiQuery, postApi, isTemporaryFailure } from "@/lib/api"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

import { State, active, elapsed, type Run } from "./pipeline-state"
import { type Health, healthInterval } from "./pipeline-api"
type History = {
  schedule?: string
  next_run?: string
  broken?: boolean
  paused: boolean
  runs: Run[]
  more: boolean
}
type Task = { id: string; state: string; attempt: number; index: number; duration: number | null }
function waitingForAirflow(error: Error | null) {
  return error instanceof ApiError && error.status === 424
}

export function PipelineDetail({ item }: { item: PipelineItem }) {
  const user = useQuery(sessionQuery).data?.user
  const { project, dag, environment = "dev" } = item
  const prod = environment === "prod"
  const base = pipelineBase(project, environment)
  const catalog = useCatalog(project, environment)
  return (
    <div className="min-w-0 space-y-3 overflow-y-auto pr-1">
      <div className="space-y-1 pr-20">
        <h2 className="break-all font-semibold">{dag}</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <EnvironmentBadge environment={environment} />
          {project}
        </div>
      </div>
      <QueryFeedback query={catalog} />
      {catalog.data &&
        !catalog.error &&
        (catalog.data.dags.includes(dag) ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {(user?.admin || user?.roles?.[project] === "owner") && (
                <PipelineRelease project={project} dag={dag} prod={prod} />
              )}
              {user?.admin && catalog.data.url && (
                <Button size="sm" variant="outline" asChild>
                  <a href={catalog.data.url} target="_blank" rel="noopener noreferrer">
                    Open in Airflow
                    <ExternalLink />
                  </a>
                </Button>
              )}
            </div>
            <Runs
              project={project}
              path={base + "/" + encodeURIComponent(dag) + "/runs"}
              canRun={catalog.data.can_run}
              prod={prod}
              dag={dag}
            />
          </>
        ) : (
          <p role="alert">Pipeline unavailable in this environment.</p>
        ))}
    </div>
  )
}
export function useCatalog(project: string | undefined, env: string) {
  const user = useQuery(sessionQuery).data?.user
  const base = pipelineBase(project ?? "", env)
  return useDashboardQuery({
    ...apiQuery<{
      dags: string[]
      can_run: boolean
      url?: string
      connected?: boolean
      health?: Record<string, Health>
    }>(base + "?health=true", ["pipeline-summary", base, user?.id, user?.admin, user?.roles?.[project ?? ""]]),
    enabled: !!project,
    refetchInterval: (q) => healthInterval(Object.values(q.state.data?.health ?? {})),
    staleTime: 15000,
    retry: false,
  })
}

function Runs({
  path,
  canRun,
  prod,
  dag,
  project,
}: {
  project: string
  path: string
  canRun: boolean
  prod: boolean
  dag: string
}) {
  const [confirm, setConfirm] = useState(false)
  const [params, setParams] = useSearchParams()
  const client = useQueryClient()
  const requested = params.get("run")
  function clearRun() {
    if (requested) {
      const next = new URLSearchParams(params)
      next.delete("run")
      setParams(next, { replace: true })
    }
  }
  const [offset, page] = useState(0)
  const [selected, select] = useState("")
  const history = useDashboardQuery({
    ...apiQuery<History>(path + "?offset=" + offset),
    retry: (failures, error) => failures < 12 && waitingForAirflow(error),
    retryDelay: runningRefreshMs,
    refetchInterval: (query) => {
      if (waitingForAirflow(query.state.error)) return false
      return query.state.data?.runs.some((run) => active(run.state)) ? runningRefreshMs : dashboardRefreshMs
    },
  })
  const specific = useDashboardQuery({
    ...apiQuery<Run>(path + "/" + encodeURIComponent(requested ?? "")),
    enabled: !!requested && !history.data?.runs.some((r) => r.id === requested) && !!history.data,
    retry: false,
    refetchInterval: (q) => (q.state.data && active(q.state.data.state) ? runningRefreshMs : false),
  })
  const launch = useMutation({
    mutationFn: async (id: string): Promise<Run> => {
      const response = await postApi(path, { request_id: id }, "Could not submit this run.")
      return response.json()
    },
    retry: false,
    onSuccess: (run) => {
      clearRun()
      page(0)
      select(run.id)
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: activityKey })
      // Retrying an unrelated failed catalog can unmount an automatically selected DAG.
      void client.invalidateQueries({
        queryKey: ["pipeline-summary"],
        predicate: (q) => q.state.data !== undefined,
      })
      void history.refetch()
    },
  })
  const uncertain = launch.isError && isTemporaryFailure(launch.error)
  const recovered = uncertain && history.data?.runs.find((r) => r.id === "portal__" + launch.variables)
  const pendingCheck = uncertain && !recovered
  const data = history.data
  if (history.isFetching && waitingForAirflow(history.failureReason))
    return <p role="status" className="p-3 text-sm text-muted-foreground">Preparing pipeline… Checking again in 5 seconds.</p>
  if (!data || history.error) return <QueryFeedback query={history} />
  const run = requested
    ? (data.runs.find((item) => item.id === requested) ?? (specific.error ? undefined : specific.data))
    : (data.runs.find((item) => item.id === selected) ?? data.runs[0])
  const index = data.runs.findIndex((r) => r.id === run?.id)
  const previous =
    index < 0
      ? undefined
      : data.runs.slice(index + 1).find((r) => r.duration != null && ["success", "failed"].includes(r.state))
  const delta =
    run?.duration != null && previous?.duration != null && ["success", "failed"].includes(run.state)
      ? Math.round(run.duration - previous.duration)
      : null
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <h2 className="mr-auto text-sm font-semibold">Run history</h2>
        {data.broken ? (
          <Badge variant="destructive">Import error or stale DAG</Badge>
        ) : (
          data.paused && <Badge variant="secondary">Paused</Badge>
        )}
        {data.schedule && <span className="break-all text-xs text-muted-foreground">{data.schedule}</span>}
        {data.next_run && !data.paused && (
          <time dateTime={data.next_run} className="text-xs text-muted-foreground">
            Next · {new Date(data.next_run).toLocaleString()}
          </time>
        )}
        <Button size="sm" variant="outline" aria-label="Refresh runs" onClick={() => void history.refetch()}>
          <RotateCw />
        </Button>
        {canRun && (
          <Button
            size="sm"
            disabled={
              pendingCheck ||
              launch.isPending ||
              data.paused ||
              data.runs.some((r) => active(r.state)) ||
              offset > 0
            }
            onClick={() => (prod ? setConfirm(true) : launch.mutate(crypto.randomUUID()))}
          >
            <Play />
            {launch.isPending ? "Submitting…" : "Run"}
          </Button>
        )}
      </header>
      {confirm && canRun && prod && (
        <div
          role="group"
          aria-label="Confirm production run"
          className="flex flex-wrap items-center gap-2 border-y bg-warning-subtle p-3 text-sm"
        >
          <span className="break-all">Run {dag} in production?</span>
          <Button
            size="sm"
            disabled={launch.isPending || data.paused || data.runs.some((r) => active(r.state)) || offset > 0}
            onClick={() => {
              setConfirm(false)
              launch.mutate(crypto.randomUUID())
            }}
          >
            Confirm production run
          </Button>
          <Button size="sm" variant="outline" onClick={() => setConfirm(false)}>
            Cancel
          </Button>
        </div>
      )}
      {pendingCheck && canRun && (
        <p role="alert" className="p-3 text-sm text-warning">
          Submission unconfirmed. Check{" "}
          <Link
            className="underline"
            to={
              "/activity?" +
              new URLSearchParams({ resource: "pipeline", environment: prod ? "prod" : "dev", project })
            }
          >
            Activity
          </Link>{" "}
          and refresh runs before starting another run.
          <Button className="ml-2" variant="outline" size="sm" onClick={() => launch.mutate(launch.variables)}>
            Retry same request
          </Button>
        </p>
      )}
      {launch.error && !uncertain && (
        <p role="alert" className="p-3 text-sm text-destructive">
          {launch.error.message}
        </p>
      )}
      {requested && (
        <div className="px-4 py-2">
          <Button variant="outline" size="sm" onClick={clearRun}>
            Latest runs
          </Button>
        </div>
      )}
      {run && delta != null && (
        <div className="border-b px-4 py-2 text-xs text-muted-foreground">
          {elapsed(run.duration)} ·{" "}
          {delta === 0 ? "Same duration" : elapsed(Math.abs(delta)) + (delta > 0 ? " longer" : " shorter")} than
          previous completed run
        </div>
      )}
      {!run ? (
        requested ? (
          <QueryFeedback query={specific} />
        ) : (
          <EmptyState message="No runs yet." />
        )
      ) : (
        <div className="grid min-w-0 @xl:grid-cols-[12.5rem_minmax(0,1fr)]">
          <section
            aria-label="Runs"
            className="max-h-44 overflow-auto border-b @xl:max-h-[24rem] @xl:border-r @xl:border-b-0"
          >
            {data.runs.map((item) => (
              <button
                key={item.id}
                aria-pressed={run.id === item.id}
                onClick={() => {
                  clearRun()
                  select(item.id)
                }}
                className="grid w-full gap-1 border-b px-4 py-3 text-left text-sm hover:bg-muted/50 aria-pressed:bg-accent"
              >
                <span>{new Date(item.time).toLocaleString()}</span>
                <span className="text-xs capitalize text-muted-foreground">
                  {item.id.startsWith("portal__") ? "Portal" : item.type?.replaceAll("_", " ")}
                </span>
                <span className="flex justify-between text-xs text-muted-foreground">
                  <State state={item.state} />
                  {elapsed(item.duration)}
                </span>
              </button>
            ))}
            {(offset > 0 || data.more) && (
              <div className="flex justify-between p-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!offset}
                  onClick={() => {
                    clearRun()
                    page(offset - 15)
                  }}
                >
                  Newer
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!data.more}
                  onClick={() => {
                    clearRun()
                    page(offset + 15)
                  }}
                >
                  Older
                </Button>
              </div>
            )}
          </section>
          <Tasks key={run.id} path={path + "/" + encodeURIComponent(run.id)} run={run} canRun={canRun} />
        </div>
      )}
    </Card>
  )
}

function Tasks({ path, run, canRun }: { path: string; run: Run; canRun: boolean }) {
  const query = useDashboardQuery({
    ...apiQuery<{ tasks: Task[]; more: boolean }>(path + "/tasks", [path, "tasks", run.state]),
    refetchInterval: active(run.state) ? runningRefreshMs : false,
  })
  const [selected, select] = useState("")
  const tasks = query.data?.tasks ?? []
  const key = (task: Task) => task.id + ":" + task.index
  const task = tasks.find((t) => key(t) === selected)
  return (
    <section aria-label="Tasks" className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold">
        <h3>Tasks</h3>
        <span>
          {tasks.filter((t) => t.state === "success").length} / {tasks.length} succeeded
        </span>
      </div>
      <p className="break-all font-mono text-xs text-muted-foreground">{run.id}</p>
      <TaskGraph base={path.split("/runs/")[0]} tasks={tasks} />
      <QueryFeedback query={query} />
      {!query.error &&
        [...tasks]
          .sort((a, b) => Number(b.state === "failed") - Number(a.state === "failed"))
          .map((item) => (
            <div key={key(item)} className="flex flex-wrap items-center gap-3 border-t pt-3 text-sm">
              <span className="mr-auto break-all font-medium">
                {item.id}
                {item.index >= 0 && " [" + item.index + "]"}
              </span>
              <State state={item.state} />
              <span className="text-xs text-muted-foreground">{elapsed(item.duration)}</span>
              {canRun && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!item.attempt}
                  aria-expanded={key(item) === selected}
                  aria-label={"Logs for " + item.id}
                  onClick={() => select(key(item) === selected ? "" : key(item))}
                >
                  Logs
                </Button>
              )}
            </div>
          ))}
      {query.data?.more && <p className="text-xs text-muted-foreground">Showing the first 100 tasks.</p>}
      {task && canRun && !query.error && <Logs key={selected + ":" + task.attempt} task={task} path={path} />}
    </section>
  )
}

function Logs({ path, task }: { path: string; task: Task }) {
  const [attempt, change] = useState(task.attempt)
  const params = new URLSearchParams({ task: task.id, attempt: String(attempt), index: String(task.index) })
  const query = useDashboardQuery({
    ...apiQuery<{ text: string; truncated: boolean }>(path + "/logs?" + params, [
      path,
      "logs",
      params.toString(),
      task.state,
    ]),
    gcTime: 0,
    retry: false,
    refetchInterval: active(task.state) && attempt === task.attempt ? runningRefreshMs : false,
  })
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <strong className="mr-auto break-all">{task.id}</strong>
        <select
          className="rounded border bg-card p-1"
          aria-label="Attempt"
          value={attempt}
          onChange={(event) => change(Number(event.target.value))}
        >
          {Array.from({ length: task.attempt }, (_, i) => (
            <option key={i} value={i + 1}>
              Attempt {i + 1}
            </option>
          ))}
        </select>
        <Button variant="ghost" size="sm" aria-label="Refresh logs" onClick={() => void query.refetch()}>
          <RotateCw />
        </Button>
      </div>
      <QueryFeedback query={query} />
      {query.data && !query.error && (
        <pre className="max-h-96 overflow-auto rounded-md bg-zinc-950 p-3 font-mono text-xs leading-5 whitespace-pre-wrap break-all text-zinc-100">
          {query.data.text || "No logs yet."}
          {query.data.truncated && "\n… Log truncated"}
        </pre>
      )}
    </div>
  )
}
