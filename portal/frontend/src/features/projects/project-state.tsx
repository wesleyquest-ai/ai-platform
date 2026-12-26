import { dashboardRefreshMs } from "@/lib/dashboard-query"
import { useQuery } from "@tanstack/react-query"
import { apiQuery } from "@/lib/api"
import { StatusBadge } from "@/components/common/status-badge"
import type { Definition } from "./management-api"

type Observation = {state: string; definition: Definition | null}
export function ProjectState({id, expected, operation}: {
  id: string; expected?: Definition; operation?: string
}) {
  const query = useQuery({
    ...apiQuery<Observation>(`/admin/projects/${encodeURIComponent(id)}/state`),
    refetchInterval: operation ? 10000 : dashboardRefreshMs, retry: false,
  })
  const current = query.data?.definition
  const pending = expected && (
    !current || current.production?.storageQuota.requestsGi !== expected.production?.storageQuota.requestsGi ||
    current.production?.storageQuota.claims !== expected.production?.storageQuota.claims ||
    (Object.keys(expected.development) as (keyof Definition["development"])[]).some(key => current.production?.[key] !== expected.production?.[key]) ||
    current.storageQuota?.requestsGi !== expected.storageQuota?.requestsGi ||
    current.storageQuota?.claims !== expected.storageQuota?.claims || current.name !== expected.name || current.description !== expected.description || (Object.keys(expected.development) as (keyof Definition["development"])[])
      .some(key => current.development[key] !== expected.development[key]))
  const status = query.isError ? "Unavailable" : !query.data ? "Checking…" :
    pending ? (operation === "create" ? "Provisioning" : "Updating") : query.data.state
  return <StatusBadge status={status} />
}
