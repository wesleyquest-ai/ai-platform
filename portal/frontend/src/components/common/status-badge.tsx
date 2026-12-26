import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

const positive = "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
const active = "bg-accent text-accent-foreground"
const pending = "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
const error = "bg-rose-50 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"

const tones: Record<string, string> = {
  Healthy: positive,
  Active: positive,
  Updating: pending,
  Deleting: pending,
  DeleteFailed: error,
  Deleted: active,
  Operational: positive,
  Completed: positive,
  Succeeded: positive,
  Ready: positive,
  Running: "bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  Created: active,
  Progressing: "bg-blue-50 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
  Stopping: pending,
  Starting: pending,
  Pending: pending,
  Provisioning: pending,
  "Needs attention": pending,
  Unavailable: error,
  Degraded: error,
  Failed: error,
  "Not Ready": error,
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="secondary" className={cn("gap-1.5 px-2 py-0.5 text-xs font-medium",
    tones[status] ?? "bg-muted text-muted-foreground")}>
    <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />{status}
  </Badge>
}
