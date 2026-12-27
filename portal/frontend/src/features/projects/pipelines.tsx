import { Link, useSearchParams } from "react-router"
import { Choice, choices } from "@/components/common/filters"
import { activityKey } from "@/components/operations/api"
import { sessionQuery } from "@/features/auth/api"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useDashboardQuery, runningRefreshMs, dashboardRefreshMs } from "@/lib/dashboard-query"
import { useMutation } from "@tanstack/react-query"
import { ExternalLink, CheckCircle2, Circle, CircleX, LoaderCircle, Play, RotateCw } from "lucide-react"
import { ApiError, apiQuery, postApi, isTemporaryFailure } from "@/lib/api"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

export type Run = { id: string; state: string; time: string; duration: number | null }
export type History = { paused: boolean; runs: Run[]; more: boolean }
type Task = { id: string; state: string; attempt: number; index: number; duration: number | null }
export const active = (state: string) => ["queued", "running", "deferred", "up_for_retry"].includes(state)
const elapsed = (seconds: number | null) => (seconds == null ? "" : Math.round(seconds) + "s")

export function State({ state }: { state: string }) {
  const Icon =
    state === "success" ? CheckCircle2 : state.includes("failed") ? CircleX : active(state) ? LoaderCircle : Circle
  return (
    <span className="inline-flex items-center gap-1.5 text-xs capitalize">
      <Icon
        className={
          "size-3.5 " +
          (state === "success"
            ? "text-success"
            : state.includes("failed")
              ? "text-destructive"
              : active(state)
                ? "motion-safe:animate-spin text-primary"
                : "text-muted-foreground")
        }
      />
      {state.replaceAll("_", " ")}
    </span>
  )
}

function waitingForAirflow(error: Error | null) {
  return error instanceof ApiError && error.status === 424
}

export function Pipelines({ project }: { project: string }) {
  const user = useQuery(sessionQuery).data?.user
  const [params, setParams] = useSearchParams()
  const prod = params.get("env") === "prod"
  const base = "/projects/" + encodeURIComponent(project) + (prod ? "/pipelines-prod" : "/pipelines")
  const environments = (
    <div className="flex gap-1" role="group" aria-label="Pipeline environment">
      {["Development", "Production"].map((label, i) => (
        <Button key={label} size="sm" variant={prod === !!i ? "secondary" : "ghost"}
          aria-pressed={prod === !!i} onClick={() => setParams(i ? {env: "prod"} : {})}>{label}</Button>
      ))}
    </div>
  )
  const catalog = useDashboardQuery(
    apiQuery<{ dags: string[]; can_run: boolean; url?: string }>(base, [
      base,
      user?.id,
      user?.admin,
      user?.roles?.[project],
    ]),
  )
  const dags = catalog.data?.dags ?? []
  const dag = params.get("dag") ?? dags[0]
  if (!catalog.data || catalog.error) return <>{environments}<QueryFeedback query={catalog} /></>
  if (!dags.length)
    return (
      <div className="grid gap-4">
        {environments}
        <Card><EmptyState message={prod ? "No production pipelines connected." : "No development pipelines connected."} /></Card>
      </div>
    )
  return (
    <div className="grid min-w-0 gap-4">
      {environments}
      <div className="flex flex-wrap items-center gap-2">
        <Choice
          searchable
          label="Pipeline"
          value={dag}
          options={choices(dags)}
          onChange={(value) => setParams(prod ? {env: "prod", dag:value} : {dag:value})}
        />

        {user?.admin && catalog.data.url && (
          <Button className="ml-auto" size="sm" variant="outline" asChild>
            <a href={catalog.data.url} target="_blank" rel="noopener noreferrer">
              Open in Airflow
              <ExternalLink />
            </a>
          </Button>
        )}
      </div>
      {!dags.includes(dag) ? (
        <p role="alert">Pipeline unavailable. Select another pipeline.</p>
      ) : (
        <div key={base + dag} className="grid min-w-0 gap-4">
          {(user?.admin || user?.roles?.[project] === "owner") && (
            <PipelineRelease project={project} dag={dag} prod={prod} />
          )}
          <Runs path={base + "/" + encodeURIComponent(dag) + "/runs"} canRun={catalog.data.can_run} />
        </div>
      )}
    </div>
  )
}

function Runs({ path, canRun }: { path: string; canRun: boolean }) {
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
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0">
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <h2 className="mr-auto text-sm font-semibold">Run history</h2>
        {data.paused && <Badge variant="secondary">Paused</Badge>}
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
            onClick={() => launch.mutate(crypto.randomUUID())}
          >
            <Play />
            {launch.isPending ? "Submitting…" : "Run"}
          </Button>
        )}
      </header>
      {pendingCheck && (
        <p role="alert" className="p-3 text-sm text-warning">
          Submission unconfirmed. Check{" "}
          <Link className="underline" to="/activity?resource=pipeline">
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
      {!run ? (
        requested ? (
          <QueryFeedback query={specific} />
        ) : (
          <EmptyState message="No runs yet." />
        )
      ) : (
        <div className="grid min-w-0 md:grid-cols-[17rem_minmax(0,1fr)]">
          <section
            aria-label="Runs"
            className="max-h-64 overflow-auto border-b md:max-h-[36rem] md:border-r md:border-b-0"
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

type Review = {
  head: string
  uid: string
  target: string
  revision: string
  current: string | null
  images: string[]
}

function PipelineRelease({ project, dag, prod }: { project: string; dag: string; prod: boolean }) {
  const path = "/projects/" + encodeURIComponent(project) + "/pipeline-releases/" +
    encodeURIComponent(dag) + (prod ? "/rollback" : "/promote")
  const label = prod ? "Roll back" : "Promote to production"
  const client = useQueryClient()
  const review = useMutation({ mutationFn: () => client.fetchQuery({ ...apiQuery<Review>(path), staleTime: 0, retry: false }) })
  const submit = useMutation({
    mutationFn: async ({ head, uid, target }: Review): Promise<{commit: string}> => {
      const response = await postApi(path, {head, uid, target}, "Could not submit the release.")
      return response.json()
    },
  })
  const data = review.data
  if (submit.data) return <p role="status" className="text-sm">
    GitOps {submit.data.commit.slice(0, 8)} submitted. Check Production after sync.
    {!data?.current && " New pipelines start enabled."}
  </p>
  return (
    <div className="grid min-w-0 justify-items-start gap-2 text-sm">
      {!data ? (
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate()}>
          {review.isPending ? "Checking…" : label}
        </Button>
      ) : (
        <Card className="grid w-full min-w-0 gap-3 p-4">
          <strong>{label} · {dag}</strong>
          <p>Production · {data.current?.slice(0, 8) ?? "First release"} → {data.revision.slice(0, 8)}</p>
          {data.images.map(image => <code key={image} className="break-all text-xs">{image}</code>)}
          {!data.current && <p>New pipelines start enabled. Check production access and the schedule before promoting.</p>}
          <div className="flex gap-2">
            <Button size="sm" disabled={submit.isPending || submit.isError} onClick={() => submit.mutate(data)}>
              {submit.isPending ? "Submitting…" : "Confirm " + label.toLowerCase()}
            </Button>
            <Button size="sm" variant="ghost" disabled={submit.isPending} onClick={() => {
              review.reset()
              submit.reset()
            }}>Cancel</Button>
          </div>
        </Card>
      )}
      {(review.error || submit.error) && <p role="alert">{review.error?.message ?? submit.error?.message}</p>}
    </div>
  )
}
