import { Choice } from "@/components/common/filters"
import { RotateCw } from "lucide-react"
import { useState } from "react"
import { TaskGraph } from "./task-graph"
import { State, elapsed, active, type Run } from "./pipeline-state"
import { apiQuery } from "@/lib/api"
import { QueryFeedback } from "@/components/common/feedback"
import { Diagnosis } from "@/components/common/diagnosis"
import { Button } from "@/components/ui/button"
import { useDashboardQuery, runningRefreshMs } from "@/lib/dashboard-query"
type Task = { id: string; state: string; attempt: number; index: number; duration: number | null }
export function Tasks({
  path,
  run,
  canRun,
  logs,
  selected,
  select,
}: {
  path: string
  run: Run
  canRun: boolean
  logs: boolean
  selected: string
  select: (key: string) => void
}) {
  const query = useDashboardQuery({
    ...apiQuery<{ tasks: Task[]; more: boolean }>(path + "/tasks", [path, "tasks", run.state]),
    refetchInterval: active(run.state) ? runningRefreshMs : false,
  })
  const tasks = query.data?.tasks ?? []
  const key = (task: Task) => task.id + ":" + task.index
  const failed = tasks.filter((t) => t.state === "failed")
  const task = tasks.find((t) => key(t) === selected)
  if (logs && canRun)
    return (
      <section aria-label="Task logs" className="min-w-0 space-y-3 p-4">
        <p className="break-all font-mono text-xs text-muted-foreground">{run.id}</p>
        <QueryFeedback query={query} />
        {query.data && !query.error && (
          <>
            {tasks.some((t) => t.attempt > 0) ? (
              <Choice
                label="Task"
                value={task ? selected : ""}
                onChange={select}
                options={[
                  ["", "Select a task"],
                  ...tasks
                    .filter((t) => t.attempt > 0)
                    .map((t) => [key(t), t.id + (t.index >= 0 ? " [" + t.index + "]" : "")] as const),
                ]}
              />
            ) : (
              <p>No task attempts yet.</p>
            )}
            {task && task.attempt > 0 && <Logs key={selected + ":" + task.attempt} task={task} path={path} />}
          </>
        )}
      </section>
    )
  return (
    <section aria-label="Tasks" className="min-w-0 space-y-3 p-4">
      <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold">
        <h3>Tasks</h3>
        <span>
          {tasks.filter((t) => t.state === "success").length} / {tasks.length} succeeded
        </span>
      </div>
      <p className="break-all font-mono text-xs text-muted-foreground">{run.id}</p>
      {!query.error && failed.length > 0 && (
        <div className="rounded-lg bg-destructive-subtle p-3">
          <Diagnosis
            help={
              failed.length +
              " failed · " +
              failed
                .slice(0, 3)
                .map((t) => t.id)
                .join(", ") +
              (failed.length > 3 ? "…" : "")
            }
            technical={failed.map((t) => t.id + " · attempt " + t.attempt).join(", ")}
          >
            {canRun && failed[0].attempt > 0 ? (
              <Button variant="outline" size="sm" onClick={() => select(key(failed[0]))}>
                Inspect first failure
              </Button>
            ) : (
              <p>Ask a project operator to review the failed attempts.</p>
            )}
          </Diagnosis>
        </div>
      )}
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
                  aria-label={"Logs for " + item.id}
                  onClick={() => select(key(item))}
                >
                  Logs
                </Button>
              )}
            </div>
          ))}
      {query.data?.more && <p className="text-xs text-muted-foreground">Showing the first 100 tasks.</p>}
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
