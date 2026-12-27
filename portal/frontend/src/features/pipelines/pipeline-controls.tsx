import {useRemovalSubmitted} from "@/components/common/resource-page"
import { useState } from "react"
import { Link } from "react-router"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { activityKey } from "@/components/operations/api"
import { WorkloadActions } from "@/components/common/workload-actions"
import { ConfirmAction } from "@/components/common/confirm-action"
import { SubmissionWarning } from "@/components/operations/change-guidance"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { Button } from "@/components/ui/button"
import { apiQuery, postApi, isTemporaryFailure } from "@/lib/api"
import type { Env } from "./pipeline-api"

const labels = { pause: "Pause schedule", resume: "Resume schedule", delete: "Delete pipeline" }
type Action = keyof typeof labels
type Review = { head: string; uid: string; target: string; revision: string }
type Props = {
  project: string
  env: Env
  dag: string
  versioned: boolean
  paused: boolean
  active: boolean
  disabled: boolean
  canRun: boolean
  refresh: () => Promise<unknown>
}

export function PipelineControls({
  project,
  env,
  dag,
  versioned,
  paused,
  active,
  disabled,
  canRun,
  refresh,
}: Props) {
  const removalSubmitted=useRemovalSubmitted()
  const client = useQueryClient()
  const [action, choose] = useState<Action>()
  const path =
    "/projects/" +
    encodeURIComponent(project) +
    "/pipeline-controls/" +
    env +
    "/" +
    encodeURIComponent(dag) +
    "/" +
    action
  const activity =
    "/activity?" +
    new URLSearchParams({ resource: "pipeline", project, environment: env, q: dag.slice(0, 100) })
  const review = useQuery({
    ...apiQuery<Review>(path),
    enabled: !!action,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const submit = useMutation({
    retry: false,
    mutationFn: async ({ head, target, uid }: Review): Promise<{ operation: string; removed: boolean }> => {
      const response = await postApi(
        path,
        { head, target, uid, confirmation: dag },
        "Could not update pipeline.",
      )
      return { ...(await response.json()), removed: action === "delete" }
    },
    onSuccess:result=>{if(result.removed)removalSubmitted()},
    onSettled: async () => {
      await Promise.all([
        refresh(),
        client.invalidateQueries({ queryKey: activityKey }),
        client.invalidateQueries({ queryKey: ["pipeline-summary"] }),
      ])
      choose(undefined)
    },
  })
  const removing = action === "delete"
  const schedule = paused ? "resume" : "pause"
  const message = removing
    ? "Remove the pipeline from this environment only. Source and Airflow history are retained. " +
      (env === "dev"
        ? "Automatic republication is blocked until the source deletion is acknowledged."
        : "Production rollback will no longer be available.")
    : action === "pause"
      ? "Active runs are not cancelled. Airflow may stop scheduling downstream tasks."
      : "Airflow may schedule a run immediately."
  const locked = submit.isPending || submit.data?.removed || isTemporaryFailure(submit.error)
  function start(next: Action) {
    submit.reset()
    choose(next)
  }
  return (
    <>
      <WorkloadActions activity={activity} disabled={submit.isPending || !!action}>
        {canRun && (
          <>
            <DropdownMenuItem disabled={disabled || locked} onSelect={() => start(schedule)}>
              {labels[schedule]}
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              disabled={disabled || locked || !versioned || !paused || active}
              onSelect={() => start("delete")}
            >
              {!versioned
                ? "Delete unavailable · No published version"
                : paused && !active
                  ? "Delete pipeline"
                  : active
                    ? "Delete after runs finish"
                    : "Pause before deleting"}
            </DropdownMenuItem>
          </>
        )}
      </WorkloadActions>
      {action && review.data && !review.isFetching && !review.error && !submit.isPending && (
        <ConfirmAction
          title={labels[action]}
          destructive={removing}
          requiredName={removing ? dag : undefined}
          description={
            project +
            " · " +
            env.toUpperCase() +
            " · " +
            dag +
            (review.data.revision ? " · " + review.data.revision.slice(0, 10) : "") +
            ". " +
            message
          }
          cancel={() => choose(undefined)}
          confirm={() => submit.mutate(review.data!)}
        />
      )}
      {action && review.isFetching && <span role="status">Checking pipeline…</span>}
      {submit.isPending && <span role="status">Submitting…</span>}
      {action && review.error && (
        <div role="alert" className="w-full text-sm text-destructive">
          {review.error.message}{" "}
          <Button variant="ghost" size="sm" onClick={() => choose(undefined)}>
            Dismiss
          </Button>
        </div>
      )}
      {submit.error && (
        <div role="alert" className="w-full text-sm text-destructive">
          {submit.error.message}
          <SubmissionWarning resource="pipeline" project={project} error={submit.error} />
        </div>
      )}
      {submit.data && (
        <span role="status" className="w-full">
          <Link
            className="text-sm text-primary underline"
            to={"/activity?operation=" + submit.data.operation}
          >
            {submit.data.removed ? "Removal submitted" : "Schedule updated"} · View activity
          </Link>
        </span>
      )}
    </>
  )
}
