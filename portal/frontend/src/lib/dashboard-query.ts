import { createContext, useContext } from "react"
import { useQuery, type QueryKey, type UseQueryOptions, type QueryFilters, type UseQueryResult } from "@tanstack/react-query"
import { isTemporaryFailure } from "./api"

export const AutoRefresh = createContext<[boolean, (enabled: boolean) => void]>([true, () => {}])
export const validationRefreshMs = 15_000
export const dashboardRefreshMs = 30_000
export const storageRefreshMs = 60_000
export const runningRefreshMs = 5_000

export const dashboardQueries = {
  type: "active",
  predicate: query => query.meta?.dashboard === true,
} satisfies QueryFilters

export function useDashboardQuery<T, K extends QueryKey>(options: UseQueryOptions<T, Error, T, K>): UseQueryResult<T> {
  const [auto] = useContext(AutoRefresh)
  const result = useQuery({
    ...options,
    meta: { ...options.meta, dashboard: true },
    refetchInterval: auto ? options.refetchInterval ?? dashboardRefreshMs : false,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: auto,
    refetchOnReconnect: auto,
  })
  // A deleted resource or revoked permission must not leave the previous view visible.
  if (result.isRefetchError && !isTemporaryFailure(result.error)) {
    return { ...result, data: undefined, isRefetchError: false, isLoadingError: true }
  }
  return result
}
