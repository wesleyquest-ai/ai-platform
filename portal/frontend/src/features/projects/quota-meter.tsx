import { QuotaMeter, ResourceLabel, usageTone } from "@/components/common/resource-meter"
import { amount, quotaValues, type QuotaEntry } from "@/lib/quota"

const labels = [
  ["cpu", "CPU"],
  ["memory", "Memory"],
  ["storage", "Storage"],
  ["pods", "Pods"],
  ["persistentvolumeclaims", "Volume claims"],
  ["nvidia.com/gpu", "GPU"],
] as const

export function QuotaSummary({ entries, title }: { entries: QuotaEntry[]; title: string }) {
  return (
    <div className="@container/quota grid gap-3">
      <div className="grid gap-4 @lg/quota:grid-cols-2">
        {labels.map(([key, label]) => {
          const entry =
            entries.find((e) => e.resource === "requests." + key) ?? entries.find((e) => e.resource === key)
          if (!entry && !["cpu", "memory", "storage"].includes(key)) return null
          const { used, hard, remaining } = entry
            ? quotaValues(entry)
            : { used: null, hard: null, remaining: null }
          const tone =
            remaining === 0 ? "text-destructive" : usageTone(used != null && hard ? (used / hard) * 100 : null)
          return (
            <div key={key} className="min-w-0 space-y-1 text-sm tabular-nums">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <ResourceLabel resource={key}>{label}</ResourceLabel>
                <span className={"text-xs font-medium " + (tone ?? "text-muted-foreground")}>
                  {remaining === null
                    ? entry
                      ? "Usage unavailable"
                      : "No quota reported"
                    : remaining === 0
                      ? "Quota reached"
                      : amount(key, remaining) + " available"}
                </span>
              </div>
              <QuotaMeter label={title + " " + label + " allocated"} resource={key} used={used} hard={hard} />
              {entry && (
                <p className="text-xs text-muted-foreground">
                  {amount(key, used)} / {amount(key, hard)}
                </p>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
