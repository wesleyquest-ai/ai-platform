import { StackedBar } from "@/components/charts/stacked-bar"
import { PlatformReserve } from "./platform-reserve"
import { useState, type FormEvent } from "react"
import { useQuery, useMutation } from "@tanstack/react-query"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardTitle, CardDescription } from "@/components/ui/card"
import type { Options } from "../projects/management-api"
import type { InfrastructureSnapshot } from "./api"
import { budget, poolQuery, resources, type Budget, type Reserve } from "./pool"

function BudgetBreakdown({ row }: { row: Budget[number] }) {
  const color = row.field === "cpuMillis" ? "var(--chart-cpu)" : "var(--chart-memory)"
  const total=row.physical??row.capacity
  const segments = [
    ...(row.physical==null?[]:[{label:"Node reservations & overhead",value:total-row.capacity,backgroundColor:"var(--primary)"}]),
    { label: "Platform reserve", value: row.capacity - row.pool, backgroundColor: "var(--muted-foreground)" },
    { label: "Assigned requests", value: row.assigned, backgroundColor: color },
    { label: "Available", value: Math.max(0, row.available), backgroundColor: `color-mix(in srgb, ${color} 24%, var(--card))` },
  ]
  const showBar = row.capacity > 0 && row.available >= 0
  return <>
    {showBar && <StackedBar segments={segments} total={total} format={row.format}/>}
    <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1.5">
      {segments.map(({label, value, backgroundColor}) => <div key={label} className="contents">
        <dt className="flex items-center gap-2">
          {showBar && <span aria-hidden className="size-2.5 rounded-sm" style={{ backgroundColor }} />}
          {label}
        </dt>
        <dd className="text-right">{row.format(value)}</dd>
      </div>)}
    </dl>
    <dl className="grid grid-cols-[1fr_auto] gap-2 border-t pt-3 text-muted-foreground [&_dd]:text-right">
      {row.physical!=null && <><dt>Eligible node capacity</dt><dd>{row.format(total)}</dd></>}
      <dt>Schedulable capacity</dt><dd>{row.format(row.capacity)}</dd>
      <dt>Project pool</dt><dd>{row.format(Math.max(0,row.pool))}</dd>
      <dt>Combined limits</dt><dd>{row.format(row.limits)}</dd>
    </dl>
  </>
}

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
  const rows = budget(data, editing && !invalid ? draft : reserve, Object.values({...options.holds,...options.projects}))
  const reducing = resources.every(r => draft[r.field] <= reserve[r.field])
  const blocked = invalid || stale || !rows || (!reducing && rows.some(r => r.available < 0)) ||
    resources.every(r => draft[r.field] === reserve[r.field]) || mutation.isPending || !options.enabled

  function submit(e: FormEvent) {
    e.preventDefault()
    if (editing && !blocked) mutation.mutate({previous:editing,reserved:draft}, {onSuccess:() => setEditing(null)})
  }
  return <>
  <Card className="gap-4 p-5 shadow-none">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><CardTitle><h2>Platform reserve</h2></CardTitle>
        <CardDescription>Budget for shared services before assigning project quotas.</CardDescription></div>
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
    <PlatformReserve data={data} reserve={editing && !invalid ? draft : reserve} />
    {pending && mutation.data && <p role="status" className="text-sm">
      {synced ? "Reserve applied." : "Saved to GitOps. Waiting for catalog synchronization."}{" "}
      <a className="underline" href={mutation.data.url} target="_blank" rel="noreferrer">View commit {mutation.data.commit.slice(0,8)}</a>
    </p>}
  </Card>
  <Card className="gap-4 p-5 shadow-none">
      <div><CardTitle><h2>Project resource pool</h2></CardTitle>
        <CardDescription>Ready, uncordoned nodes contribute to the pool after the platform reserve. Each Pod must fit on one node.</CardDescription></div>
    {!rows ? <p>Check node readiness, scheduling metrics and allocatable capacity.</p> :
      <div className="grid gap-4 @2xl/main:grid-cols-2">{rows.map(r =>
        <section key={r.field} className="space-y-3 rounded-lg border p-4 text-sm tabular-nums">
          <h3 className="font-medium">{r.label} · Maximum for a new project</h3>
          <strong className="text-2xl" title={Math.max(0,r.available) + " " + r.unit}>{r.maximum(Math.max(0,r.available))}</strong>
          <BudgetBreakdown row={r} />
          {r.available < 0 ? <p className="text-destructive" role="alert">Budget exceeded by {r.format(-r.available)}. Reduce quotas or the reserve to recover.</p> :
            r.limits > r.pool && <p role="status" className="text-amber-700 dark:text-amber-300">Combined limits exceed the pool.</p>}
        </section>)}</div>}
  </Card>
  </>
}
