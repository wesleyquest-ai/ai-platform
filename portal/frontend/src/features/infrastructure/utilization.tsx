import { ResourceBar, resourceColor, usageTone } from "@/components/common/resource-meter"
import { UsageRing } from "@/components/charts/usage-ring"
import type { ComputeResources } from "./api"
import { Cpu, MemoryStick } from "lucide-react"
import { cpuLabel, memoryLabel, percentage } from "@/lib/format-compute"

export const metrics = [
  { key: "cpu_cores", title: "CPU", icon: Cpu, format: cpuLabel },
  { key: "memory_bytes", title: "Memory", icon: MemoryStick, format: memoryLabel },
] as const

export function UsageShare({
  usage,
  total,
  metric,
  name,
}: {
  usage: ComputeResources
  total: ComputeResources
  metric: (typeof metrics)[number]
  name: string
}) {
  const { key, title, format } = metric
  const value = usage[key]
  const base = total[key]
  const share = value !== null && base !== null && base > 0 ? (value / base) * 100 : null
  return (
    <span className="grid min-w-0 gap-2 text-sm tabular-nums">
      <span className="flex flex-wrap items-baseline justify-between gap-1">
        <span>
          <span className="text-muted-foreground @2xl/main:hidden">{title} · </span>
          {value === null ? "—" : format(value)}
        </span>
        {share !== null && <span className="text-xs text-muted-foreground">{percentage(share)}</span>}
      </span>
      {share !== null && <ResourceBar resource={key} percent={share} label={name + " " + title + " share"} />}
    </span>
  )
}

export function Utilization({
  metric,
  usage,
  limit,
  large = false,
  compact = false,
  label,
}: {
  metric: (typeof metrics)[number]
  usage: ComputeResources
  limit: ComputeResources
  large?: boolean
  compact?: boolean
  label?: string
}) {
  const { key, title, icon: Icon, format } = metric
  const used = usage[key]
  const total = limit[key]
  const percent = used !== null && total !== null && total > 0 ? (used / total) * 100 : null
  if (compact)
    return (
      <div className="space-y-2 text-sm tabular-nums">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-muted-foreground">{label}</span>
          <span className="inline-flex items-baseline gap-2">
            {used == null ? "—" : format(used)}
            {percent != null && <strong className={usageTone(percent)}>{percentage(percent)}</strong>}
          </span>
        </div>
        {percent != null && <ResourceBar resource={key} percent={percent} label={title + " " + label} />}
      </div>
    )
  if (large)
    return (
      <div className="flex flex-wrap items-center gap-3 tabular-nums">
        <UsageRing percent={percent} color={resourceColor(key)} />
        <div className="min-w-28 flex-1 space-y-1">
          <div className="text-sm font-medium">{label ?? title}</div>
          <strong className="text-lg font-semibold">{used === null ? "—" : format(used)}</strong>
          <div className="text-xs text-muted-foreground">of {total === null ? "—" : format(total)}</div>
        </div>
      </div>
    )
  return (
    <div className="space-y-2.5 tabular-nums">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Icon className="size-4 text-muted-foreground" />
          {label ?? title}
        </span>
        <strong className="text-lg font-semibold">
          <span className={usageTone(percent)}>{percent === null ? "—" : percentage(percent)}</span>
        </strong>
      </div>
      {percent !== null && (
        <ResourceBar resource={key} label={title + " " + (label ?? "usage")} percent={percent} />
      )}
      <div className="text-sm text-muted-foreground">
        <strong className="font-medium text-foreground">{used === null ? "—" : format(used)}</strong>
        {" / "}
        {total === null ? "—" : format(total)}
      </div>
    </div>
  )
}
