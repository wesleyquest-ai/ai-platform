import { UsageCharts, type UsagePoint } from "@/components/common/usage-charts"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { LoadingState, ErrorState } from "@/components/common/feedback"
import { apiQuery } from "@/lib/api"

export function UsageHistory({ id }: { id: string }) {
  const [range, setRange] = useState("1h")
  const query = useQuery({...apiQuery<UsagePoint[]>(`/projects/${id}/history?window=${range}`),
    queryKey: ["development", id, "history", range], refetchInterval: range === "1h" ? 60000 : 300000})
  return <Card className="min-w-0 gap-4 p-5 shadow-none">
    <CardHeader className="flex flex-wrap items-center justify-between gap-3 px-0">
      <div><CardTitle><h2>Usage history</h2></CardTitle>
        <CardDescription>Gaps indicate missing samples</CardDescription></div>
      <div className="flex rounded-lg border p-0.5">{["1h","6h","24h","7d"].map(w =>
        <Button key={w} size="sm" aria-pressed={range === w} variant={range === w ? "secondary":"ghost"} onClick={() => setRange(w)}>{w}</Button>)}</div>
    </CardHeader>
    {query.isPending ? <LoadingState /> : query.isError ? <ErrorState error={query.error} retry={() => void query.refetch()} /> :
      <UsageCharts points={query.data} range={range} />}
  </Card>
}
