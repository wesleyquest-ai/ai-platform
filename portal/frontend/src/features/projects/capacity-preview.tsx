import { ResourceBar } from "@/components/common/resource-meter"
import { ArrowRight } from "lucide-react"
import type { Definition } from "./management-api"
import type { Budget } from "../infrastructure/pool"

export function CapacityPreview({
  rows,
  draft,
  previous,
}: {
  rows: Budget
  draft: Definition["development"] | null
  previous?: Definition["development"]
}) {
  return (
    <section className="space-y-3 rounded-lg border bg-muted/20 p-4">
      <h3 className="font-medium">Allocation preview · Assigned requests</h3>
      <div className="grid gap-4 @2xl/main:grid-cols-2">
        {rows.map((r) => {
          const before = r.assigned + (previous?.[r.request] ?? 0)
          const after = draft ? r.assigned + draft[r.request] : null
          const limits = draft ? r.limits + draft[r.limit] : null
          return (
            <div key={r.field} className="min-w-0 space-y-2 tabular-nums">
              <p className="font-medium">{r.label}</p>
              <p>
                {r.format(before)} <ArrowRight aria-hidden className="inline size-4" />{" "}
                <span className="sr-only">to </span>
                <strong>{after === null ? "—" : r.format(after)}</strong> / {r.format(Math.max(0, r.pool))}
              </p>
              {r.pool > 0 && after !== null && (
                <ResourceBar
                  resource={r.field}
                  label={r.label + " projected request quotas"}
                  percent={(after / r.pool) * 100}
                  text={r.format(after) + " of " + r.format(r.pool)}
                />
              )}
              {after !== null && (
                <p className="text-xs text-muted-foreground">
                  {after > r.pool ? "Over budget by " : "Remaining after save · "}
                  {r.format(Math.abs(r.pool - after))}
                </p>
              )}
              {limits !== null && limits > r.pool && after !== null && after <= r.pool && (
                <p role="status" className="text-xs text-warning">
                  Combined {r.label} limits ({r.format(limits)}) exceed the pool. Saving is allowed.
                </p>
              )}
            </div>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Current and projected totals compared with the project pool. Quotas do not reserve capacity.
      </p>
    </section>
  )
}
