import { QuotaMeter, ResourceLabel, usageTone } from "@/components/common/resource-meter"
import { apiQuery } from "@/lib/api"
import { useDashboardQuery } from "@/lib/dashboard-query"
import { cpuLabel, memoryLabel, storageLabel, usagePercent } from "@/lib/format-compute"
import type { ProjectUsage } from "../projects/api"
import { workspacePath, type Workspace } from "./api"

const guidance = {
  cpu: "If this persists, reduce concurrent tasks or request more CPU.",
  memory: "Stop unused processes to reduce the risk of a restart.",
  storage: "Review large files in your home directory before saving more data.",
}

export function WorkspaceUsage({
  project,
  workspace: w,
  used,
}: {
  project: string
  workspace: Workspace
  used?: number
}) {
  const running = w.state === "Running"
  const query = useDashboardQuery({
    ...apiQuery<ProjectUsage | null>(workspacePath(project) + "/" + w.id + "/usage"),
    enabled: running,
    retry: false,
  })
  const data = running && !query.isError ? query.data : null
  const rows = [
    ["cpu", "CPU", data?.cpu_cores.value, w.cpu / 1000, cpuLabel],
    ["memory", "Memory", data?.memory_bytes.value, w.memory * 2 ** 20, memoryLabel],
    ["storage", "Home", used, w.home * 2 ** 30, storageLabel],
  ] as const
  return (
    <section className="grid gap-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Resource usage</h3>
        {w.gpu > 0 && <span>GPU allocated · {w.gpu}</span>}
      </div>
      {running && query.isError && <p role="status">CPU and memory measurements are unavailable.</p>}
      <div className="grid gap-2 sm:grid-cols-3">
        {rows.map(([key, label, value, limit, format]) => (
          <div key={key} className="space-y-2 rounded-lg border p-3">
            <ResourceLabel resource={key}>{label}</ResourceLabel>
            <p className="tabular-nums">
              {value == null ? "—" : format(value)} / {format(limit)}
            </p>
            <QuotaMeter resource={key} label={label + " usage"} used={value ?? null} hard={limit} />
            {usageTone(usagePercent(value, limit)) && (
              <p className="text-xs text-muted-foreground">{guidance[key]}</p>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {running ? "CPU is averaged over 5 minutes." : "Compute usage appears while running."} A dash means no
        measurement is available.
      </p>
    </section>
  )
}
