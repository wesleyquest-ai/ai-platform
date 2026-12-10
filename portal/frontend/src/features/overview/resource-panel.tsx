import { useQuery } from "@tanstack/react-query"
import { Boxes, Cpu, HardDrive, MemoryStick } from "lucide-react"
import { useState } from "react"
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts"
import { EmptyState, ErrorState, LoadingState } from "@/components/common/feedback"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart"
import { Badge } from "@/components/ui/badge"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { resourcesQuery } from "./api"

const labels = {
  cpu: { label: "CPU", icon: Cpu },
  memory: { label: "Memory", icon: MemoryStick },
  gpu: { label: "GPU", icon: Boxes },
  storage: { label: "Storage", icon: HardDrive },
}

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
  const resources = useQuery(resourcesQuery)

  return <Card className="min-w-0 gap-0 overflow-hidden py-0 shadow-none">
    <CardHeader className="gap-1.5 border-b px-4 pt-4 [.border-b]:pb-4 sm:px-5">
      <CardTitle><h2>Cluster capacity</h2></CardTitle>
      <CardDescription>Usage against total capacity</CardDescription>
      {resources.data?.demo && <CardAction><Badge variant="outline">Demo data</Badge></CardAction>}
    </CardHeader>
    <CardContent className="px-4 pt-2 pb-2 sm:px-5">
      {resources.isPending && <LoadingState />}
      {resources.isError && <ErrorState error={resources.error} retry={() => void resources.refetch()} />}
      {resources.data?.items.length === 0 && <EmptyState message="No capacity data available." />}
      {resources.data?.items.map(resource => {
        const { label, icon: Icon } = labels[resource.key]
        return <div key={resource.key} className="space-y-2 border-b py-3 last:border-0">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
            <span className="flex items-center gap-2 font-medium">
              <Icon className="size-4 text-muted-foreground" aria-hidden="true" />{label}
            </span>
            <span className="text-muted-foreground tabular-nums">
              <strong className="font-semibold text-foreground">{resource.used}</strong> / {resource.capacity} {resource.unit}
            </span>
          </div>
          <progress aria-label={`${label} utilization`} className="capacity-progress"
            value={resource.used} max={resource.capacity} />
        </div>
      })}
    </CardContent>
  </Card>
}
