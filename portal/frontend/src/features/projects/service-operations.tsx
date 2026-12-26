import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { StatusBadge } from "@/components/common/status-badge"
import { runningRefreshMs, type Operation } from "@/components/operations/api"
import { OperationSheet } from "@/components/operations/operation-sheet"
import { Button } from "@/components/ui/button"
import { apiQuery } from "@/lib/api"

export function useServiceProgress() {
  const [, setParams] = useSearchParams()
  const client = useQueryClient()
  return (result: { operation_id: string }) => {
    void client.invalidateQueries({
      predicate: (q) => String(q.queryKey[0]).startsWith("/service-operations?"),
    })
    if (!result.operation_id) return
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete("release")
        next.set("operation", result.operation_id)
        return next
      },
      { replace: true },
    )
  }
}

export function ServiceOperations({ project }: { project?: string }) {
  const [params, setParams] = useSearchParams()
  const [page, setPage] = useState(1)
  const query = useQuery({
    ...apiQuery<{ items: Operation[]; more: boolean }>(
      "/service-operations?page=" + page + (project ? "&project=" + encodeURIComponent(project) : ""),
    ),
    refetchInterval: (q) =>
      q.state.data?.items?.some((o) => o.status === "Running") ? runningRefreshMs : false,
  })
  const rows = query.data?.items ?? []
  return (
    <>
      <OperationSheet service />
      <details
        onToggle={(event) => {
          if (event.currentTarget.open) void query.refetch()
        }}
        className="rounded-lg border bg-card px-4 py-3 text-sm"
      >
        <summary className="cursor-pointer font-medium">
          Service activity
          {rows[0] && (
            <span className="ml-3 inline-flex flex-wrap items-center gap-2 text-xs font-normal">
              {rows[0].action} · {rows[0].service} · {rows[0].environment}{" "}
              <StatusBadge status={rows[0].status} />
            </span>
          )}
        </summary>
        <div className="mt-3 space-y-1">
          {query.isPending ? (
            <LoadingState />
          ) : query.isError ? (
            <ErrorState error={query.error} retry={() => void query.refetch()} />
          ) : !rows.length ? (
            <p>No service operations yet.</p>
          ) : (
            rows.map((o) => (
              <button
                key={o.id}
                className="flex w-full flex-wrap items-center gap-2 rounded-md border-t p-2 text-left hover:bg-muted"
                onClick={() => {
                  const next = new URLSearchParams(params)
                  next.delete("release")
                  next.set("operation", o.id)
                  setParams(next)
                }}
              >
                <StatusBadge status={o.status} />
                <strong className="capitalize">{o.action}</strong>
                <span className="break-all">
                  {o.service} · {o.project}-{o.environment}
                </span>
                <time className="ml-auto text-xs text-muted-foreground">
                  {new Date(o.started_at).toLocaleString()}
                </time>
              </button>
            ))
          )}
          <div className="flex gap-2">
            {page > 1 && (
              <Button variant="outline" size="sm" onClick={() => setPage(page - 1)}>
                Newer
              </Button>
            )}
            {query.data?.more && (
              <Button variant="outline" size="sm" onClick={() => setPage(page + 1)}>
                Older
              </Button>
            )}
            <Button className="ml-auto" variant="ghost" size="sm" onClick={() => void query.refetch()}>
              Refresh activity
            </Button>
          </div>
        </div>
      </details>
    </>
  )
}
