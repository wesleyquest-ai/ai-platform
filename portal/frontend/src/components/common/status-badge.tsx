import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"

const tones: Record<string, string> = {
  Healthy: "text-emerald-800 dark:text-emerald-300",
  Operational: "text-emerald-800 dark:text-emerald-300",
  Completed: "text-emerald-800 dark:text-emerald-300",
  Succeeded: "text-emerald-800 dark:text-emerald-300",
  Ready: "text-emerald-800 dark:text-emerald-300",
  Running: "text-indigo-800 dark:text-indigo-300",
  Created: "text-indigo-800 dark:text-indigo-300",
  Starting: "text-amber-800 dark:text-amber-300",
  Pending: "text-amber-800 dark:text-amber-300",
  Provisioning: "text-amber-800 dark:text-amber-300",
  "Needs attention": "text-amber-800 dark:text-amber-300",
  Unavailable: "text-rose-800 dark:text-rose-300",
  Degraded: "text-rose-800 dark:text-rose-300",
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={cn("gap-1.5 bg-card text-sm font-medium", tones[status] ?? "text-muted-foreground")}>
    <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />{status}
  </Badge>
}
