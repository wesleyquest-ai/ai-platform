import { percentage, usagePercent } from "@/lib/format-compute"

const colors: Record<string, string> = {
  cpu: "var(--resource-cpu)",
  memory: "var(--resource-memory)",
  storage: "var(--resource-storage)",
  pods: "var(--resource-pods)",
  gpu: "var(--resource-gpu)",
}

export function resourceColor(resource: string) {
  const key = resource.replace(/^(requests|limits)\./, "")
  if (key === "cpu_cores" || key === "cpuMillis") return colors.cpu
  if (key === "memory_bytes" || key === "memoryMiB") return colors.memory
  if (key === "persistentvolumeclaims" || key.endsWith(".storage")) return colors.storage
  if (key === "nvidia.com/gpu") return colors.gpu
  return colors[key] ?? "var(--muted-foreground)"
}

export function ResourceLabel({ resource, children }: { resource: string; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-medium">
      <span
        aria-hidden
        className="size-2 shrink-0 rounded-full"
        style={{ backgroundColor: resourceColor(resource) }}
      />
      {children}
    </span>
  )
}

export function usageTone(percent: number | null) {
  if (percent == null || percent < 85) return undefined
  return percent >= 100 ? "text-destructive" : "text-warning"
}

export function ResourceBar({
  resource,
  percent,
  label,
  text,
}: {
  resource: string
  percent: number
  label: string
  text?: string
}) {
  return (
    <progress
      className="capacity-progress min-w-0 flex-1"
      aria-label={label}
      style={{ color: resourceColor(resource) }}
      max={100}
      value={Math.min(percent, 100)}
      aria-valuetext={text ?? percentage(percent)}
    />
  )
}

export function QuotaMeter({
  label,
  resource,
  used,
  hard,
}: {
  label: string
  resource: string
  used: number | null
  hard: number | null
}) {
  const percent = usagePercent(used, hard)
  if (percent === null) return null
  return (
    <div className="flex items-center gap-3 text-xs font-medium tabular-nums">
      <ResourceBar label={label} resource={resource} percent={percent} />
      <span className={usageTone(percent)}>{percentage(percent)}</span>
    </div>
  )
}
