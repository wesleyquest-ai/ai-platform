import { serviceDemand } from "./platform"
import { QuotaMeter } from "@/components/common/resource-meter"
import { postApi } from "@/lib/api"
import { dashboardRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { QueryFeedback } from "@/components/common/feedback"
import { Settings } from "lucide-react"
import { useState, type FormEvent } from "react"
import { useMutation } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardTitle, CardDescription } from "@/components/ui/card"
import { optionsQuery } from "../projects/management-api"
import type { InfrastructureSnapshot } from "./api"
import { budget, poolQuery, resources, type Reserve } from "./pool"

async function saveReserve(change: { previous: Reserve; reserved: Reserve }) {
  const response = await postApi("/admin/resource-pool", change, "Unable to update platform reserve.")
  return response.json() as Promise<{ commit: string; url: string }>
}

export function ResourcePool({ data }: { data: InfrastructureSnapshot }) {
  const catalog = useDashboardQuery(optionsQuery)
  const options = catalog.data
  const [editing, setEditing] = useState<Reserve | null>(null)
  const [cpu, setCpu] = useState("")
  const [memory, setMemory] = useState("")
  const mutation = useMutation({ mutationFn: saveReserve, retry: false })
  const pending = mutation.isSuccess ? mutation.variables.reserved : null
  const query = useDashboardQuery({
    ...poolQuery,
    refetchInterval: (q) =>
      pending && resources.some((r) => pending[r.field] !== q.state.data?.[r.field])
        ? 10_000
        : dashboardRefreshMs,
  })
  if (!query.data || !options)
    return (
      <>
        <QueryFeedback query={catalog} />
        <QueryFeedback query={query} />
      </>
    )
  const reserve = query.data
  const synced = pending && resources.every((r) => pending[r.field] === reserve[r.field])
  const stale = editing && resources.some((r) => editing[r.field] !== reserve[r.field])
  const draft = { cpuMillis: Math.round(Number(cpu) * 1000), memoryMiB: Number(memory) * 1024 }
  const invalid =
    !cpu ||
    !memory ||
    draft.cpuMillis / 1000 !== Number(cpu) ||
    Object.values(draft).some((n) => !Number.isInteger(n) || n < 0 || n > 2147483647)
  const rows = budget(
    data,
    editing && !invalid ? draft : reserve,
    Object.values({ ...options.holds, ...options.projects }),
  )
  const reducing = resources.every((r) => draft[r.field] <= reserve[r.field])
  const blocked =
    catalog.isError ||
    query.isError ||
    invalid ||
    stale ||
    !rows ||
    (!reducing && rows.some((r) => r.available < 0)) ||
    resources.every((r) => draft[r.field] === reserve[r.field]) ||
    mutation.isPending ||
    !options.enabled

  function submit(e: FormEvent) {
    e.preventDefault()
    if (editing && !blocked)
      mutation.mutate({ previous: editing, reserved: draft }, { onSuccess: () => setEditing(null) })
  }
  return (
    <>
      <QueryFeedback query={catalog} />
      <QueryFeedback query={query} />
      <Card className="gap-4 p-5 shadow-none">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>
              <h2>Project allocation</h2>
            </CardTitle>
            <CardDescription>
              Request quotas / allocatable on eligible nodes after the platform reserve.
            </CardDescription>
          </div>
          {!editing && options.enabled && (!pending || synced) && (
            <Button
              variant="outline"
              aria-label="Project allocation settings"
              onClick={() => {
                mutation.reset()
                setCpu(String(reserve.cpuMillis / 1000))
                setMemory(String(reserve.memoryMiB / 1024))
                setEditing(reserve)
              }}
            >
              <Settings aria-hidden />
              Settings
            </Button>
          )}
        </div>
        {editing && (
          <form onSubmit={submit} className="space-y-3 rounded-lg border p-4 text-sm">
            <h3 className="font-medium">Platform reserve</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Reserved CPU (cores)
                <Input
                  type="number"
                  required
                  min={0}
                  step="any"
                  value={cpu}
                  onChange={(e) => setCpu(e.target.value)}
                />
              </label>
              <label>
                Reserved memory (GiB)
                <Input
                  type="number"
                  required
                  min={0}
                  step="any"
                  value={memory}
                  onChange={(e) => setMemory(e.target.value)}
                />
              </label>
            </div>
            {resources.map(({ field, label, format }) => {
              const cpu = field === "cpuMillis"
              const { requests, usage } = serviceDemand(data, cpu ? "cpu_cores" : "memory_bytes")
              const scale = cpu ? 1000 : 1 / 2 ** 20
              const over = requests != null && requests * scale > draft[field]
              const high = usage != null && usage > 0 && usage * scale >= draft[field] * 0.9
              return (
                <div key={field} className="text-xs">
                  Platform {label} · Requests {requests == null ? "—" : format(requests * scale)} · Usage{" "}
                  {usage == null ? "—" : format(usage * scale)}
                  {!invalid && (over || high) && (
                    <p className="text-warning" role="status">
                      {over ? "Requests exceed this reserve." : "Usage is at least 90% of this reserve."}
                    </p>
                  )}
                </div>
              )
            })}
            <p className="text-muted-foreground">Preview below. Exclude resources already reserved by K3s.</p>
            {invalid && <p role="alert">Use nonnegative values in steps of 0.001 cores and 1/1024 GiB.</p>}
            {stale && <p role="alert">Reserve changed. Cancel and reopen the editor.</p>}
            {mutation.isError && <p role="alert">{mutation.error.message}</p>}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={mutation.isPending}
                onClick={() => setEditing(null)}
              >
                Cancel
              </Button>
              <Button disabled={!!blocked}>Save reserve</Button>
            </div>
          </form>
        )}

        {pending && mutation.data && (
          <p role="status" className="text-sm">
            {synced ? "Reserve applied." : "Saved to GitOps. Waiting for catalog synchronization."}{" "}
            <a className="underline" href={mutation.data.url} target="_blank" rel="noreferrer">
              View commit {mutation.data.commit.slice(0, 8)}
            </a>
          </p>
        )}
        {options.holds && !!Object.keys(options.holds).length && (
          <p className="text-sm">Pending cleanup · {Object.keys(options.holds).join(", ")}</p>
        )}
        {!rows ? (
          <p>Check node readiness, scheduling metrics and allocatable capacity.</p>
        ) : (
          <div className="grid gap-4 @2xl/main:grid-cols-2">
            {rows.map((r) => (
              <section key={r.field} className="space-y-3 rounded-lg border p-4 text-sm tabular-nums">
                <div className="flex flex-wrap justify-between gap-2">
                  <h3 className="font-medium">{r.label}</h3>
                  <strong>
                    {r.format(r.assigned)} / {r.format(Math.max(0, r.pool))}
                  </strong>
                </div>
                <QuotaMeter
                  resource={r.field}
                  label={r.label + " project allocation"}
                  used={r.assigned}
                  hard={r.pool}
                />
                <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
                  <span>{r.maximum(Math.max(0, r.available))} available</span>
                  <span>Platform reserve · {r.format(r.capacity - r.pool)}</span>
                </div>
                {r.available < 0 ? (
                  <p className="text-destructive" role="alert">
                    Budget exceeded by {r.format(-r.available)}. Reduce quotas or the reserve to recover.
                  </p>
                ) : (
                  r.limits > r.pool && (
                    <p role="status" className="text-warning">
                      Combined limits ({r.format(r.limits)}) exceed the pool.
                    </p>
                  )
                )}
              </section>
            ))}
          </div>
        )}
      </Card>
    </>
  )
}
