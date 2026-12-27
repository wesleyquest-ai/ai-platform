import {SubmissionWarning} from "@/components/operations/change-guidance"
import { useQueryClient, useMutation } from "@tanstack/react-query"
import { apiQuery, postApi } from "@/lib/api"
import { Link, useSearchParams } from "react-router"
import { useEffect, useRef } from "react"
import { ArrowRight } from "lucide-react"
import { useDashboardQuery, runningRefreshMs, dashboardRefreshMs } from "@/lib/dashboard-query"
import { activityKey } from "@/components/operations/api"
import { RelativeTime } from "@/components/common/refresh"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"

type Review = {
  head: string
  uid: string
  target: string
  revision: string
  current: string | null
  previous_images?: string[]
  images: string[]
}

type Release = {
  id: string
  phase: string
  action: string
  revision: string
  git_commit: string | null
  failure: string | null
  started_at: string
}
const phases: Record<string, string> = {
  request: "Submitting",
  syncing: "GitOps submitted · Awaiting production",
  loading: "Argo CD synced · Loading DAG",
  checking: "Checking Airflow",
  verified: "Verified in Airflow",
  unconfirmed: "Unconfirmed",
}
function pending(r: Release) {
  return !r.failure && r.phase !== "verified"
}
function Progress({ row }: { row: Release }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <Link className="underline" to={"/activity?operation=" + row.id}>
        {row.action === "promote" ? "Promotion" : "Rollback"} · {row.revision.slice(0, 8)}
      </Link>
      <span className={row.failure ? "text-warning" : pending(row) ? "text-processing" : "text-success"}>
        {phases[row.phase] ?? row.phase}
      </span>
      {row.git_commit && <span>GitOps {row.git_commit.slice(0, 8)}</span>}
      <RelativeTime time={Date.parse(row.started_at)} />
      {row.failure && <span className="basis-full text-warning">{row.failure}</span>}
    </div>
  )
}
function ImageChange({ action, image }: { action: string; image: string }) {
  const [repository, digest] = image.split("@sha256:")
  if (!digest)
    return (
      <code className="break-all text-xs">
        {action} · {image}
      </code>
    )
  return (
    <details className="min-w-0 text-xs">
      <summary className="cursor-pointer break-all">
        <span
          className={action === "Remove" ? "text-muted-foreground" : action === "Use" ? "text-success" : ""}
        >
          {action}
        </span>{" "}
        · {repository} <code>{digest.slice(0, 12)}</code>
      </summary>
      <code className="block break-all pt-1 text-muted-foreground">{image}</code>
    </details>
  )
}
export function PipelineRelease({ project, dag, prod }: { project: string; dag: string; prod: boolean }) {
  const base = "/projects/" + encodeURIComponent(project) + "/pipeline-releases/" + encodeURIComponent(dag)
  const path = base + (prod ? "/rollback" : "/promote")
  const label = prod ? "Roll back" : "Promote to production"
  const client = useQueryClient()
  const history = useDashboardQuery({
    ...apiQuery<{ items: Release[] }>(base),
    retry: false,
    refetchInterval: (q) => (q.state.data?.items.some(pending) ? runningRefreshMs : dashboardRefreshMs),
  })
  const [latest, ...older] = history.data?.items ?? []
  const review = useMutation({
    mutationFn: () => client.fetchQuery({ ...apiQuery<Review>(path), staleTime: 0, retry: false }),
  })
  const sending=useRef(false)
  const submit = useMutation({
    retry:false,
    mutationFn: async ({ head, uid, target }: Review): Promise<{ commit: string; operation: string }> => {
      const response = await postApi(path, { head, uid, target }, "Could not submit the release.")
      return response.json()
    },
    onSettled: () => {
      sending.current=false
      void history.refetch()
      void client.invalidateQueries({ queryKey: activityKey })
    },
  })
  const [params] = useSearchParams()
  const reviewed = useRef(false)
  const { mutate } = review
  useEffect(() => {
    if (
      !prod &&
      params.get("review") === "promote" &&
      !reviewed.current &&
      history.isSuccess &&
      !(latest && pending(latest))
    ) {
      reviewed.current = true
      mutate()
    }
  }, [prod, params, history.isSuccess, latest, mutate])
  const data = review.data
  const submitted = submit.data && !history.data?.items.some((r) => r.id === submit.data?.operation)
  return (
    <div className="grid w-full min-w-0 justify-items-start gap-2 text-sm">
      {latest && <Progress row={latest} />}
      {!!older.length && (
        <details>
          <summary className="cursor-pointer text-xs">Earlier releases</summary>
          <div className="mt-2 grid gap-2">
            {older.map((r) => (
              <Progress key={r.id} row={r} />
            ))}
          </div>
        </details>
      )}
      {submitted && submit.data ? (
        <Link className="underline" to={"/activity?operation=" + submit.data.operation}>
          GitOps {submit.data.commit.slice(0, 8)} submitted · View activity
        </Link>
      ) : latest && pending(latest) ? null : !data || submit.data ? (
        <Button
          size="sm"
          variant="outline"
          disabled={review.isPending}
          onClick={() => {
            submit.reset()
            review.mutate()
          }}
        >
          {review.isPending ? "Checking…" : label}
        </Button>
      ) : (
        <Card className="grid w-full min-w-0 gap-3 p-4">
          <strong className="break-all">
            {label} · {dag}
          </strong>
          <div className="space-y-2 rounded-lg border border-environment-prod/40 bg-environment-prod-subtle p-3">
            <p className="font-medium text-environment-prod">Production change · {project}</p>
            <p className="flex flex-wrap items-center gap-2">
              Revision · <code>{data.current?.slice(0, 8) ?? "First release"}</code>
              <ArrowRight className="size-4" aria-label="to" />
              <code>{data.revision.slice(0, 8)}</code>
            </p>
          </div>
          {[...new Set(data.previous_images)]
            .filter((image) => !data.images.includes(image))
            .map((image) => (
              <ImageChange key={image} action="Remove" image={image} />
            ))}
          {[...new Set(data.images)].map((image) => (
            <ImageChange
              key={image}
              action={data.previous_images?.includes(image) ? "Keep" : "Use"}
              image={image}
            />
          ))}
          {!data.current && (
            <p>New pipelines start enabled. Check production access and the schedule before promoting.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={submit.isPending || submit.isError}
              onClick={() => {if(!sending.current){sending.current=true;submit.mutate(data)}}}
            >
              {submit.isPending ? "Submitting…" : prod ? "Confirm rollback" : "Confirm promotion"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={submit.isPending}
              onClick={() => {
                review.reset()
                submit.reset()
              }}
            >
              Cancel
            </Button>
          </div>
        </Card>
      )}
      <SubmissionWarning error={submit.error} resource="pipeline" project={project}/>
      {(review.error || submit.error) && <p role="alert">{review.error?.message ?? submit.error?.message}</p>}
    </div>
  )
}
