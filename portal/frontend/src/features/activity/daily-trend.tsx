import { formatDateTime } from "@/lib/datetime"
import { useLayoutEffect, useRef, useState } from "react"
import { Link } from "react-router"
const outcomes = [
  ["succeeded", "Succeeded", "bg-success"],
  ["running", "Running", "bg-info"],
  ["unconfirmed", "Unconfirmed", "bg-warning"],
  ["failed", "Failed", "bg-destructive"],
] as const
export type Bucket = Record<(typeof outcomes)[number][0], number>
const day = 86400000
const dateLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" })
export function DailyTrend({ series, end, peak }: { series: Bucket[]; end: string; peak: number }) {
  const viewport = useRef<HTMLDivElement>(null)
  const [index, select] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = viewport.current
    if (element) element.scrollLeft = element.scrollWidth
  }, [series.length])
  const last = Date.parse(end)
  const first = last - (series.length - 1) * day
  const selected = index != null && index < series.length ? index : series.length - 1
  const current = series[selected]
  const until = first + selected * day
  return (
    <>
      <p className="mt-2 text-xs tabular-nums">
        {new Date(until - day).toLocaleString()} – {formatDateTime(until)}
      </p>
      <div className="my-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        {outcomes.map(([key, label, color]) => (
          <span key={key} className="inline-flex items-center gap-1">
            <span className={"size-2 rounded-sm " + color} />
            {label} {current?.[key] ?? 0}
          </span>
        ))}
      </div>
      <div ref={viewport} className="overflow-x-auto pb-1" onMouseLeave={() => select(null)}>
        <div style={{ minWidth: series.length * 25 }}>
          <div className="flex h-24 gap-px border-b">
            {series.map((bucket, index) => {
              const time = first + index * day
              const until = new Date(time)
              const label =
                new Date(time - day).toLocaleString() +
                " – " +
                until.toLocaleString() +
                " · " +
                outcomes.map(([key, name]) => name + " " + bucket[key]).join(", ")
              return (
                <Link
                  key={index}
                  aria-label={label}
                  onFocus={() => select(index)}
                  onMouseEnter={() => select(index)}
                  className="focus-ring flex flex-1 flex-col justify-end hover:bg-muted focus-visible:outline-offset-[-2px]"
                  to={"/activity?hours=24&window_end=" + encodeURIComponent(until.toISOString())}
                >
                  {outcomes.map(([key, , color]) => (
                    <span key={key} className={color} style={{ height: (100 * bucket[key]) / peak + "%" }} />
                  ))}
                </Link>
              )
            })}
          </div>
          <div className="flex text-center text-xs text-muted-foreground">
            {series.map((_, i) => (
              <span key={i} className="flex-1 whitespace-nowrap">
                {i % 4 === 1 && i < series.length - 1 ? (
                  <span className="inline-block w-0">
                    <span className="inline-block -translate-x-1/2">{dateLabel.format(first + i * day)}</span>
                  </span>
                ) : null}
              </span>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}
