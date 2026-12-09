import type { ReactNode } from "react"
import { Badge } from "@/components/ui/badge"

export function PageHeading({ title, description, demo = true, action }: {
  title: string; description: string; demo?: boolean; action?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-muted-foreground">{description}</p>
      </div>
      <div className="flex items-center gap-2">
        {demo && <Badge variant="outline" className="border-primary/25 bg-accent px-2.5 py-1 text-accent-foreground">Demo Data</Badge>}
        {action}
      </div>
    </div>
  )
}
