import { useQuery } from "@tanstack/react-query"
import { ErrorState, LoadingState } from "@/components/common/feedback"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { cpuLabel, memoryLabel } from "@/lib/format-compute"
import { projectUsageQuery, type UsageReading } from "./api"

const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "medium" })

const explanations = {
  no_data: "No samples yet",
  unavailable: "Prometheus query failed",
  not_configured: "Prometheus is not configured",
}

function Metric({ label, reading, format }: {
  label: string
  reading: UsageReading
  format: (value: number) => string
}) {
  const value = reading.status === "available" ? reading.value : null
  return <div className="space-y-1">
    <dt className="text-sm text-muted-foreground">{label}</dt>
    <dd className="text-2xl font-semibold tracking-tight tabular-nums">{value !== null ? format(value) : "Unavailable"}</dd>
    {reading.status !== "available" && <dd className="text-sm text-muted-foreground">{explanations[reading.status]}</dd>}
  </div>
}

export function ProjectUsage({ namespace, hasPods }: { namespace: string; hasPods: boolean }) {
  const query = useQuery({ ...projectUsageQuery(namespace), enabled: hasPods, refetchInterval: hasPods ? 30_000 : false })
  const usage = query.data

  return <Card className="gap-4 py-4 shadow-none">
    <CardHeader className="px-4 sm:px-5">
      <CardTitle><h2>Actual usage</h2></CardTitle>
      <CardDescription>Prometheus · CPU over 5 minutes and current memory working set</CardDescription>
    </CardHeader>
    <CardContent className="px-4 sm:px-5">
      {!hasPods && <p className="text-sm text-muted-foreground">No workloads</p>}
      {hasPods && query.isPending && <LoadingState />}
      {hasPods && query.isError && <ErrorState error={query.error} retry={() => void query.refetch()} />}
      {hasPods && !query.isError && usage && <>
        <dl className="grid grid-cols-2 gap-4 rounded-lg border bg-muted/35 p-3.5">
          <Metric label="CPU" reading={usage.cpu_cores} format={cpuLabel} />
          <Metric label="Memory" reading={usage.memory_bytes} format={memoryLabel} />
        </dl>
        {usage.evaluated_at && <p className="mt-3 text-sm text-muted-foreground">
          Evaluated <time dateTime={usage.evaluated_at}>{date.format(new Date(usage.evaluated_at))}</time>
        </p>}
      </>}
    </CardContent>
  </Card>
}
