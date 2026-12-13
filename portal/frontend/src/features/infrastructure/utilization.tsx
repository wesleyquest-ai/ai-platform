import { Cpu, MemoryStick } from "lucide-react"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import type { ComputeResources } from "./api"

export const metrics = [
  { key: "cpu_cores", title: "CPU", icon: Cpu, format: cpuLabel },
  { key: "memory_bytes", title: "Memory", icon: MemoryStick, format: memoryLabel },
] as const

export function percentage(value: number) {
  return value > 0 && value < 0.1 ? "<0.1%" : `${Number(value.toFixed(1))}%`
}

export function Utilization({ metric, usage, limit, large = false }: {
  metric: typeof metrics[number]; usage: ComputeResources; limit: ComputeResources; large?: boolean
}) {
  const { key, title, icon: Icon, format } = metric
  const used = usage[key]
  const total = limit[key]
  const percent = used !== null && total !== null && total > 0 ? used / total * 100 : null
  return <div className="space-y-2.5 tabular-nums">
    <div className="flex items-center justify-between gap-2">
      <span className="flex items-center gap-2 text-sm font-medium"><Icon className="size-4 text-muted-foreground" />{title}</span>
      <strong className={large ? "text-3xl font-semibold tracking-tight" : "text-lg font-semibold"}>
        {percent === null ? "—" : percentage(percent)}
      </strong>
    </div>
    {percent !== null && <progress aria-label={title} aria-valuetext={percentage(percent)}
      className="capacity-progress" style={{ color: key === "cpu_cores" ? "var(--chart-cpu)" : "var(--chart-memory)" }}
      max={100} value={Math.min(percent, 100)} />}
    <div className="text-sm text-muted-foreground">
      <strong className="font-medium text-foreground">{used === null ? "No data" : format(used)}</strong>
      {" / "}{total === null ? "No data" : format(total)}
    </div>
  </div>
}
