import { apiQuery } from "@/lib/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import type { NamespaceMetrics } from "./api"

type Counts = { desired?: number; ready?: number; updated?: number }
type Status = {
  desired: { namespace: string; revision: string; images: Record<string, string> } | null
  schema: { latest: string; missing: number } | null
  replicas: Record<string, Counts>
}
function tag(image: string) {
  return image.split("@")[0].split(":").pop()?.slice(0, 10)
}
export function PortalRollout({
  row,
  syncing,
  delayed,
}: {
  row: NamespaceMetrics
  syncing: boolean
  delayed: boolean
}) {
  const status = useDashboardQuery({
    ...apiQuery<Status>("/infrastructure/services/portal"),
    retry: false,
    staleTime: 30000,
  })
  const data = status.data
  if (!data || status.error)
    return (
      <p className="text-xs text-muted-foreground">
        {status.isPending ? "Checking versions…" : "Version check unavailable"}
      </p>
    )
  const { desired, schema } = data
  return (
    <section className="space-y-2 rounded-lg border p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>Portal rollout</strong>
        <span className={schema?.missing ? "text-warning" : ""}>
          {!schema
            ? "Database status unavailable"
            : schema.missing
              ? schema.missing + (schema.missing === 1 ? " migration missing" : " migrations missing")
              : "DB migrations through " + schema.latest}
        </span>
      </div>
      {!desired || desired.namespace !== row.namespace || !Object.keys(desired.images).length ? (
        <p>GitOps target unavailable</p>
      ) : (
        Object.entries(desired.images).map(([name, image]) => {
          const matches = (img: string) => img.split("@")[0].split("/").pop()?.split(":")[0] === name
          const pods = row.pods?.filter((p) => p.name.startsWith(name + "-")) ?? []
          const running = pods.filter((p) => p.phase === "Running")
          const found = running.flatMap((p) => p.images?.filter(matches) ?? [])
          const counts = data.replicas[name]
          const current =
            found.length > 0 &&
            found.length === running.length &&
            found.every((img) => img.split("@")[0] === image)
          const complete =
            counts?.desired != null &&
            counts.desired > 0 &&
            counts.desired === counts.ready &&
            counts.updated === counts.desired &&
            counts.ready === running.length &&
            pods.length === running.length &&
            running.every((p) => p.ready === true)
          const progress = delayed ? "Rollout over 15 min" : "Rolling out"
          const label =
            !found.length || running.some((p) => !p.images?.some(matches))
              ? "Unknown"
              : !current
                ? syncing
                  ? progress
                  : "Version differs"
                : complete
                  ? "Ready"
                  : !counts || counts.ready == null || counts.updated == null || counts.desired == null
                    ? "Readiness unknown"
                    : progress
          return (
            <div key={name} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t pt-2">
              <strong className="mr-auto capitalize">{name.replace("portal-", "")}</strong>
              <span>
                Target <code title={image}>{tag(image)}</code>
              </span>
              <span>
                Running <code title={found.join("\n")}>{[...new Set(found.map(tag))].join(", ") || "—"}</code>
              </span>
              <span>
                {counts?.ready ?? "?"} / {counts?.desired ?? "?"} ready
              </span>
              <span className={label === "Ready" ? "text-success" : "text-warning"}>{label}</span>
            </div>
          )
        })
      )}
    </section>
  )
}
