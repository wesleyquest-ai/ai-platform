import { activityKey } from "@/components/operations/api"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useDashboardQuery, runningRefreshMs } from "@/lib/dashboard-query"
import { ApiError, apiQuery, postApi, isTemporaryFailure } from "@/lib/api"
import { active, type Run } from "./pipeline-state"
import { type History, historyInterval } from "./run-policy"
export function waitingForAirflow(error: Error | null) {
  return error instanceof ApiError && error.status === 424
}

export function usePipelineRuns(
  path: string,
  requested: string | null,
  runPage: number,
  onRun: (id: string) => void,
) {
  const client = useQueryClient()
  const offset = (runPage - 1) * 15
  const history = useDashboardQuery({
    ...apiQuery<History>(path + "?offset=" + offset),
    retry: (failures, error) => failures < 12 && waitingForAirflow(error),
    retryDelay: runningRefreshMs,
    refetchInterval: (query) => {
      if (waitingForAirflow(query.state.error)) return false
      return historyInterval(query.state.data, runPage)
    },
  })
  const specific = useDashboardQuery({
    ...apiQuery<Run>(path + "/" + encodeURIComponent(requested ?? "")),
    enabled: !!requested && !history.data?.runs.some((r) => r.id === requested) && !!history.data,
    retry: false,
    refetchInterval: (q) => (q.state.data && active(q.state.data.state) ? runningRefreshMs : false),
  })
  const launch = useMutation({
    mutationFn: async (id: string): Promise<Run> => {
      const response = await postApi(path, { request_id: id }, "Could not submit this run.")
      return response.json()
    },
    retry: false,
    onSuccess: (run) => {
      client.setQueryData([path + "/" + encodeURIComponent(run.id)], run)
      onRun(run.id)
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: activityKey })
      // Only refresh loaded catalogs after submitting a run.
      void client.invalidateQueries({
        queryKey: ["pipeline-summary"],
        predicate: (q) => q.state.data !== undefined,
      })
      void history.refetch()
    },
  })
  const uncertain = launch.isError && isTemporaryFailure(launch.error)
  const recovered = uncertain && history.data?.runs.find((r) => r.id === "portal__" + launch.variables)
  const pendingCheck = uncertain && !recovered
  return { history, specific, launch, uncertain, pendingCheck, offset }
}
