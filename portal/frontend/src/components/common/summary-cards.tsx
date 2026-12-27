import { TriangleAlert } from "lucide-react"
import type { ReactNode } from "react"

export function SummaryCards({
  items,
}: {
  items: readonly (readonly [string, ReactNode, boolean?, string?])[]
}) {
  return (
    <dl className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-4">
      {items.map(([label, count, warning, note]) => (
        <div key={label} className="min-w-0 rounded-xl border bg-card p-4">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="mt-2 text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">
            {warning ? (
              <span className="inline-flex items-center gap-2 text-warning">
                {count}
                <TriangleAlert aria-hidden className="size-4" />
              </span>
            ) : (
              (count ?? "No data")
            )}
            {note && <span className="mt-1 block text-xs font-normal text-muted-foreground">{note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}
