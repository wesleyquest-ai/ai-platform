import { QueryFeedback } from "@/components/common/feedback"
import { MetricHelp } from "./metric-help"
import { Link } from "react-router"
import { ArrowRight } from "lucide-react"
import type { InfrastructureSnapshot } from "./api"
import { platformRows, platformTotals, useServiceHistory } from "./platform"
import type { Reserve } from "./pool"
import { metrics } from "./utilization"

export function PlatformReserve({data, reserve}: { data: InfrastructureSnapshot; reserve: Reserve }) {
  const rows = platformRows(data)
  const history = useServiceHistory(rows.length > 0)
  if (!rows.length) return null
  return <section className="space-y-3 rounded-lg border bg-muted/20 p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Service demand</h3>
      <Link className="focus-ring flex items-center gap-1 text-xs font-medium hover:underline" to="/infrastructure/services">
        View services <ArrowRight size={14} />
      </Link>
    </div>
    {history.error && <QueryFeedback query={history} />}
    <div className="grid items-start gap-4 @3xl/main:grid-cols-2">
      {metrics.map(({key,title,format}) => {
        const current = key === "cpu_cores" ? reserve.cpuMillis / 1000 : reserve.memoryMiB * 2**20
        const {usage, requests, peak, suggested} = platformTotals(rows,key,history.data)
        const over = requests != null && requests > current
        const high = usage != null && usage > 0 && usage >= current * 0.9
        const fields = [["Requests",requests],["Usage",usage],["1h peak",peak],["Reserved",current],["Suggested",suggested]] as const
        return <div className="space-y-2" key={key}>
          <h4 className="font-medium">{title}</h4>
          <dl className="grid grid-cols-2 gap-2 text-xs tabular-nums @lg/main:grid-cols-5">
            {fields.map(([label,value]) => <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="mt-1 font-medium">{value == null ? "—" : format(value)}</dd>
            </div>)}
          </dl>
          {(over || high) && <p role="status" className="text-xs text-amber-700 dark:text-amber-300">
            {over ? title + " requests exceed the reserve." :
              usage != null && usage > current ? title + " usage exceeds the reserve." : title + " usage is at least 90% of the reserve."}
          </p>}
        </div>
      })}
    </div>
    <p className="text-xs text-muted-foreground">Suggestions are advisory. <MetricHelp label="How reserve suggestions are calculated">Highest of requests, usage and the last hour’s peak plus 30%, rounded up to 100 mCPU or 256 MiB. History samples every 5 minutes. Missing data suppresses suggestions.</MetricHelp></p>
  </section>
}
