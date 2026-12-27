import { useState } from "react"
import { QueryFeedback, EmptyState } from "@/components/common/feedback"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { apiQuery } from "@/lib/api"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { useDashboardQuery } from "@/lib/dashboard-query"

type Node = {
  name: string
  cpu: number | null
  memory: number | null
  gpu: number | null
  total_gpu: number
  fits: boolean | null
  reasons: string[]
}
export function Planner() {
  const [plan, simulate] = useState({ cpu: 1000, memory: 2048, gpu: 0 })
  const query = useDashboardQuery(
    apiQuery<{ nodes: Node[] }>(
      "/infrastructure/placement?cpu=" + plan.cpu + "&memory=" + plan.memory + "&gpu=" + plan.gpu,
    ),
  )
  const eligible = query.data?.nodes.filter((n) => n.fits).length ?? 0
  const copies = (n: Node) =>
    n.fits
      ? Math.floor(
          Math.min(
            ((n.cpu ?? 0) * 1000) / plan.cpu,
            (n.memory ?? 0) / (plan.memory * 2 ** 20),
            plan.gpu ? (n.gpu ?? 0) / plan.gpu : Infinity,
          ),
        )
      : 0
  return (
    <section className="min-w-0 space-y-4 rounded-xl border bg-card p-5 text-sm">
      <h2 className="font-semibold">Workspace placement</h2>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          const data = new FormData(e.currentTarget)
          simulate({
            cpu: Math.round(Number(data.get("cpu")) * 1000),
            memory: Number(data.get("memory")) * 1024,
            gpu: Number(data.get("gpu")),
          })
        }}
      >
        <label className="grid gap-1">
          CPU (cores)
          <Input
            name="cpu"
            className="w-28"
            required
            type="number"
            min={0.1}
            step={0.1}
            max={128}
            defaultValue={1}
          />
        </label>
        <label className="grid gap-1">
          Memory (GiB)
          <Input
            name="memory"
            className="w-28"
            required
            type="number"
            min={0.25}
            step={0.25}
            max={1024}
            defaultValue={2}
          />
        </label>
        <label className="grid gap-1">
          GPU
          <Input name="gpu" className="w-20" required type="number" min={0} max={16} defaultValue={0} />
        </label>
        <Button>Simulate</Button>
      </form>
      <QueryFeedback query={query} />
      {query.data && (
        <>
          <p role="status">
            {cpuLabel(plan.cpu / 1000)} · {memoryLabel(plan.memory * 2 ** 20)} · {plan.gpu} GPU
            {" · "}
            <strong>
              {eligible} eligible {eligible === 1 ? "node" : "nodes"}
            </strong>
          </p>
          {!query.data.nodes.length && <EmptyState message="No nodes reported." />}
          {query.data.nodes.map((n) => (
            <div
              key={n.name}
              className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 tabular-nums"
            >
              <strong className="break-all">{n.name}</strong>
              <span>
                {n.cpu === null ? "CPU unknown" : cpuLabel(n.cpu)} ·{" "}
                {n.memory === null ? "Memory unknown" : memoryLabel(n.memory)} · {n.gpu ?? "?"}/{n.total_gpu} GPU
                free
              </span>
              <span
                className={
                  n.fits === false ? "text-warning" : n.fits ? "font-medium text-success" : "text-muted-foreground"
                }
              >
                {n.fits === null
                  ? "Unknown"
                  : n.fits
                    ? "Fits up to " + copies(n)
                    : "Blocked · " + n.reasons.join(", ")}
              </span>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Estimate from unreserved compute per node. Project quotas, pod limits and volume placement can further
            restrict scheduling.
          </p>
        </>
      )}
    </section>
  )
}
