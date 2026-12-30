import { CircleHelp } from "lucide-react"
import { cn } from "@/lib/utils"

const success = "bg-success"
const processing = "bg-processing"
const warning = "bg-warning"
const error = "bg-destructive"

const tones: Record<string, string> = {
  Healthy: success,
  Operational: success,
  Completed: success,
  Succeeded: success,
  Ready: success,
  Synced: success,
  Active: success,
  Running: success,
  Success: success,
  Updating: processing,
  Deleting: processing,
  Starting: processing,
  Stopping: processing,
  Progressing: processing,
  Provisioning: processing,
  Unconfirmed: warning,
  Pending: warning,
  "Needs attention": warning,
  OutOfSync: warning,
  DeleteFailed: error,
  Degraded: warning,
  Failed: error,
  "Not Ready": error,
  Error: error,
}

export function StatusBadge({ status }: { status: string }) {
  const tone = tones[status]
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-0.5 text-xs font-medium",
        tone === error ? "text-destructive" : tone === warning ? "text-warning" : "text-muted-foreground",
      )}
    >
      {["Unknown", "Unavailable"].includes(status) ? (
        <CircleHelp className="size-3.5" aria-hidden />
      ) : (
        <span className={cn("size-1.75 rounded-full", tone ?? "bg-muted-foreground")} aria-hidden />
      )}
      {status}
    </span>
  )
}
