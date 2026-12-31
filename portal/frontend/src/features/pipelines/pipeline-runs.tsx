import { WorkloadActions } from "@/components/common/workload-actions"
import { Pagination } from "@/components/common/pagination"
import { pageNumber } from "@/lib/list"
import { useDetailTab } from "@/hooks/use-detail-tab"
import { Tabs, TabsContent, TabsTrigger } from "@/components/ui/tabs"
import { ViewTabs } from "@/components/common/view-tabs"

import { PipelineControls } from "./pipeline-controls"
import { Link, useSearchParams } from "react-router"
import { Tasks } from "./pipeline-tasks"
import { RunTrend } from "./run-trend"
import { RelativeTime } from "@/components/common/refresh"
import { Diagnosis } from "@/components/common/diagnosis"
import { activityKey } from "@/components/operations/api"
import { sessionQuery } from "@/features/auth/api"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useDashboardQuery, runningRefreshMs } from "@/lib/dashboard-query"
import { Play, RotateCw } from "lucide-react"
import { ApiError, apiQuery, postApi, isTemporaryFailure } from "@/lib/api"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { Card } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"

import { State, active, elapsed, type Run } from "./pipeline-state"
import { type History, runPolicy, historyInterval } from "./run-policy"
function waitingForAirflow(error: Error | null) {
  return error instanceof ApiError && error.status === 424
}

export function Runs({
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
  const user = useQuery(sessionQuery).data?.user
  const [confirm, setConfirm] = useState(false)
  const [params] = useSearchParams()
  const client = useQueryClient()

  const requested = params.get("run")
  const views = ["Overview", "Runs", "Tasks", ...(canRun ? ["Logs", "Settings"] : [])]
  const [tab, show] = useDetailTab(views)
  const [logTask, setLogTask] = useState({ run: "", key: "" })
  const runPage = pageNumber(params.get("runPage"))
  const offset = (runPage - 1) * 15
  function goPage(n: number) {
    setConfirm(false)
    show(tab, { run: null, runPage: n === 1 ? null : String(n) })
  }
  const history = useDashboardQuery({
    ...apiQuery<History>(path + "?offset=" + offset),
    retry: (failures, error) => failures < 12 && waitingForAirflow(error),
    retryDelay: runningRefreshMs,
    refetchInterval: (query) => {
      if (waitingForAirflow(query.state.error)) return false
      return historyInterval(query.state.data, runPage)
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
      client.setQueryData([path + "/" + encodeURIComponent(run.id)], run)
      show("Overview", { run: run.id, runPage: null })
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: activityKey })
      // Only refresh loaded catalogs after submitting a run.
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
    return (
      <p role="status" className="p-3 text-sm text-muted-foreground">
        Preparing pipeline… Checking again in 5 seconds.
      </p>
    )
  if (!data || history.error)
    return (
      <>
        <QueryFeedback query={history} />
        {waitingForAirflow(history.error) && (
          <Diagnosis
            help="Check DAG registration, import errors and project permissions. Refresh after Airflow syncs."
            technical={history.error?.message}
          >
            {(user?.admin || user?.roles?.[project] === "owner") && (
              <Link
                className="underline"
                to={"/projects/" + project + "/settings?section=connections#airflow"}
              >
                Check Airflow connection
              </Link>
            )}
          </Diagnosis>
        )}
      </>
    )
  const run = requested
    ? (data.runs.find((item) => item.id === requested) ?? (specific.error ? undefined : specific.data))
    : data.runs[0]
  const failed =
    data.latest_failed ?? (runPage === 1 ? data.runs.find((item) => item.state === "failed") : undefined)
  const policy = runPolicy(data, runPage, launch.isPending, pendingCheck)
  const schedule = tab === "Overview" || tab === "Settings"
  function openRun(id: string) {
    setConfirm(false)
    show("Tasks", { run: id })
  }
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
    <Tabs
      value={tab}
      activationMode="manual"
      onValueChange={(value) => {
        setConfirm(false)
        show(value)
      }}
      className="min-w-0"
    >
      <div className="flex min-w-0 items-center gap-1">
        <div className="min-w-0 flex-1">
          <ViewTabs label="Pipeline views" value={tab}>
            {views.map((name) => (
              <TabsTrigger key={name} value={name}>
                {name}
              </TabsTrigger>
            ))}
          </ViewTabs>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            title="Refresh runs"
            aria-label="Refresh runs"
            onClick={() => void history.refetch()}
          >
            <RotateCw />
          </Button>
          {canRun && (
            <Button
              size="sm"
              disabled={policy.launchBlocked}
              onClick={() => (prod ? setConfirm(true) : launch.mutate(crypto.randomUUID()))}
            >
              <Play />
              {launch.isPending ? "Submitting…" : "Run"}
            </Button>
          )}
        </div>
        <WorkloadActions
          activity={
            "/activity?" +
            new URLSearchParams({
              resource: "pipeline",
              project,
              environment: prod ? "prod" : "dev",
              q: dag.slice(0, 100),
            })
          }
        />
      </div>
      <Card className="min-w-0 gap-0 overflow-hidden py-0">
        {(schedule || tab === "Runs" || data.broken || data.paused) && (
          <header className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
            <div className="mr-auto flex min-w-0 flex-wrap items-center gap-2">
              {(schedule || tab === "Runs") && (
                <h2 className="text-sm font-semibold">{tab === "Runs" ? "Run history" : "Schedule"}</h2>
              )}
              {failed && run?.id !== failed.id && (
                <Button variant="outline" size="sm" onClick={() => openRun(failed.id)}>
                  Latest failed run
                </Button>
              )}
              {data.broken ? (
                <Badge variant="destructive">Import error or stale DAG</Badge>
              ) : (
                data.paused && <Badge variant="secondary">Paused</Badge>
              )}
              {schedule && data.schedule && (
                <span className="break-all text-xs text-muted-foreground">{data.schedule}</span>
              )}
              {schedule && data.next_run && !data.paused && (
                <time dateTime={data.next_run} className="text-xs text-muted-foreground">
                  Next · {new Date(data.next_run).toLocaleString()}
                </time>
              )}
            </div>
          </header>
        )}
        {confirm && canRun && prod && (
          <div
            role="group"
            aria-label="Confirm production run"
            className="flex flex-wrap items-center gap-2 border-y bg-warning-subtle p-3 text-sm"
          >
            <span className="break-all">Run {dag} in production?</span>
            <Button
              size="sm"
              disabled={policy.launchBlocked}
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
            <Button
              className="ml-2"
              variant="outline"
              size="sm"
              disabled={policy.retryBlocked}
              onClick={() => launch.mutate(launch.variables)}
            >
              Retry same request
            </Button>
          </p>
        )}
        {launch.error && !uncertain && (
          <p role="alert" className="p-3 text-sm text-destructive">
            {launch.error.message}
          </p>
        )}
        {(requested || offset > 0) && (
          <div className="flex flex-wrap items-center gap-2 px-4 py-2">
            {policy.historical && canRun && (
              <span className="text-xs text-muted-foreground">
                Return to the latest runs to start a run or change settings.
              </span>
            )}
            <Button variant="outline" size="sm" onClick={() => goPage(1)}>
              Latest runs
            </Button>
          </div>
        )}
        {tab === "Settings" && canRun && (
          <TabsContent value="Settings">
            <PipelineControls
              project={project}
              env={prod ? "prod" : "dev"}
              dag={dag}
              versioned={!!data.stamp}
              paused={data.paused}
              active={policy.running}
              disabled={policy.controlsBlocked}
              canRun={canRun}
              refresh={() => history.refetch()}
            />
          </TabsContent>
        )}
        {tab !== "Settings" && (
          <TabsContent value={tab} className="min-w-0">
            {tab === "Overview" && !offset && <RunTrend runs={data.runs} />}
            {tab === "Overview" && run && delta != null && (
              <div className="border-b px-4 py-2 text-xs text-muted-foreground">
                {elapsed(run.duration)} ·{" "}
                {delta === 0
                  ? "Same duration"
                  : elapsed(Math.abs(delta)) + (delta > 0 ? " longer" : " shorter")}{" "}
                than previous completed run
              </div>
            )}
            {!run ? (
              requested ? (
                <QueryFeedback query={specific} />
              ) : (
                <EmptyState message={policy.historical ? "No runs on this page." : "No runs yet."} />
              )
            ) : tab === "Overview" ? (
              <div className="flex min-w-0 flex-wrap items-center gap-3 p-4 text-sm">
                <State state={run.state} />
                <span className="min-w-0 break-all font-mono text-xs">{run.id}</span>
                <RelativeTime time={Date.parse(run.time)} />
                {delta == null && elapsed(run.duration)}
                <Button className="ml-auto" variant="outline" size="sm" onClick={() => openRun(run.id)}>
                  View tasks
                </Button>
              </div>
            ) : tab === "Runs" ? (
              <>
                <section aria-label="Runs" className="grid divide-y">
                  {data.runs.map((item) => (
                    <button
                      key={item.id}
                      aria-pressed={run.id === item.id}
                      onClick={() => openRun(item.id)}
                      className="grid w-full gap-1 px-4 py-3 text-left text-sm hover:bg-muted/50 aria-pressed:bg-accent @xl:grid-cols-3"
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
                    <div className="flex items-center justify-end gap-2 p-2 text-sm">
                      <Pagination page={runPage} more={data.more} go={goPage} />
                    </div>
                  )}
                </section>
              </>
            ) : (
              <Tasks
                key={run.id}
                path={path + "/" + encodeURIComponent(run.id)}
                run={run}
                canRun={canRun}
                logs={tab === "Logs"}
                selected={logTask.run === run.id ? logTask.key : ""}
                select={(key) => {
                  setLogTask({ run: run.id, key })
                  show("Logs", { run: run.id })
                }}
              />
            )}
          </TabsContent>
        )}
      </Card>
    </Tabs>
  )
}
