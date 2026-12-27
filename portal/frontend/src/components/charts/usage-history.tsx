import { QueryFeedback } from "@/components/common/feedback"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { UsageCharts, type UsagePoint } from "@/components/charts/usage-charts"
import { useState } from "react"
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { apiQuery } from "@/lib/api"

function StorageHistory({ range }: { range: string }) {
  const query = useDashboardQuery({
    ...apiQuery<Record<string, number | null>>("/infrastructure/storage/history?window=" + range),
    retry: false,
    refetchInterval: 300000,
  })
  if (!query.data) return <QueryFeedback query={query} />
  const points = Object.entries(query.data).map(([time, storage]) => ({
    time: Number(time),
    cpu: null,
    memory: null,
    storage,
  }))
  return (
    <>
      <QueryFeedback query={query} />
      {points.some((p) => p.storage != null) ? (
        <UsageCharts storage points={points} range={range} />
      ) : (
        <p className="text-sm text-muted-foreground">No NFS samples. Check the NFS usage collector.</p>
      )}
    </>
  )
}

export function UsageHistory({
  id,
  production = false,
  storage = false,
}: {
  id?: string
  production?: boolean
  storage?: boolean
}) {
  const [range, setRange] = useState("1h")
  const endpoint = id ? `/projects/${id}` : "/overview"
  const query = useDashboardQuery({
    ...apiQuery<UsagePoint[]>(`${endpoint}/history?window=${range}${production ? "&environment=prod" : ""}`),
    queryKey: id
      ? [production ? "production" : "development", id, "history", range]
      : ["cluster-history", range],
    refetchInterval: range === "1h" ? 60000 : 300000,
  })
  return (
    <Card className="min-w-0 gap-4 p-5 shadow-none">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3 px-0">
        <div>
          <CardTitle>
            <h2>
              {id ? (production ? "Production" : "Development") + " usage history" : "Cluster usage history"}
            </h2>
          </CardTitle>
          <CardDescription>
            {!id && "All nodes · Kubernetes containers · "}Gaps indicate missing samples
          </CardDescription>
        </div>
        <div className="flex rounded-lg border p-0.5">
          {["1h", "6h", "24h", "7d"].map((w) => (
            <Button
              key={w}
              size="sm"
              aria-pressed={range === w}
              variant={range === w ? "secondary" : "ghost"}
              onClick={() => setRange(w)}
            >
              {w}
            </Button>
          ))}
        </div>
      </CardHeader>
      <QueryFeedback query={query} />
      {query.data && (
        <>
          {query.data.some((p) => p.cpu == null || p.memory == null) && (
            <p role="status" className="rounded-md bg-muted px-3 py-2 text-xs">
              Missing measurements are left blank. Workload inactivity, collection gaps or retention limits
              can reduce coverage.
            </p>
          )}
          <UsageCharts points={query.data} range={range} />
        </>
      )}
      {storage && <StorageHistory range={range} />}
    </Card>
  )
}
