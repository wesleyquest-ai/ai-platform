import { Link } from "react-router"
import { TriangleAlert } from "lucide-react"
import type { ReactNode } from "react"

export function SummaryCards({
  items,
  links,
  selected,
}: {
  links?: string[]
  selected?: number
  items: readonly (readonly [string, ReactNode, boolean?, string?])[]
}) {
  return (
    <dl className="grid grid-cols-2 gap-2 @2xl/main:grid-cols-4">
      {items.map(([label, count, warning, note], index) => (
        <div
          key={label}
          className={
            "relative min-w-0 rounded-lg border bg-card px-4 py-3 " +
            (selected === index ? "border-primary bg-primary/5" : links ? "hover:bg-muted" : "")
          }
        >
          <dt className="text-sm text-muted-foreground">
            {links ? (
              <Link
                className="focus-ring after:absolute after:inset-0 after:rounded-lg"
                to={links[index]}
                aria-current={selected === index ? "true" : undefined}
              >
                {label}
              </Link>
            ) : (
              label
            )}
          </dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">
            {warning ? (
              <span className="inline-flex items-center gap-2 text-warning">
                {count}
                <TriangleAlert aria-hidden className="size-4" />
              </span>
            ) : (
              (count ?? "—")
            )}
            {note && <span className="mt-1 block text-xs font-normal text-muted-foreground">{note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}
