import type { ReactNode } from "react"
import { Badge } from "@/components/ui/badge"

export function PageHeading({ title, description, demo = true, action, status }: {
  title: string; description?: ReactNode; demo?: boolean; action?: ReactNode; status?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h1 className="text-2xl sm:text-[1.625rem] leading-tight font-semibold tracking-[-0.035em] [overflow-wrap:anywhere]">{title}</h1>
          {status}
        </div>
        {description && <p className="max-w-2xl [overflow-wrap:anywhere] text-sm text-muted-foreground">{description}</p>}
      </div>
      {(demo || action) && <div className="flex min-w-0 flex-wrap items-center gap-3">
        {demo && <Badge variant="outline" className="bg-card px-2.5 py-1 text-muted-foreground">Demo Data</Badge>}
        {action}
      </div>}
    </div>
  )
}
