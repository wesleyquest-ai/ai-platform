import { requiresCapacity } from "./project-validation"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { apiQuery } from "@/lib/api"
import { infrastructureQuery } from "../infrastructure/api"
import { budget, poolQuery } from "../infrastructure/pool"
import type { Definition, Options } from "./management-api"
import type { Editor } from "./project-manager"

export function useProjectCapacity({ mode, id: selected }: Editor, options: Options) {
  const needsCapacity = requiresCapacity(mode)
  const cluster = useDashboardQuery({
    ...infrastructureQuery(),
    enabled: needsCapacity,
  })
  const snapshot = !cluster.isError && cluster.data && "nodes" in cluster.data ? cluster.data : null
  const reserve = useDashboardQuery({ ...poolQuery, enabled: needsCapacity })
  const rows = budget(
    snapshot,
    reserve.isError ? undefined : reserve.data,
    Object.values({ ...options.holds, ...options.projects }).filter((p) => p.id !== selected),
  )
  const minima = useDashboardQuery({
    ...apiQuery<
      Omit<Definition["development"], "pods"> & { defaultClaims: number; defaultStorageGi: number }
    >("/admin/projects/quota-defaults"),
    enabled: needsCapacity && options.enabled,
    staleTime: 60000,
    refetchInterval: false,
    retry: false,
  })
  const allocated = useDashboardQuery({
    ...apiQuery<Definition["development"]>(`/admin/projects/${selected}/allocated`),
    enabled: mode === "resources" && options.enabled,

    retry: false,
  })
  return { cluster, reserve, rows, snapshot, minima, allocated, needsCapacity }
}
