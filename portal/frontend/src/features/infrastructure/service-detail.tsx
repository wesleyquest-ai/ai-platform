import { PortalRollout } from "./portal-rollout"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { RelativeTime } from "@/components/common/refresh"
import { QueryFeedback } from "@/components/common/feedback"
import { ExternalLink } from "lucide-react"
import { UsageCharts } from "@/components/charts/usage-charts"
import { StatusBadge } from "@/components/common/status-badge"
import type { NamespaceMetrics } from "./api"
import { useServiceHistory } from "./platform"
import { metrics } from "./utilization"

export function ServiceDetail({ row, dashboard }: { row: NamespaceMetrics; dashboard?: string | null }) {
  const history = useServiceHistory()
  const gitops = useDashboardQuery({
    ...apiQuery<
      Record<
        string,
        {
          name: string
          sync: string
          health: string
          revision?: string
          verification?: string
          started?: string
          checked?: string
          deployed?: string
          operation?: string
        }[]
      >
    >("/infrastructure/services/gitops"),
    staleTime: 30000,
    retry: false,
  })
  const apps = gitops.data?.[row.namespace]
  const rolling =
    !gitops.isError &&
    apps?.find(
      (a) =>
        a.operation === "Running" ||
        (a.health === "Progressing" && a.operation !== "Failed" && a.operation !== "Error"),
    )
  const delayed =
    !!rolling && !!rolling.started && gitops.dataUpdatedAt - Date.parse(rolling.started) >= 15 * 60 * 1000
  const points = history.data?.namespaces[row.namespace]?.map((p) => ({
    time: p.timestamp,
    cpu: p.cpu_cores,
    memory: p.memory_bytes,
  }))
  const link = dashboard ? new URL(dashboard) : null
  link?.searchParams.set("var-namespace", row.namespace)
  return (
    <div className="space-y-4 border-t pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Usage · Last hour</h3>
        {link && (
          <a
            className="focus-ring inline-flex items-center gap-1 underline underline-offset-4"
            href={link.href}
            target="_blank"
            rel="noreferrer"
          >
            Open in Grafana <ExternalLink size={14} />
          </a>
        )}
      </div>
      <QueryFeedback query={history} />
      {history.data && (points ? <UsageCharts range="1h" points={points} /> : <p>History unavailable</p>)}
      <div className="flex flex-wrap gap-x-5 gap-y-1 border-t pt-3">
        <strong>Limits</strong>
        {metrics.map(({ key, title, format }) => {
          const value = row.limits?.[key]
          return (
            <span key={key}>
              {title} · {value == null ? "—" : format(value)}
            </span>
          )
        })}
      </div>
      {(row.service === "portal" ||
        row.namespace === "portal" ||
        row.pods?.some((p) => /^portal-(frontend|backend)-/.test(p.name))) && (
        <PortalRollout row={row} syncing={!!rolling} delayed={delayed} />
      )}
      <section className="space-y-2">
        <h3 className="font-medium">GitOps</h3>
        {gitops.isError ? (
          <p className="text-xs text-muted-foreground">GitOps status unavailable.</p>
        ) : gitops.isPending ? (
          "Loading…"
        ) : !apps?.length ? (
          <p className="text-xs text-muted-foreground">No matching application.</p>
        ) : (
          apps.map((a) => (
            <div key={a.name} className="flex flex-wrap items-center gap-3 rounded-md border bg-card p-3">
              <span className="mr-auto break-all">{a.name}</span>
              <StatusBadge status={a.sync} />
              <StatusBadge status={a.health} />
              {a.revision && (
                <code title={a.revision} className="text-xs">
                  {a.revision.slice(0, 12)}
                </code>
              )}
              {a.operation && ["Running", "Error", "Failed"].includes(a.operation) && (
                <StatusBadge status={a.operation} />
              )}
              {a.verification && (
                <span className="inline-flex items-center gap-1 text-xs">
                  Post-sync check <StatusBadge status={a.verification} />
                </span>
              )}
              {a.deployed && <RelativeTime prefix="Last sync " time={Date.parse(a.deployed)} />}
              {a.checked && <RelativeTime prefix="Checked " time={Date.parse(a.checked)} />}
            </div>
          ))
        )}
      </section>
      <section className="space-y-2">
        <h3 className="font-medium">Active pods</h3>
        {row.pods?.length ? (
          <ul className="max-h-64 divide-y overflow-auto rounded-md border bg-card">
            {row.pods.map((pod) => (
              <li key={pod.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="grid min-w-0 gap-1 [overflow-wrap:anywhere]">
                  {pod.name}
                  {pod.images?.map((image) => (
                    <code className="text-xs text-muted-foreground" title={image} key={image}>
                      {image.replace(/([a-f0-9]{12})[a-f0-9]{28,52}$/, "$1…")}
                    </code>
                  ))}
                </div>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  {pod.restarts != null && (
                    <span className={pod.restarts ? "text-warning" : ""}>{pod.restarts} restarts</span>
                  )}
                  {pod.phase}
                  <StatusBadge status={pod.ready == null ? "Unknown" : pod.ready ? "Ready" : "Not Ready"} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">{row.pods ? "No active pods." : "Pod metrics unavailable."}</p>
        )}
      </section>
    </div>
  )
}
