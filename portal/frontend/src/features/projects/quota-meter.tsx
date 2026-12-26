import { QuotaMeter } from "@/components/common/resource-meter"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"

const scales: Record<string, number> = {
  n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9, T: 1e12, P: 1e15, E: 1e18,
  Ki: 1024, Mi: 1024 ** 2, Gi: 1024 ** 3, Ti: 1024 ** 4, Pi: 1024 ** 5, Ei: 1024 ** 6,
}

export function quantity(raw?: string | null) {
  const match = raw?.match(/^(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)([a-zA-Z]*)$/)
  if (!match) return null
  const value = Number(match[1]) * (match[2] ? scales[match[2]] : 1)
  return Number.isFinite(value) ? value : null
}

export function quotaLabel(key:string, value:number|null) {
  if(value==null) return "—"
  if(key.endsWith("cpu")) return cpuLabel(value)
  if(key.endsWith("storage") && value>=2**40) return Number((value/2**40).toFixed(2))+" TiB"
  if(key.endsWith("memory") || key.endsWith("storage")) return memoryLabel(value)
  return String(value)
}

export function QuotaSummary({ entries, title }: {
  entries: { resource: string; used: string | null; hard: string }[]
  title: string
}) {
  const labels = [["cpu", "CPU"], ["memory", "Memory"], ["storage", "Storage"], ["pods", "Pods"], ["nvidia.com/gpu", "GPU"]]
  return <div className="grid gap-4 sm:grid-cols-2">
    {labels.map(([key, label]) => {
      const entry = entries.find(e => e.resource === "requests." + key) ?? entries.find(e => e.resource === key)
      const used = quantity(entry?.used), hard = quantity(entry?.hard)
      if (!entry && (key === "pods" || key === "nvidia.com/gpu")) return null
      return <div key={key} className="space-y-1 text-sm tabular-nums">
        <div className="flex flex-wrap justify-between gap-x-2">
          <strong className="font-medium">{label}</strong>
          <span>{entry ? quotaLabel(key, used) + " / " + quotaLabel(key, hard) : "No quota reported"}</span>
        </div>
        <QuotaMeter label={title + " " + label + " allocated"} resource={key} used={used} hard={hard} />
        {used != null && hard != null && <p className="text-xs text-muted-foreground">
          {quotaLabel(key, Math.max(0, hard - used))} available
        </p>}
      </div>
    })}
  </div>
}
