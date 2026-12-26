import { useQuery } from "@tanstack/react-query"
import { overviewUsageQuery } from "../overview/api"

export function useProjectResources(enabled: boolean) {
  return useQuery({
    ...overviewUsageQuery, enabled,
    refetchInterval: query => query.state.data?.status === "disabled" ? false : 30_000,
  })
}
