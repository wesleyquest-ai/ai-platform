import { StorageHistory } from "@/components/charts/usage-history"
import { LoadingState } from "@/components/common/feedback"
import { Card, CardTitle } from "@/components/ui/card"
import { apiQuery } from "@/lib/api"
import { storageRefreshMs, useDashboardQuery } from "@/lib/dashboard-query"
import { storageLabel } from "@/lib/storage-usage"

type Filesystem = {
  capacity_bytes?: number
  available_bytes?: number
  shared_used_bytes?: number
  scan_timestamp_seconds?: number
  scan_errors?: number
}

export function FilesystemUsage({ range }: { range: string }) {
  return (
    <Card className="min-w-0 gap-3 p-5 shadow-none">
      <CardTitle>NFS storage</CardTitle>
      <StorageReading />
      <StorageHistory range={range} />
    </Card>
  )
}

function StorageReading() {
  const { data, error, isPending } = useDashboardQuery({
    ...apiQuery<Filesystem>("/infrastructure/storage"),
    retry: false,
    refetchInterval: storageRefreshMs,
  })
  if (isPending) return <LoadingState />
  if (error || !data?.capacity_bytes || data.available_bytes == null)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {error ? "NFS usage unavailable." : "No recent NFS measurement."}
      </p>
    )
  const free = Math.min(100, (100 * data.available_bytes) / data.capacity_bytes)
  const used = Math.max(0, data.capacity_bytes - data.available_bytes)
  return (
    <>
      {free < 10 && (
        <p role="status" className="text-sm font-medium text-warning">
          Less than 10% of NFS space remains.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-sm">
          {storageLabel(used)} / {storageLabel(data.capacity_bytes)}
        </strong>
        <span className="text-sm tabular-nums">{(100 - free).toFixed(1)}% used</span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="meter"
        aria-label="Used space"
        aria-valuenow={100 - free}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={free < 10 ? "h-full bg-warning" : "h-full bg-[var(--resource-storage)]"}
          style={{ width: 100 - free + "%" }}
        />
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {storageLabel(data.available_bytes)} available · /shared {storageLabel(data.shared_used_bytes)}
        </span>
        <span>
          {data.scan_errors ? "Partial scan · " : ""}
          {data.scan_timestamp_seconds && new Date(data.scan_timestamp_seconds * 1000).toLocaleString()}
        </span>
      </div>
    </>
  )
}
