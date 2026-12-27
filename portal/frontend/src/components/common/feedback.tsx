import { ApiError } from "@/lib/api"
import { CircleAlert, Inbox } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

export function LoadingState({ list = false }: { list?: boolean } = {}) {
  if (list)
    return (
      <div role="status" className="divide-y rounded-xl border bg-card">
        <span className="sr-only">Loading list</span>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="grid grid-cols-3 gap-6 p-5">
            <Skeleton className="h-4" />
            <Skeleton className="h-4" />
            <Skeleton className="h-4" />
          </div>
        ))}
      </div>
    )
  return (
    <div role="status" className="space-y-3 p-4">
      <span className="sr-only">Loading data</span>
      <Skeleton className="h-5 w-2/3" />
      <Skeleton className="h-5 w-full" />
      <Skeleton className="h-5 w-4/5" />
    </div>
  )
}

export function ErrorState({ error, retry }: { error: Error; retry: () => void }) {
  const denied = error instanceof ApiError && error.status === 403
  const missing = error instanceof ApiError && error.status === 404
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-card p-4"
    >
      <CircleAlert className="size-5 text-destructive" aria-hidden="true" />
      <div className="flex-1">
        <p className="font-semibold">
          {denied ? "Access denied" : missing ? "Resource unavailable" : "Unable to load data"}
        </p>
        <p className="text-sm text-muted-foreground">{error.message}</p>
        {denied && <p className="text-sm">Check your project and role with the project owner.</p>}
        {missing && (
          <p className="text-sm">Return to the list and check whether the resource still exists.</p>
        )}
      </div>
      <Button type="button" variant="outline" size="sm" onClick={retry}>
        Retry
      </Button>
    </div>
  )
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
      <Inbox className="size-4" aria-hidden="true" />
      {message}
    </div>
  )
}

export function RefreshWarning({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 bg-card px-4 py-2 text-sm"
    >
      <CircleAlert className="size-4 text-warning" aria-hidden />
      <span className="flex-1">{message}</span>
      <Button type="button" size="sm" variant="outline" onClick={retry}>
        Retry
      </Button>
    </div>
  )
}

export function QueryFeedback({
  query,
}: {
  query: {
    isPending: boolean
    error: Error | null
    data: unknown
    refetch: () => Promise<unknown>
  }
}) {
  if (query.isPending) return <LoadingState />
  if (!query.error) return null
  const retry = () => void query.refetch()
  if (query.data === undefined) return <ErrorState error={query.error} retry={retry} />
  return <RefreshWarning message="Refresh failed. Showing the last successful data." retry={retry} />
}
