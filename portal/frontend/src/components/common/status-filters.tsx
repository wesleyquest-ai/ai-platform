import { cn } from "@/lib/utils"
import type { ReactNode } from "react"

type Filter = { label: string; value: string; count: number | undefined; icon?: ReactNode }

export function StatusFilters({ options, value, onChange }: {
  options: Filter[]; value: string; onChange: (value: string) => void
}) {
  return <div role="group" aria-label="Filter by status" className={cn("grid grid-cols-2 border-b @2xl/main:flex @2xl/main:flex-wrap @2xl/main:gap-6",
    options.length > 4 && "@[17rem]/main:grid-cols-3")}>
    {options.map(option => <button type="button" key={option.value} aria-pressed={value === option.value}
      onClick={() => onChange(option.value)}
      className="focus-ring flex min-h-10 items-center justify-center gap-1 border-b-2 border-transparent text-xs font-medium leading-tight text-muted-foreground hover:text-foreground aria-pressed:border-primary aria-pressed:text-primary @2xl/main:text-sm">
      {option.icon}{option.label}
      <span className={cn("rounded-md bg-muted px-1 py-0.5 text-xs tabular-nums text-foreground",
        ["attention","Failed"].includes(option.value) && !!option.count && "bg-destructive-subtle text-destructive")}>{option.count ?? "–"}</span>
    </button>)}
  </div>
}
