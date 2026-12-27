import { ArrowRight } from "lucide-react"
import { Link } from "react-router"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { projectUsageQuery } from "./api"
import { apiQuery } from "@/lib/api"
import { Card, CardTitle, CardDescription } from "@/components/ui/card"
import { StatusBadge } from "@/components/common/status-badge"

import type { KubernetesProjectDetail } from "./api"
import { QuotaSummary } from "./quota-meter"

type Environment =
  | { configured: false }
  | {
      configured: true
      namespace: string
      state: string
      status: KubernetesProjectDetail["status"]
      quotas?: KubernetesProjectDetail["quotas"]
      pods?: KubernetesProjectDetail["pods"]
    }
export const productionQuery = (id: string) => apiQuery<Environment>("/projects/" + id + "/production")

export function EnvironmentCard({
  id,
  production = false,
  data,
  admin,
}: {
  id: string
  production?: boolean
  admin: boolean
  data:
    | (Pick<KubernetesProjectDetail, "namespace"> & {
        quotas?: KubernetesProjectDetail["quotas"]
        status: string
      })
    | null
}) {
  const entries = data?.quotas?.find((q) => q.name === "project-capacity")?.entries
  const usage = useDashboardQuery({
    ...projectUsageQuery(id, production),
    enabled: !!data && !!entries,
    retry: false,
  })
  const cpu = usage.data?.cpu_cores
  const ram = usage.data?.memory_bytes
  const title = production ? "Production" : "Development"
  const base = "/projects/" + id
  return (
    <Card className="min-w-0 gap-4 p-5 shadow-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className={production ? "text-environment-prod" : "text-environment-dev"}>
          {data ? (
            <Link
              className="focus-ring inline-flex items-center gap-2 hover:underline"
              to={base + "/resources?env=" + (production ? "prod" : "dev")}
            >
              {title}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          ) : (
            title
          )}
        </CardTitle>
        {data && <StatusBadge status={data.status} />}
      </div>
      <CardDescription>
        {data ? data.namespace + " · Allocated / project quota" : "Not provisioned"}
      </CardDescription>
      {!data && admin && (
        <Link className="text-sm text-primary underline" to={base + "/settings?section=production"}>
          Configure production
        </Link>
      )}
      {data && !entries && <p className="text-sm text-muted-foreground">Quota unavailable</p>}
      {entries && !usage.error && (cpu?.status === "available" || ram?.status === "available") && (
        <div className="flex flex-wrap items-center gap-3 rounded-md bg-muted px-3 py-2 text-xs tabular-nums">
          <span className="text-muted-foreground">Live usage</span>
          {cpu?.status === "available" && cpu.value != null && <span>CPU · {cpuLabel(cpu.value)}</span>}
          {ram?.status === "available" && ram.value != null && <span>Memory · {memoryLabel(ram.value)}</span>}
        </div>
      )}
      {entries && <QuotaSummary entries={entries} title={title} />}
    </Card>
  )
}
