import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { CardTitle } from "@/components/ui/card"
import { LoadingState, ErrorState } from "@/components/common/feedback"
import { useNavigate } from "react-router"
import { apiQuery } from "@/lib/api"
import type { Definition } from "./management-api"

type Preview = { uid: string; claims: number; storage?: Record<string, {uid:string; pv:string}>; workloads: Record<string, number> }

async function post(path: string, body?: unknown) {
  const result = await fetch("/api/v1/admin/deletions/" + path, {
    method: "POST", headers: {"Content-Type":"application/json"}, body: JSON.stringify(body),
  })
  if (!result.ok) {
    const message = await result.json().catch(() => null)
    throw new Error(typeof message?.detail === "string" ? message.detail : "Refresh the project and check the deletion status.")
  }
  return result.json() as Promise<{operation_id?:string}>
}

export function DeleteProject({ project, enabled, close }: {
  project: Definition; enabled: boolean; close: () => void
}) {
  const [id,setId] = useState("")
  const client = useQueryClient()
  const navigate=useNavigate()
  const key = project.id
  const preview = useQuery({...apiQuery<Preview>(`/admin/projects/${key}/delete-check`),
    enabled, retry:false, refetchInterval:30000})
  const submit = useMutation({
    mutationFn: ({uid,storage}:Preview) => post(key,{confirmation:id, uid, previous:project, stop_workloads:true, ...(storage && {storage})}),
    onSuccess: result => {
      void client.invalidateQueries({queryKey:["operations"]})
      if (result.operation_id) navigate("/projects?operation="+result.operation_id)
      else close()
    },
    retry:false,
  })
  const data = preview.data
  const ready = enabled && preview.isSuccess && !!data && !data.claims && id === key && !submit.isPending
  return <form className="space-y-4 text-sm" onSubmit={e => {
    e.preventDefault()
    if (ready && data) submit.mutate(data)
  }}>
    <CardTitle>Delete {key} permanently</CardTitle>
    <p>New workloads will be blocked. Running jobs will be cancelled and workloads stopped.
      All resources in this namespace will be deleted. The ID cannot be reused.</p>
    {!enabled && <p>GitOps writing is unavailable or this is the last project.</p>}
    {enabled && preview.isPending && <LoadingState />}
    {preview.isError && <ErrorState error={preview.error} retry={() => void preview.refetch()} />}
    {data && <dl className="grid grid-cols-1 gap-x-6 rounded-lg border px-4 sm:grid-cols-2">
      {Object.entries({...data.workloads, unmanaged_PVC:data.claims, managed_PVC:Object.keys(data.storage ?? {}).length}).map(([kind,n]) =>
        <div className="flex justify-between border-b py-2 last:border-0" key={kind}>
          <dt className="capitalize">{kind.replaceAll("_"," ")}s</dt><dd>{n}</dd>
        </div>)}
    </dl>}
    {!!Object.keys(data?.storage ?? {}).length && <p role="alert" className="text-destructive">
      All workspace home files and /project files will be permanently deleted. Files in /shared will remain.
    </p>}
    {!!data?.claims && <p role="alert" className="text-destructive">Deletion blocked. Back up and resolve persistent volume claims first.</p>}
    <label className="flex gap-2"><input type="checkbox" required />
      I have checked backups and authorize stopping all workloads and deleting this namespace and its managed storage.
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
