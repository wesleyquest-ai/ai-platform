import { useQuery } from "@tanstack/react-query"
import { ArrowUpRight, Cpu, MemoryStick } from "lucide-react"
import { useState } from "react"
import { Link } from "react-router"
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { EmptyState, ErrorState, LoadingState } from "@/components/common/feedback"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { Badge } from "@/components/ui/badge"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { infrastructureQuery } from "@/features/infrastructure/api"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { resourcesQuery } from "./api"

const chartConfig = {
  cpu: { label: "CPU", color: "var(--chart-cpu)" },
  memory: { label: "Memory", color: "var(--chart-memory)" },
}
const tick = { fill: "var(--muted-foreground)", fontSize: 12 }

// dashboard-01 chart-area-interactive, adapted to the resource history returned by the portal API.
export function ResourceTrend() {
  const [range, setRange] = useState("24h")
  const resources = useQuery(resourcesQuery)
  const trend = resources.data?.trend
  const chartData = range === "12h" ? trend?.slice(-6) : trend

  return <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>Resource trend</h2></CardTitle>
      <CardDescription>CPU and memory over time</CardDescription>
      {resources.data?.demo && <CardAction><Badge variant="outline">Demo data</Badge></CardAction>}
    </CardHeader>
    <CardContent className="min-w-0 px-4 pt-4 pb-5 sm:px-5">
      {resources.isPending && <LoadingState />}
      {resources.isError && <ErrorState error={resources.error} retry={() => void resources.refetch()} />}
      {resources.data && (!chartData?.length ? <EmptyState message="No resource history available." /> : <>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[var(--chart-cpu)]" />CPU</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-[var(--chart-memory)]" />Memory</span>
            <span>UTC</span>
          </div>
          <ToggleGroup type="single" value={range} onValueChange={value => { if (value) setRange(value) }}
            variant="outline" size="sm" aria-label="Resource history range">
            <ToggleGroupItem value="12h" aria-label="Last 12 hours">12h</ToggleGroupItem>
            <ToggleGroupItem value="24h" aria-label="Last 24 hours">24h</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <ChartContainer config={chartConfig} className="aspect-auto h-48 w-full sm:h-[16rem]">
          <AreaChart accessibilityLayer data={chartData} margin={{ left: 2, right: 8, top: 8 }}>
            <defs>
              <linearGradient id="fill-cpu" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-cpu)" stopOpacity={0.26} />
                <stop offset="100%" stopColor="var(--color-cpu)" stopOpacity={0.04} />
              </linearGradient>
              <linearGradient id="fill-memory" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-memory)" stopOpacity={0.16} />
                <stop offset="100%" stopColor="var(--color-memory)" stopOpacity={0.03} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={10} minTickGap={24} tick={tick} />
            <YAxis width={44} tickLine={false} axisLine={false} tickMargin={4} tick={tick}
              domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={value => `${value}%`} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Area dataKey="memory" type="monotone" stroke="var(--color-memory)" fill="url(#fill-memory)"
              strokeWidth={2} isAnimationActive={false} />
            <Area dataKey="cpu" type="monotone" stroke="var(--color-cpu)" fill="url(#fill-cpu)"
              strokeWidth={2.5} isAnimationActive={false} />
          </AreaChart>
        </ChartContainer>
      </>)}
    </CardContent>
  </Card>
}

export function CapacityPanel() {
  const resources = useQuery(infrastructureQuery(true))
  const snapshot = resources.data?.status === "live" ? resources.data : null
  const metrics = snapshot && [
    { label: "CPU", icon: Cpu, usage: snapshot.usage.cpu_cores, allocatable: snapshot.allocatable.cpu_cores, format: cpuLabel },
    { label: "Memory", icon: MemoryStick, usage: snapshot.usage.memory_bytes, allocatable: snapshot.allocatable.memory_bytes, format: memoryLabel },
  ]

  return <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>Cluster usage</h2></CardTitle>
      <CardDescription>Measured container usage against allocatable resources</CardDescription>
      <CardAction><Link to="/infrastructure"
        className="focus-ring inline-flex items-center gap-1 rounded-sm text-xs font-medium text-primary hover:underline">
        Infrastructure <ArrowUpRight className="size-3.5" aria-hidden="true" />
      </Link></CardAction>
    </CardHeader>
    <CardContent className="px-4 pb-2 sm:px-5">
      {resources.isPending && <LoadingState />}
      {resources.isError && <ErrorState error={resources.error} retry={() => void resources.refetch()} />}
      {resources.data?.status === "disabled" && <EmptyState message="Live cluster metrics are disabled." />}
      {!resources.isError && metrics?.map(({ label, icon: Icon, usage, allocatable, format }) =>
        <div key={label} className="space-y-2 border-b py-3 last:border-0">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="flex items-center gap-2 font-medium">
              <Icon className="size-4 text-muted-foreground" aria-hidden="true" />{label}
            </span>
            <span className="text-muted-foreground tabular-nums">
              {usage === null || allocatable === null ? "No data" : <>
                <strong className="font-semibold text-foreground">{format(usage)}</strong> / {format(allocatable)}
              </>}
            </span>
          </div>
          {usage !== null && allocatable !== null && allocatable > 0 && <progress
            aria-label={`${label} usage against allocatable resources`}
            className="capacity-progress" value={Math.min(usage, allocatable)} max={allocatable} />}
        </div>
      )}
    </CardContent>
  </Card>
}
