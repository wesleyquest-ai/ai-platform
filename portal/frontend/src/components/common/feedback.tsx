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
