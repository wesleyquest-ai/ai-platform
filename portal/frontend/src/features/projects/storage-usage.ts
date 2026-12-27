import { apiQuery } from "@/lib/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { memoryLabel } from "@/lib/format-compute"

type Measurements = { measured_at?: number; used?: Record<string, number> }

export function storageLabel(bytes?: number) {
  if (bytes == null) return "—"
  if (bytes === 0) return "0 B"
  if (bytes < 2 ** 20) return Math.ceil(bytes / 1024) + " KiB"
  if (bytes >= 2 ** 40) return (bytes / 2 ** 40).toFixed(2) + " TiB"
  return memoryLabel(bytes)
}

export function useStorageUsage(project: string, enabled: boolean) {
  const query = useDashboardQuery({
    ...apiQuery<Measurements>(`/projects/${encodeURIComponent(project)}/storage-usage`),
    enabled, retry: false, refetchInterval: 60_000,
  })
  return enabled && !query.error ? query.data : undefined
}
