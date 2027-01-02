import { DeploymentChanges } from "./deployment-changes"
import { runningRefreshMs } from "@/lib/dashboard-query"
import { useServiceChange, releasePath } from "./service-operations"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { apiQuery, postApi } from "@/lib/api"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { ImagePicker, type ImageChoice } from "./image-picker"
import type { Release } from "./api"

type Plan = {
  uid: string
  head: string
  current: string
  repository: string
  configured: boolean
  initial: boolean
  busy: boolean
  retry: boolean
  history: {
    id: number
    requested_at: string
    username: string
    action: string
    revision: string
    previous_image: string
    target_image: string
    submitted: boolean
  }[]
}
type Action = "deploy" | "rollback" | "retry"

export function ReleaseControls({
  row,
  show,
  history = false,
}: {
  row: Release
  show: (tab: string) => void
  history?: boolean
}) {
  const path = releasePath(row)
  const query = useQuery({
    ...apiQuery<Plan>(path),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => (q.state.data?.busy && !q.state.error ? runningRefreshMs : false),
  })
  const [image, setImage] = useState<ImageChoice>({ digest: "" })
  const { digest } = image
  const [review, setReview] = useState<{ plan: Plan; target: string; action: Action }>()
  const [confirm, setConfirm] = useState(false)
  const production = row.environment === "prod"
  const change = useServiceChange({
    row,
    mutationFn: async () => {
      if (!review || (production && !confirm)) throw new Error("Review the target environment.")
      const { plan, target, action } = review
      const response = await postApi(
        path,
        {
          action,
          target,
          tag: action === "deploy" && !plan.initial ? image.tag : undefined,
          current: plan.current,
          head: plan.head,
          uid: plan.uid,
          confirmation: production ? row.application : "",
        },
        "Check GitOps before retrying.",
      )
      return response.json() as Promise<{ operation_id: string; revision: string; submitted: boolean }>
    },
    onSuccess: () => {
      setReview(undefined)
      setImage({ digest: "" })
    },
  })
  const plan = query.data
  function select(target: string, action: Action) {
    if (!plan) return
    change.reset()
    setConfirm(false)
    setReview({ plan, target, action })
  }
  if (history && !review) {
    const available =
      !query.error && !query.isFetching && plan?.configured && !plan.busy && !plan.retry && !plan.initial
    const rollbacks = available
      ? plan.history.flatMap((h) => {
          const previous = h.previous_image.split("@")[1]
          if (
            !previous ||
            h.previous_image === h.target_image ||
            h.previous_image !== plan.repository + "@" + previous ||
            previous === plan.current
          )
            return []
          return [
            { revision: h.revision, previous, when: h.requested_at, review: () => select(previous, "rollback") },
          ]
        })
      : []
    return (
      <>
        <DeploymentChanges row={row} logs show={show} rollbacks={rollbacks} />
        {query.isError && (
          <p className="text-xs text-muted-foreground">Rollback availability could not be checked.</p>
        )}
      </>
    )
  }
  if (query.isPending) return <LoadingState />
  return (
    <div className="space-y-4">
      {change.data && (
        <p role="status" className="rounded-md border p-3">
          GitOps {change.data.revision.slice(0, 8)} ·{" "}
          {change.data.submitted
            ? "Submitted. Check Overview for rollout status."
            : "Commit saved. Sync unconfirmed. Check Argo CD before retrying."}
        </p>
      )}
      {change.isError && (
        <p role="alert" className="text-destructive">
          {change.error.message}
        </p>
      )}
      {query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : review ? (
        <div className="space-y-3">
          <h3 className="font-semibold">
            {review.action === "rollback" ? "Roll back" : review.action === "retry" ? "Retry sync" : "Deploy"} ·{" "}
            {row.namespace}
          </h3>
          <p>{review.plan.repository}</p>
          {review.action === "deploy" && image.tag && <p className="break-all">Tag · {image.tag}</p>}
          <p>
            Current GitOps image <code className="block">{review.plan.current}</code>
          </p>
          <p>
            Target image <code className="block">{review.target}</code>
          </p>
          <p>Replicas · {row.desired ?? "—"}</p>
          {production && (
            <label className="flex items-start gap-2 rounded-md border border-warning p-3">
              <input
                className="mt-1"
                type="checkbox"
                checked={confirm}
                onChange={(e) => setConfirm(e.target.checked)}
              />
              Apply this change to production · {row.application}
            </label>
          )}
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={change.isPending}
              onClick={() => {
                setReview(undefined)
                change.reset()
                void query.refetch()
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={change.isPending || change.isError || (production && !confirm)}
              onClick={() => change.mutate()}
            >
              {change.isPending
                ? "Submitting…"
                : review.action === "rollback"
                  ? "Roll back"
                  : review.action === "retry"
                    ? "Retry sync"
                    : "Deploy"}
            </Button>
          </div>
        </div>
      ) : (
        plan && (
          <>
            <div className="flex items-center justify-between">
              <h3 className="font-medium">GitOps image</h3>
              <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
                Refresh
              </Button>
            </div>
            <code className="block">
              {plan.repository}@{plan.current}
            </code>
            {plan.busy ? (
              <p role="status">Sync in progress. View Overview or Events for details.</p>
            ) : !plan.configured ? (
              <p role="status">Manual sync is not configured. Contact a platform administrator.</p>
            ) : plan.initial ? (
              <Button onClick={() => select(plan.current, "deploy")}>Review first deployment</Button>
            ) : plan.retry ? (
              <Button onClick={() => select(plan.current, "retry")}>Review sync retry</Button>
            ) : (
              <div className="space-y-2">
                <ImagePicker
                  key={plan.repository}
                  project={row.project}
                  env={row.environment}
                  repository={plan.repository}
                  current={plan.current}
                  value={image}
                  select={setImage}
                />
                {/^sha256:[0-9a-f]{64}$/.test(digest) && (
                  <p className="text-xs text-muted-foreground">
                    Current <code title={plan.current}>{plan.current.slice(7,19)}</code> → Selected{" "}
                    <code title={digest}>{digest.slice(7,19)}</code>
                    {digest === plan.current && " · Same image"}
                  </p>
                )}
                <Button
                  disabled={query.isFetching || digest === plan.current || !/^sha256:[0-9a-f]{64}$/.test(digest)}
                  onClick={() => select(digest, "deploy")}
                >
                  Review deployment
                </Button>
              </div>
            )}
            <Button variant="outline" onClick={() => show("History")}>
              History & rollback
            </Button>
          </>
        )
      )}
    </div>
  )
}
