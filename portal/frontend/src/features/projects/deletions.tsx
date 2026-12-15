import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardTitle } from "@/components/ui/card"
import { LoadingState, ErrorState } from "@/components/common/feedback"
import { StatusBadge } from "@/components/common/status-badge"
import { apiQuery } from "@/lib/api"
import type { Definition } from "./management-api"

const steps = {
  freeze: "Blocking new workloads and storage",
  drain: "Stopping workloads",
  release: "Checking storage and preparing cleanup",
  purge: "Removing project resources from GitOps",
  verify: "Waiting for cluster cleanup",
  done: "Cleanup verified",
}
type Job = { project: string; phase: keyof typeof steps; failure: string | null; state: string; attempts: number }
type Entry = { project: string; actor: string; occurred_at: string; phase: string; detail: string | null; revision: string | null }
type Preview = { uid: string; claims: number; workloads: Record<string, number> }

export const deletionQuery = apiQuery<{ jobs: Job[]; events: Entry[] }>("/admin/deletions")

async function post(path: string, body?: unknown) {
  const result = await fetch("/api/v1/admin/deletions/" + path, {
    method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body),
  })
  if (!result.ok) {
    const message = await result.json().catch(() => null)
    throw new Error(typeof message?.detail === "string" ? message.detail : "Refresh the project and check the deletion status.")
  }
}

function Progress({ job }: { job: Job }) {
  const client = useQueryClient()
  const retry = useMutation({
    mutationFn: () => post(job.project + "/retry"),
    onSuccess: () => client.invalidateQueries({queryKey:deletionQuery.queryKey}),
    retry: false,
  })
  return <div className="space-y-2 text-sm" role="status">
    <div className="flex flex-wrap items-center gap-3">
      <strong>{job.project}</strong><StatusBadge status={job.state} />
      <span>{steps[job.phase]}</span>
    </div>
    {job.failure && <>
      <p className="text-destructive">{job.failure}</p>
      <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate()}>
        Retry cleanup
      </Button>
    </>}
    {retry.error && <p role="alert">{retry.error.message}</p>}
  </div>
}

export function DeletionHistory() {
  const history = useQuery({...deletionQuery, refetchInterval:q =>
    q.state.data?.jobs.some(j => j.state === "Deleting") ? 5000 : 30000})
  if (history.isError) return <ErrorState error={history.error} retry={() => void history.refetch()} />
  if (!history.data?.jobs.length) return null
  return <Card className="gap-3 p-5 shadow-none">
    {history.data.jobs.filter(j => j.state !== "Deleted").map(j => <Progress job={j} key={j.project} />)}
    <details>
      <summary className="cursor-pointer text-sm font-medium">Project deletion history</summary>
      <ol className="mt-3 divide-y text-xs">
        {history.data.events.map((e,i) => <li className="flex flex-wrap gap-3 py-3" key={i}>
          <time>{new Date(e.occurred_at).toLocaleString()}</time>
          <strong>{e.project}</strong><span>{e.phase}</span><span className="break-all">{e.actor}</span>
          {e.revision && <code>{e.revision.slice(0,8)}</code>}
          {e.detail && <span className="break-all">{e.detail}</span>}
        </li>)}
      </ol>
    </details>
  </Card>
}

export function DeleteProject({ project, enabled, close }: {
  project: Definition; enabled: boolean; close: () => void
}) {
  const [id,setId] = useState("")
  const client = useQueryClient()
  const key = project.id
  const preview = useQuery({...apiQuery<Preview>(`/admin/projects/${key}/delete-check`),
    enabled, retry:false, refetchInterval:30000})
  const submit = useMutation({
    mutationFn: (uid:string) => post(key,{confirmation:id, uid, previous:project, stop_workloads:true}),
    onSuccess: () => {
      void client.invalidateQueries({queryKey:deletionQuery.queryKey})
      close()
    },
    retry:false,
  })
  const data = preview.data
  const ready = enabled && preview.isSuccess && !!data && !data.claims && id === key && !submit.isPending
  return <form className="space-y-4 text-sm" onSubmit={e => {
    e.preventDefault()
    if (ready && data) submit.mutate(data.uid)
  }}>
    <CardTitle>Delete {key} permanently</CardTitle>
    <p>New workloads will be blocked. Running jobs will be cancelled and workloads stopped.
      All resources in this namespace will be deleted. The ID cannot be reused.</p>
    {!enabled && <p>GitOps writing is unavailable or this is the last project.</p>}
    {enabled && preview.isPending && <LoadingState />}
    {preview.isError && <ErrorState error={preview.error} retry={() => void preview.refetch()} />}
    {data && <dl className="grid grid-cols-1 gap-x-6 rounded-lg border px-4 sm:grid-cols-2">
      {Object.entries({...data.workloads, persistent_volume_claim:data.claims}).map(([kind,n]) =>
        <div className="flex justify-between border-b py-2 last:border-0" key={kind}>
          <dt className="capitalize">{kind.replaceAll("_"," ")}s</dt><dd>{n}</dd>
        </div>)}
    </dl>}
    {!!data?.claims && <p role="alert" className="text-destructive">Deletion blocked. Back up and resolve persistent volume claims first.</p>}
    <label className="flex gap-2"><input type="checkbox" required />
      I have checked backups and authorize stopping all workloads and deleting this namespace.
    </label>
    <label className="block">Type {key} to confirm
      <Input required autoComplete="off" name="confirmation" value={id} onChange={e => setId(e.target.value)} />
    </label>
    {submit.error && <p role="alert" className="text-destructive">{submit.error.message}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" onClick={close}>Cancel</Button>
      <Button type="submit" variant="destructive" disabled={!ready}>Delete project</Button>
    </div>
  </form>
}
