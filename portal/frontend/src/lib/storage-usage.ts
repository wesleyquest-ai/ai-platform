import { apiQuery } from "@/lib/api"
import { dashboardRefreshMs, storageRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
export { storageLabel } from "@/lib/format-compute"

type Measurements = { measured_at?: number; used?: Record<string, number> }

export function useStorageUsage(project: string, enabled: boolean) {
  const query = useDashboardQuery({
    ...apiQuery<Measurements>(`/projects/${encodeURIComponent(project)}/storage-usage`),
    enabled, staleTime: dashboardRefreshMs, retry: false, refetchInterval: storageRefreshMs,
  })
  return { data: enabled && !query.error ? query.data : undefined, loading: enabled && query.isPending, error: enabled && query.error }
}
