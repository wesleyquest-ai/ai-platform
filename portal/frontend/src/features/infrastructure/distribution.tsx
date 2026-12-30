import { Card, CardTitle } from "@/components/ui/card"
import type { ComputeResources, UsageGroup } from "./api"
import { usageGroups } from "./usage-groups"
import { metrics, UsageShare } from "./utilization"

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
    <Card className="min-w-0 gap-3 overflow-hidden py-3 shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5">
        <CardTitle>
          <h2>Resource distribution</h2>
        </CardTitle>
        {selected !== "all" && (
          <button
            type="button"
            className="focus-ring rounded text-sm text-primary hover:underline"
            onClick={() => onSelect("all")}
          >
            Show all groups
          </button>
        )}
      </div>
      <div className="hidden grid-cols-3 gap-8 px-5 text-xs text-muted-foreground @2xl/main:grid">
        <span>Group</span>
        <span>CPU</span>
        <span>Memory</span>
      </div>
      <div className="divide-y border-t">
        {groups.map(({ name, usage }) => (
          <button
            type="button"
            aria-pressed={name === selected}
            key={name}
            onClick={() => onSelect(name === selected ? "all" : name)}
            className="focus-ring grid w-full text-left aria-pressed:bg-accent grid-cols-2 items-center gap-2 px-5 py-2 hover:bg-muted/40 @2xl/main:grid-cols-3 @2xl/main:gap-8"
          >
            <span className="col-span-2 flex items-center gap-2 text-sm font-medium @2xl/main:col-span-1">
              <span
                aria-hidden
                className="size-3 shrink-0 rounded-sm"
                style={{ backgroundColor: usageGroups[name].backgroundColor }}
              />
              {usageGroups[name].label}
            </span>
            {metrics.map((metric) => (
              <UsageShare
                key={metric.key}
                metric={metric}
                name={usageGroups[name].label}
                usage={usage}
                total={total}
              />
            ))}
          </button>
        ))}
      </div>
    </Card>
  )
}
