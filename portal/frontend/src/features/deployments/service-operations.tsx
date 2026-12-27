import { runningRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { History } from "lucide-react"
import { RelativeTime } from "@/components/common/refresh"
import { Sheet, SheetContent, SheetTitle, SheetTrigger, SheetDescription } from "@/components/ui/sheet"
import { EmptyState, QueryFeedback } from "@/components/common/feedback"
import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useSearchParams } from "react-router"
import { StatusBadge } from "@/components/common/status-badge"
import type { Operation } from "@/components/operations/api"
import { OperationSheet } from "@/components/operations/operation-sheet"
import { Button } from "@/components/ui/button"
import { deploymentKey, serviceOperationsKey } from "./api"
import { apiQuery } from "@/lib/api"

export function useServiceProgress() {
  const [, setParams] = useSearchParams()
  const client = useQueryClient()
  return (result: { operation_id: string }) => {
    void client.invalidateQueries({ queryKey: serviceOperationsKey })
    void client.invalidateQueries({ queryKey: deploymentKey })
    if (!result.operation_id) return
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete("release")
        next.delete("create")
        next.set("operation", result.operation_id)
        return next
      },
      { replace: true },
    )
  }
}

export function ServiceOperations({ project }: { project?: string }) {
  const [params, setParams] = useSearchParams()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(1)
  const query = useDashboardQuery({
    ...apiQuery<{ items: Operation[]; more: boolean }>(
      "/service-operations?page=" + page + (project ? "&project=" + encodeURIComponent(project) : ""),
      [...serviceOperationsKey, project ?? null, page],
    ),
    refetchInterval: (q) =>
      q.state.data?.items?.some((o) => o.status === "Running") ? runningRefreshMs : false,
  })
  const rows = query.data?.items ?? []
  return (
    <>
      <OperationSheet service />
      <Sheet open={open} onOpenChange={value => {
        setOpen(value)
        if (value) void query.refetch()
      }}>
        <SheetTrigger asChild>
          <Button variant="outline"><History />Activity
            {rows.some(o => o.status === "Running") && <StatusBadge status="Running" />}
          </Button>
        </SheetTrigger>
        <SheetContent className="w-full overflow-y-auto p-5 sm:max-w-lg">
          <SheetTitle>Service activity</SheetTitle>
          <SheetDescription>{project ?? "All projects"}</SheetDescription>
        <div className="mt-3 space-y-1">
          <QueryFeedback query={query} />
          {query.data && !rows.length && <EmptyState message="No service operations yet." />}
          {query.data && (
            rows.map((o) => (
              <button
                key={o.id}
                className="flex w-full flex-wrap items-center gap-2 rounded-md border-t p-2 text-left hover:bg-muted"
                onClick={() => {
                  const next = new URLSearchParams(params)
                  next.delete("release")
                  next.delete("create")
                  next.set("operation", o.id)
                  setOpen(false)
                  setParams(next)
                }}
              >
                <StatusBadge status={o.status} />
                <strong className="capitalize">{o.action}</strong>
                <span className="break-all">
                  {o.service} · {o.project}-{o.environment}
                </span>
                <span className="ml-auto"><RelativeTime time={Date.parse(o.started_at)} /></span>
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
        </SheetContent>
      </Sheet>
    </>
  )
}
