import { percentage, usagePercent } from "@/lib/format-compute"
import type { ComputeResources, UsageGroup } from "./api"
import { usageGroups } from "./usage-groups"
import { metrics } from "./utilization"

export function Distribution({
  groups,
  total,
  selected,
  onSelect,
}: {
  selected: string
  onSelect: (value: string) => void
  groups: UsageGroup[]
  total: ComputeResources
}) {
  return (
    <section
      aria-label="Resource distribution"
      className="grid min-w-0 grid-cols-2 gap-2 @3xl/main:grid-cols-4"
    >
      {groups.map(({ name, usage }) => (
        <button
          type="button"
          key={name}
          aria-pressed={selected === name}
          onClick={() => onSelect(selected === name ? "all" : name)}
          className="focus-ring rounded-lg border bg-card px-3 py-2 text-left hover:bg-muted/40 aria-pressed:border-primary aria-pressed:bg-accent"
        >
          <span className="flex items-center gap-2 text-sm font-medium">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-sm"
              style={{ backgroundColor: usageGroups[name].backgroundColor }}
            />
            {usageGroups[name].label}
          </span>
          <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
            {metrics.map(({ title, key }) => {
              const pct = usagePercent(usage[key], total[key])
              return (
                <span key={key}>
                  {title}{" "}
                  <strong className="font-medium text-foreground">
                    {pct === null ? "—" : percentage(pct)}
                  </strong>
                </span>
              )
            })}
          </span>
        </button>
      ))}
      {selected !== "all" && (
        <button
          type="button"
          className="focus-ring col-span-full justify-self-start rounded text-sm text-primary hover:underline"
          onClick={() => onSelect("all")}
        >
          Show all groups
        </button>
      )}
    </section>
  )
}
