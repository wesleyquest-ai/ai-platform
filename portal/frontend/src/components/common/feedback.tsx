import { CircleAlert, Inbox } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"

export function LoadingState() {
  return <div role="status" className="space-y-3 p-4"><span className="sr-only">Loading data</span>
    <Skeleton className="h-5 w-2/3" /><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-4/5" />
  </div>
}

export function ErrorState({ error, retry }: { error: Error; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/30 bg-card p-4">
    <CircleAlert className="size-5 text-destructive" aria-hidden="true" />
    <div className="flex-1"><p className="font-semibold">Unable to load data</p><p className="text-sm text-muted-foreground">{error.message}</p></div>
    <Button type="button" variant="outline" size="sm" onClick={retry}>Retry</Button>
  </div>
}

export function EmptyState({ message }: { message: string }) {
  return <div className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
    <Inbox className="size-4" aria-hidden="true" />{message}
  </div>
}

export function RefreshWarning({ message, retry }: { message: string; retry: () => void }) {
  return <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/50 bg-card px-4 py-2 text-sm">
    <CircleAlert className="size-4 text-amber-600" aria-hidden />
    <span className="flex-1">{message}</span>
    <Button type="button" size="sm" variant="outline" onClick={retry}>Retry</Button>
  </div>
}

export function QueryFeedback({ query }: { query: {
  isPending: boolean; error: Error | null; data: unknown; refetch: () => Promise<unknown>
} }) {
  if (query.isPending) return <LoadingState />
  if (!query.error) return null
  const retry = () => void query.refetch()
  if (query.data === undefined) return <ErrorState error={query.error} retry={retry} />
  return <RefreshWarning message="Refresh failed. Showing the last successful data." retry={retry} />
}
