import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Link } from "react-router"
import { Button } from "@/components/ui/button"
import { QueryFeedback } from "@/components/common/feedback"
import { apiQuery, postApi } from "@/lib/api"

type Status = { status: string; count: number; uid: string }
type Review = {
  head: string
  uid: string
  fixed: boolean
  images: Record<string, { repository: string; private: boolean }>
}

function Enable({ path, label, refresh }: { path: string; label: string; refresh: () => void }) {
  const client = useQueryClient()
  const [aliases, select] = useState<string[]>([])
  const review = useMutation({
    mutationFn: () => client.fetchQuery({ ...apiQuery<Review>(path), staleTime: 0, retry: false }),
    onSuccess: (data) => select(Object.keys(data.images).filter((key) => data.fixed || !data.images[key].private)),
  })
  const submit = useMutation({
    mutationFn: async ({ head, uid }: Review): Promise<{ commit: string }> => {
      const response = await postApi(path, { head, uid, aliases }, "Could not enable Airflow.")
      return response.json()
    },
    onSuccess: refresh,
  })
  const data = review.data
  if (submit.data)
    return (
      <span role="status" className="text-xs">
        GitOps {submit.data.commit.slice(0, 8)} · Submitted
      </span>
    )
  return (
    <div className="grid min-w-0 justify-items-start gap-2">
      {!data ? (
        <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate()}>
          {review.isPending ? "Checking…" : "Enable " + label}
        </Button>
      ) : (
        <>
          <p>Allow the shared {label} scheduler to launch tasks and read project Pod logs.</p>
          <fieldset disabled={data.fixed || submit.isPending} className="grid min-w-0 gap-2">
            <legend className="mb-2 font-medium">Approved images</legend>
            {Object.entries(data.images).map(([key, image]) => (
              <label key={key} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={aliases.includes(key)}
                  onChange={(event) =>
                    select(event.target.checked ? [...aliases, key] : aliases.filter((alias) => alias !== key))
                  }
                />
                <span className="break-all">
                  {key} · {image.repository}
                  {image.private && " · Private"}
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!aliases.length || submit.isPending || submit.isError}
              onClick={() => submit.mutate(data)}
            >
              {submit.isPending ? "Submitting…" : "Confirm " + label}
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
        </>
      )}
      {(review.error || submit.error) && <p role="alert">{review.error?.message ?? submit.error?.message}</p>}
    </div>
  )
}

export function AirflowAccess({ project, check }: { project: string; check: (env: string) => React.ReactNode }) {
  const base = "/projects/" + encodeURIComponent(project)
  const path = base + "/integrations/airflow/access"
  const [pending, setPending] = useState<string>()
  const query = useQuery({
    ...apiQuery<Record<string, Status>>(path),
    retry: false,
    refetchInterval: (q) =>
      pending && !["Enabled", "Sync failed"].includes(q.state.data?.[pending]?.status ?? "") ? 5000 : false,
  })
  if (!query.data || query.error) return <QueryFeedback query={query} />
  return (
    <div className="grid gap-2 text-sm">
      {Object.entries(query.data).map(([env, state]) => {
        const label = env === "prod" ? "Production" : "Development"
        return (
          <div key={env + state.uid} className="grid min-w-0 gap-2 border-t pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link className="font-medium hover:underline" to={base + "/pipelines?env=" + env}>
                {label} · {state.count} {state.count === 1 ? "pipeline" : "pipelines"}
              </Link>
              <span className="text-xs text-muted-foreground">{state.status}</span>
            </div>
            {state.status === "Enabled" && state.count > 0 && check(env)}
            {state.status === "Ready to enable" && (
              <Enable
                path={path + "/" + env}
                label={label}
                refresh={() => {
                  setPending(env)
                  void query.refetch()
                }}
              />
            )}
            {state.status === "Not installed" && <p>Install pipeline access for this Airflow environment.</p>}
            {state.status === "Sync failed" && <p>Check onprem-pipeline-access-{env} in Argo CD.</p>}
          </div>
        )
      })}
      <Button variant="ghost" size="sm" className="justify-self-start" onClick={() => void query.refetch()}>
        Refresh status
      </Button>
    </div>
  )
}
