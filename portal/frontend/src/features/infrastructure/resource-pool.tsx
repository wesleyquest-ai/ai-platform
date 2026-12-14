import { useState, type FormEvent } from "react"
import { useQuery, useMutation } from "@tanstack/react-query"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardTitle, CardDescription } from "@/components/ui/card"
import type { Options } from "../projects/management-api"
import type { InfrastructureSnapshot } from "./api"
import { budget, poolQuery, resources, type Reserve } from "./pool"

async function saveReserve(change: { previous: Reserve; reserved: Reserve }) {
  const response = await fetch("/api/v1/admin/resource-pool", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok) throw new Error(typeof body?.detail === "string" ? body.detail : "Unable to update platform reserve.")
  return body as {commit:string; url:string}
}

export function ResourcePool({data, options}: {data: InfrastructureSnapshot; options: Options}) {
  const [editing, setEditing] = useState<Reserve | null>(null)
  const [cpu,setCpu] = useState("")
  const [memory,setMemory] = useState("")
  const mutation = useMutation({ mutationFn:saveReserve, retry:false })
  const pending = mutation.isSuccess ? mutation.variables.reserved : null
  const query = useQuery({...poolQuery, refetchInterval: pending ? 10000 : 30000})
  if (query.isPending) return <LoadingState />
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />
  const reserve = query.data
  const synced = pending && resources.every(r => pending[r.field] === reserve[r.field])
  const stale = editing && resources.some(r => editing[r.field] !== reserve[r.field])
  const draft = {cpuMillis: Math.round(Number(cpu)*1000), memoryMiB: Number(memory)*1024}
  const invalid = !cpu || !memory || draft.cpuMillis/1000 !== Number(cpu) ||
    Object.values(draft).some(n => !Number.isInteger(n) || n < 0 || n > 2147483647)
  const rows = budget(data, editing && !invalid ? draft : reserve, Object.values(options.projects))
  const reducing = resources.every(r => draft[r.field] <= reserve[r.field])
  const blocked = invalid || stale || !rows || (!reducing && rows.some(r => r.available < 0)) ||
    resources.every(r => draft[r.field] === reserve[r.field]) || mutation.isPending || !options.enabled

  function submit(e: FormEvent) {
    e.preventDefault()
    if (editing && !blocked) mutation.mutate({previous:editing,reserved:draft}, {onSuccess:() => setEditing(null)})
  }
  return <Card className="gap-4 p-5 shadow-none">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><CardTitle><h2>Project resource pool</h2></CardTitle>
        <CardDescription>Ready, uncordoned nodes contribute to the pool after the platform reserve. Each Pod must fit on one node.</CardDescription></div>
      {!editing && options.enabled && (!pending || synced) &&
        <Button variant="outline" onClick={() => {
          mutation.reset()
          setCpu(String(reserve.cpuMillis/1000))
          setMemory(String(reserve.memoryMiB/1024))
          setEditing(reserve)
        }}>Edit reserve</Button>}
    </div>
    {editing && <form onSubmit={submit} className="space-y-3 rounded-lg border p-4 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Reserved CPU (cores)<Input type="number" required min={0} step="any" value={cpu} onChange={e=>setCpu(e.target.value)} /></label>
        <label>Reserved memory (GiB)<Input type="number" required min={0} step="any" value={memory} onChange={e=>setMemory(e.target.value)} /></label>
      </div>
      <p className="text-muted-foreground">Preview below. This budget does not reserve physical resources on nodes.</p>
      {invalid && <p role="alert">Enter nonnegative values in whole mCPU and MiB.</p>}
      {stale && <p role="alert">Reserve changed. Cancel and reopen the editor.</p>}
      {mutation.isError && <p role="alert">{mutation.error.message}</p>}
      <div className="flex gap-2"><Button type="button" variant="outline" disabled={mutation.isPending} onClick={()=>setEditing(null)}>Cancel</Button>
        <Button disabled={!!blocked}>Save reserve</Button></div>
    </form>}
    {pending && mutation.data && <p role="status" className="text-sm">
      {synced ? "Reserve applied." : "Saved to GitOps. Waiting for catalog synchronization."}{" "}
      <a className="underline" href={mutation.data.url} target="_blank" rel="noreferrer">View commit {mutation.data.commit.slice(0,8)}</a>
    </p>}
    {!rows ? <p>Check node readiness, scheduling metrics and allocatable capacity.</p> :
      <div className="grid gap-4 @2xl/main:grid-cols-2">{rows.map(r =>
        <section key={r.field} className="space-y-3 rounded-lg border p-4 text-sm tabular-nums">
          <h3 className="font-medium">{r.label} · Available for new projects</h3>
          <strong className="text-2xl" title={Math.max(0,r.available) + " " + r.unit}>{r.maximum(Math.max(0,r.available))}</strong>
          <dl className="grid grid-cols-[1fr_auto] gap-2">
            <dt>Schedulable capacity</dt><dd>{r.format(r.capacity)}</dd>
            <dt>Platform reserve</dt><dd>{r.format(r.capacity-r.pool)}</dd>
            <dt>Project pool</dt><dd>{r.format(Math.max(0,r.pool))}</dd>
            <dt>Assigned requests</dt><dd>{r.format(r.assigned)}</dd>
            <dt>Combined limits</dt><dd>{r.format(r.limits)}</dd>
          </dl>
          {r.available < 0 ? <p className="text-destructive" role="alert">Budget exceeded by {r.format(-r.available)}. Reduce quotas or the reserve to recover.</p> :
            r.limits > r.pool && <p role="status" className="text-amber-700 dark:text-amber-300">Combined limits exceed the pool.</p>}
        </section>)}</div>}
  </Card>
}
