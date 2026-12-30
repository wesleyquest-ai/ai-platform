import { QuotaMeter } from "@/components/common/resource-meter"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { QueryFeedback } from "@/components/common/feedback"
import { Card, CardTitle } from "@/components/ui/card"
import { Link } from "react-router"
import { optionsQuery } from "../projects/management-api"
import type { InfrastructureSnapshot } from "./api"
import { budget, poolQuery } from "./pool"

export function ResourcePool({ data }: { data: InfrastructureSnapshot }) {
  const catalog = useDashboardQuery(optionsQuery)
  const options = catalog.data
  const query = useDashboardQuery(poolQuery)
  if (!query.data || !options)
    return (
      <Card className="min-w-0 gap-3 p-5 shadow-none">
        <CardTitle>Project quotas</CardTitle>
        <QueryFeedback query={!options ? catalog : query} />
      </Card>
    )
  const rows = budget(data, query.data, Object.values({ ...options.holds, ...options.projects }))
  return (
    <>
      <QueryFeedback query={catalog} />
      <QueryFeedback query={query} />
      <Card className="min-w-0 gap-4 p-5 shadow-none">
        <div className="flex items-center justify-between gap-2">
          <CardTitle>Project quotas</CardTitle>
          <Link className="text-sm text-primary hover:underline" to="/infrastructure/namespaces?view=quotas">
            By environment
          </Link>
        </div>
        <p className="text-xs text-muted-foreground">Assigned requests / project budget</p>
        {options.holds && !!Object.keys(options.holds).length && (
          <p className="text-sm">Pending cleanup · {Object.keys(options.holds).join(", ")}</p>
        )}
        {!rows ? (
          <p>Check node readiness, scheduling metrics and allocatable capacity.</p>
        ) : (
          <div className="grid gap-4">
            {rows.map((r) => (
              <section key={r.field} className="space-y-3 border-t pt-4 text-sm tabular-nums">
                <div className="flex flex-wrap justify-between gap-2">
                  <h3 className="font-medium">{r.label}</h3>
                  <strong>
                    {r.format(r.assigned)} / {r.format(Math.max(0, r.pool))}
                  </strong>
                </div>
                <QuotaMeter
                  resource={r.field}
                  label={r.label + " project quota"}
                  used={r.assigned}
                  hard={r.pool}
                />
                <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
                  <span>{r.maximum(Math.max(0, r.available))} unassigned</span>
                  {r.capacity !== r.pool && <span>Platform reserve · {r.format(r.capacity - r.pool)}</span>}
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
