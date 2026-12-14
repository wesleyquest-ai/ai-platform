import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { LoadingState, ErrorState, EmptyState } from "@/components/common/feedback"
import { apiQuery } from "@/lib/api"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"

type Point = { time: number; cpu: number | null; memory: number | null }
const series = [
  {key:"cpu", title:"CPU", format:cpuLabel},
  {key:"memory", title:"Memory", format:memoryLabel},
] as const

export function UsageHistory({ id }: { id: string }) {
  const [range, setRange] = useState("1h")
  const query = useQuery({...apiQuery<Point[]>(`/projects/${id}/history?window=${range}`),
    queryKey: ["development", id, "history", range], refetchInterval: range === "1h" ? 60000 : 300000})
  const clock = new Intl.DateTimeFormat("en-GB", range === "7d" ? {month:"short",day:"numeric"} : {hour:"2-digit",minute:"2-digit"})
  return <Card className="min-w-0 gap-4 p-5 shadow-none">
    <CardHeader className="flex flex-wrap items-center justify-between gap-3 px-0">
      <div><CardTitle><h2>Usage history</h2></CardTitle>
        <CardDescription>Gaps indicate missing samples</CardDescription></div>
      <div className="flex rounded-lg border p-0.5">{["1h","6h","24h","7d"].map(w =>
        <Button key={w} size="sm" aria-pressed={range === w} variant={range === w ? "secondary":"ghost"} onClick={() => setRange(w)}>{w}</Button>)}</div>
    </CardHeader>
    {query.isPending ? <LoadingState /> : query.isError ? <ErrorState error={query.error} retry={() => void query.refetch()} /> :
      <div className="grid min-w-0 gap-5 @3xl/main:grid-cols-2">{series.map(({key,title,format}) =>
        <section key={key} aria-label={title + " history"} className="min-w-0 border-t pt-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-medium">
            <span aria-hidden className="size-2 rounded-full" style={{backgroundColor:`var(--chart-${key})`}} />
            {title}
            <span className="text-xs font-normal text-muted-foreground">{key === "cpu" ? "5 min average" : "Working set"}</span>
          </h3>
          {!query.data.some(p => p[key] != null) ? <EmptyState message="No samples in this period." /> :
            <ResponsiveContainer width="100%" height={174}>
              <LineChart data={query.data} margin={{right:16,top:6}}>
                <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4"/>
                <XAxis dataKey="time" axisLine={false} tickLine={false} minTickGap={35} fontSize={11}
                  tickFormatter={t => clock.format(new Date(t * 1000))}/>
                <YAxis width={94} tickLine={false} axisLine={false} fontSize={11} tickFormatter={v => format(v).replace(" ", "\u00a0")} />
                <Tooltip contentStyle={{background:"var(--card)",borderRadius:10,fontSize:12}}
                  labelFormatter={t => new Date(Number(t)*1000).toLocaleString()} formatter={v => format(Number(v))}/>
                <Line type="linear" dataKey={key} name={title} stroke={`var(--chart-${key})`} strokeWidth={2}
                  dot={{r:1}} activeDot={{r:4}} isAnimationActive={false} connectNulls={false}/>
              </LineChart>
            </ResponsiveContainer>}
        </section>)}</div>}
  </Card>
}
