import { elapsed, type Run } from "./pipeline-state"

export function RunTrend({ runs }: { runs: Run[] }) {
  const completed = runs.filter((r) => r.state === "success" || r.state === "failed").reverse()
  if (completed.length < 2) return null
  const max = Math.max(1, ...completed.map((r) => r.duration ?? 0))
  const rate = Math.round((100 * completed.filter((r) => r.state === "success").length) / completed.length)
  return (
    <figure
      aria-label="Recent run durations"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 text-xs"
    >
      <figcaption className="mr-auto text-muted-foreground">
        Last {completed.length} completed · {rate}% success
      </figcaption>
      <div className="flex h-8 items-end gap-1" aria-label="Oldest to newest">
        {completed.map((r) => {
          const label = [
            new Date(r.time).toLocaleString(),
            r.state,
            elapsed(r.duration) || "Duration unavailable",
          ].join(" · ")
          return (
            <span
              key={r.id}
              role="img"
              title={label}
              aria-label={label}
              className={
                "w-2 rounded-sm " +
                (r.duration == null
                  ? "bg-muted-foreground"
                  : r.state === "failed"
                    ? "bg-destructive"
                    : "bg-success")
              }
              style={{ height: Math.max(3, (32 * (r.duration ?? 0)) / max) }}
            />
          )
        })}
      </div>
    </figure>
  )
}
