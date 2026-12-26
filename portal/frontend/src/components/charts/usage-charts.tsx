import { useId } from "react"
import { CartesianGrid, Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { EmptyState } from "@/components/common/feedback"

export type UsagePoint = { time: number; cpu: number | null; memory: number | null }
const series = [
  { key: "cpu", title: "CPU", format: cpuLabel },
  { key: "memory", title: "Memory", format: memoryLabel },
] as const

function Coverage({
  points,
  field,
  weekly,
}: {
  points: UsagePoint[]
  field: "cpu" | "memory"
  weekly: boolean
}) {
  const samples = points.filter((p) => p[field] != null)
  if (!samples.length) return null
  const date = new Intl.DateTimeFormat("en-GB", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
  const first = date.format(samples[0].time * 1000)
  const last = date.format(samples[samples.length - 1].time * 1000)
  const missing = points.length - samples.length
  return (
    <p className="mb-2 text-xs text-muted-foreground">
      {first} – {last} · {samples.length}/{points.length} {weekly ? "hourly samples" : "samples"}
      {missing > 0 && (
        <span className="font-medium text-amber-700 dark:text-amber-400"> · {missing} missing</span>
      )}
    </p>
  )
}

export function UsageCharts({ points, range }: { points: UsagePoint[]; range: string }) {
  const uid = useId()
  const clock = new Intl.DateTimeFormat(
    "en-GB",
    range === "7d" ? { month: "short", day: "numeric" } : { hour: "2-digit", minute: "2-digit" },
  )
  return (
    <div className="grid min-w-0 gap-5 @3xl/main:grid-cols-2">
      {series.map(({ key, title, format }) => (
        <section key={key} aria-label={title + " history"} className="min-w-0 border-t pt-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-medium">
            <span
              aria-hidden
              className="size-2 rounded-full"
              style={{ backgroundColor: `var(--chart-${key})` }}
            />
            {title}
            <span className="text-xs font-normal text-muted-foreground">
              {key === "cpu" ? "5 min average" : "Working set"}
            </span>
          </h3>
          <Coverage points={points} field={key} weekly={range === "7d"} />
          {!points.some((p) => p[key] != null) ? (
            <EmptyState message="No measurements for this period. Check workload activity and metrics collection." />
          ) : (
            <ResponsiveContainer width="100%" height={174}>
              <AreaChart data={points} margin={{ right: 16, top: 6 }}>
                <defs>
                  <linearGradient id={uid + key} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor={`var(--chart-${key})`} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={`var(--chart-${key})`} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
                <XAxis
                  dataKey="time"
                  axisLine={false}
                  tickLine={false}
                  ticks={
                    range === "7d" ? points.filter((_, i) => i % 24 === 0).map((p) => p.time) : undefined
                  }
                  minTickGap={20}
                  fontSize={11}
                  tickFormatter={(t) => clock.format(new Date(t * 1000))}
                />
                <YAxis
                  width={80}
                  tickLine={false}
                  axisLine={false}
                  fontSize={11}
                  tickFormatter={(v) => format(v).replace(" ", "\u00a0")}
                />
                <Tooltip
                  contentStyle={{ background: "var(--card)", borderRadius: 10, fontSize: 12 }}
                  labelFormatter={(t) => new Date(Number(t) * 1000).toLocaleString()}
                  formatter={(v) => format(Number(v))}
                />
                <Area
                  fill={`url(#${uid + key})`}
                  type="linear"
                  dataKey={key}
                  name={title}
                  stroke={`var(--chart-${key})`}
                  strokeWidth={2}
                  dot={({ cx, cy, index, payload }) =>
                    payload[key] == null ? (
                      <g key={index} />
                    ) : (
                      <circle key={index} cx={cx} cy={cy} r={1.2} fill={`var(--chart-${key})`} />
                    )
                  }
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </section>
      ))}
    </div>
  )
}
