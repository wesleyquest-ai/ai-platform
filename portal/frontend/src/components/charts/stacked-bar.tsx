import { Link } from "react-router"
type Segment = { label: string; value: number; backgroundColor: string; path?: string }
export function StackedBar({
  segments,
  total,
  format,
}: {
  segments: Segment[]
  total: number
  format: (value: number) => string
}) {
  if (total <= 0 || segments.some((s) => s.value < 0)) return null
  return (
    <div className="stacked-bar flex h-4 overflow-hidden rounded-md bg-muted">
      {segments
        .filter((s) => s.value > 0)
        .map(({ label, value, backgroundColor, path }) => {
          const style = { width: (value / total) * 100 + "%", backgroundColor }
          const title = label + " · " + format(value)
          return path ? (
            <Link
              key={label}
              to={path}
              style={style}
              title={title}
              aria-label={title}
              className="focus-visible:outline-2 focus-visible:outline-card focus-visible:-outline-offset-2 hover:opacity-75"
            />
          ) : (
            <span key={label} style={style} title={title} aria-hidden />
          )
        })}
    </div>
  )
}
