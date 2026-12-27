import { useUrlFilter } from "@/hooks/use-url-filter"
import { Link } from "react-router"
import { Choice } from "@/components/common/filters"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { apiQuery } from "@/lib/api"
import { useDashboardQuery, storageRefreshMs } from "@/lib/dashboard-query"
import { SummaryCards } from "@/components/common/summary-cards"
import { panel, row } from "../management/common"

type RecordRow = {
  project: string
  total: number
  succeeded: number
  failed: number
  unconfirmed?: number
  deployments: number
  workspaces: number
}
export function Statistics() {
  const [period, setDays] = useUrlFilter("period", "30")
  const days = ["7", "30", "90"].includes(period) ? period : "30"
  const query = useDashboardQuery({
    ...apiQuery<{ items: RecordRow[] }>("/admin/report?days=" + days),
    refetchInterval: storageRefreshMs,
  })
  const items = query.data?.items ?? []
  const sum = (key: "total" | "failed" | "succeeded" | "unconfirmed") =>
    items.reduce((n, item) => n + (item[key] ?? 0), 0)
  return (
    <div className="grid gap-4">
      {query.data && (
        <SummaryCards
          items={[
            ["Operations", sum("total")],
            ["Succeeded", sum("succeeded")],
            ["Failed", sum("failed"), sum("failed") > 0],
            ["Unconfirmed", sum("unconfirmed")],
          ]}
        />
      )}
      <section className={panel}>
        <div className={row}>
          <h2 className="mr-auto font-semibold">Operations started</h2>
          <Choice
            label="Report period"
            value={days}
            options={["7", "30", "90"].map((d) => [d, d + " days"])}
            onChange={setDays}
          />
        </div>
        <QueryFeedback query={query} />
        {query.data?.items.length === 0 && <EmptyState message="No operations in this period." />}
        {query.data?.items.map((i) => (
          <div
            key={i.project}
            className="grid gap-2 border-t pt-3 tabular-nums @4xl/main:grid-cols-[1.5fr_1.6fr_1.25fr_0.65fr_auto] @4xl/main:items-center"
          >
            <strong className="mr-auto">
              {i.project || "Platform"} · {i.total}
            </strong>
            <span>
              Deployments {i.deployments} · Workspace actions {i.workspaces}
            </span>
            <span>
              {i.succeeded} succeeded · {i.total - i.succeeded - i.failed - (i.unconfirmed ?? 0)} running
              {i.unconfirmed ? " · " + i.unconfirmed + " unconfirmed" : ""}
            </span>
            <span className={i.failed ? "font-medium text-destructive" : "text-muted-foreground"}>
              {i.failed} failed
            </span>
            <Link
              className="underline"
              to={
                "/activity?" +
                (i.project ? "project=" + i.project : "resource=registry") +
                "&hours=" +
                Number(days) * 24
              }
            >
              Activity
            </Link>
          </div>
        ))}
      </section>
    </div>
  )
}
