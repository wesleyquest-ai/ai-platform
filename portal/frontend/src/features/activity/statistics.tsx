import { useEffect } from "react"
import { useUrlFilter } from "@/hooks/use-url-filter"
import { Link } from "react-router"
import { Choice } from "@/components/common/filters"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { apiQuery } from "@/lib/api"
import { useDashboardQuery, storageRefreshMs } from "@/lib/dashboard-query"

import { panel, row } from "@/components/common/management-layout"

import { DailyTrend, type Bucket } from "./daily-trend"

type RecordRow = {
  project: string
  total: number
  succeeded: number
  failed: number
  unconfirmed?: number
  deployments: number
  workspaces: number
}
export function Statistics({ onUpdated }: { onUpdated: (time: number) => void }) {
  const [period, setDays] = useUrlFilter("period", "30")
  const days = ["7", "30", "90"].includes(period) ? period : "30"
  const query = useDashboardQuery({
    ...apiQuery<{ items: RecordRow[]; trend?: number[]; series?: Bucket[]; as_of?: string }>(
      "/admin/report?days=" + days,
    ),
    refetchInterval: storageRefreshMs,
  })
  useEffect(() => onUpdated(query.dataUpdatedAt), [onUpdated, query.dataUpdatedAt])
  const items = [...(query.data?.items ?? [])].sort((a, b) => b.failed - a.failed || b.total - a.total)
  const sum = (key: "total" | "failed" | "succeeded" | "unconfirmed") =>
    items.reduce((n, item) => n + (item[key] ?? 0), 0)
  const trend = query.data?.trend ?? []
  const peak = Math.max(...trend, 1)
  const finished = sum("succeeded") + sum("failed")
  const counts = [
    ["Operations", sum("total")],
    ["Running", sum("total") - finished - sum("unconfirmed")],
    ["Succeeded", sum("succeeded")],
    ["Failed", sum("failed")],
    ["Unconfirmed", sum("unconfirmed")],
  ] as const
  return (
    <div className="grid gap-4">
      {query.data && (
        <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-5">
          {counts.map(([label, value]) => (
            <Link
              key={label}
              className="rounded-xl border bg-card p-3 hover:bg-muted"
              to={"/activity?hours=" + Number(days) * 24 + (label === "Operations" ? "" : "&status=" + label)}
            >
              <span className="text-sm text-muted-foreground">{label}</span>
              <strong
                className={
                  "block text-xl tabular-nums " + (label === "Failed" && value ? "text-destructive" : "")
                }
              >
                {value}
              </strong>
            </Link>
          ))}
        </div>
      )}
      <section className={panel + " min-w-0"}>
        <div className={row}>
          <h2 className="mr-auto font-semibold">Operations started</h2>
          <Choice
            label="Report period"
            value={days}
            options={["7", "30", "90"].map((d) => [d, d + " days"])}
            onChange={setDays}
          />
        </div>
        {!!trend.length && !!sum("total") && (
          <figure>
            <figcaption className="text-xs text-muted-foreground">
              Daily operations · Oldest to newest
              {finished > 0 &&
                " · " +
                  Math.round((sum("succeeded") * 100) / finished) +
                  "% success among completed operations"}
            </figcaption>
            {query.data?.series && query.data.as_of && (
              <DailyTrend series={query.data.series} end={query.data.as_of} peak={peak} />
            )}
          </figure>
        )}
        <QueryFeedback query={query} />
        {query.data?.items.length === 0 && <EmptyState message="No operations in this period." />}
        {items.map((i) => (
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
              {i.failed ? (
                <Link
                  className="underline"
                  aria-label={"Failed operations for " + (i.project || "Platform")}
                  to={
                    "/activity?" +
                    new URLSearchParams({
                      ...(i.project ? { project: i.project } : { resource: "registry" }),
                      hours: String(Number(days) * 24),
                      status: "Failed",
                    })
                  }
                >
                  {i.failed} failed
                </Link>
              ) : (
                "0 failed"
              )}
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
