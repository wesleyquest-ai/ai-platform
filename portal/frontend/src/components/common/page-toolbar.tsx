import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export function PageToolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-w-0 flex-wrap items-center gap-2", className)}>{children}</div>
}

export function ResourceHeader({
  name,
  badge,
  children,
  actions,
}: {
  name: string
  badge?: ReactNode
  children?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 space-y-1">
        <h2 className="flex flex-wrap items-center gap-2 break-all text-lg font-semibold">
          {name}
          {badge}
        </h2>
        {children && (
          <div className="flex flex-wrap items-center gap-2 break-all text-sm text-muted-foreground">
            {children}
          </div>
        )}
      </div>
      {actions}
    </header>
  )
}
